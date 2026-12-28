/**
 * The expectation registry — the one place that decides, per guarded kind,
 * whether what Tomo read is still in the note.
 *
 * Why this file exists: a guarded handler, the expectation ledger and the
 * Instruction Fixer must all look at the same place of a note, compare it the
 * same way and write the same new expectation (spec 009 ADR-3). Each kind has
 * one `ExpectationSpec` here: where the guarded place is, what is compared,
 * when it holds, and the field a new expectation goes into. `guard` turns a
 * mismatch into the typed refusal of ADR-2.
 *
 * Which actions are guarded is read off the action itself: it has an
 * expectation when it carries the field, the same rule `replace_section` has
 * followed since Tomo spec 051. The schema makes the fields required for
 * schema_version 5 and Tomo emits none of them in a v3/v4 set, so those sets
 * run unguarded without the set's version travelling to every handler.
 *
 * Not here: `insert_under_marker.expected_absent_marker` and the
 * `edit_frontmatter` expectations. They are not a text the note is compared
 * with, and their handlers keep the check.
 *
 * `observe` takes the content as the caller has it: the LF view inside
 * `processResolved`, or a raw note (CRLF, leading U+FEFF) for the ledger and
 * `delete_source`.
 *
 * [ref: spec 009 SDD/Application Data Models, ExpectationSpec; SDD/ADR-2,
 *  ADR-3; PRD F1-AC5, F2-AC6, F7-AC3]
 */

import type { ActionOutcome } from "../../executor/state.js";
import type {
	Action,
	ActionKind,
	AddRelationshipAction,
	DeleteSourceAction,
	ReplaceBetweenMarkersAction,
	ReplaceSectionAction,
	UpdateTrackerAction,
} from "../../schema/types.js";
import { isMarkdown } from "../../util/paths.js";
import { parseHeadings } from "../markdownStructure.js";
import { lfView } from "../processResolved.js";
import { locateSection } from "../sectionLocator.js";
import { canonicalBlock, canonicalBody, sha256Hex } from "./canonical.js";
import { locateMarkerBlock, locateMarkerLine, locateTracker } from "./locators.js";
import { refusalReason } from "./refusal.js";

/** What a guard found at the guarded place. */
export interface Observed {
	/** The region as text: what the Fixer shows and the ledger compares for links. */
	readonly text: string;
	/** The compared form: the text itself, or its SHA-256 for the hash fields. */
	readonly value: string;
}

export type ExpectationKind =
	| "add_relationship"
	| "update_tracker"
	| "replace_between_markers"
	| "replace_section"
	| "delete_source";

export type ExpectationField =
	| "expected_line"
	| "expected_value"
	| "expected_block_sha256"
	| "expected_section_sha256"
	| "expected_body_sha256";

export interface ExpectationSpec<A extends Action = Action> {
	readonly kind: ExpectationKind;
	readonly field: ExpectationField;
	/** The note the expectation is about. */
	path(action: A): string;
	/**
	 * The expectation `action` carries, in the form `Observed.value` is compared
	 * with; `undefined` when the action is not guarded (a v3/v4 action, a
	 * checkbox tracker, a source that is not markdown).
	 */
	expected(action: A): string | undefined;
	/** What is at the guarded place of `content`; `null` when it cannot be located. */
	observe(content: string, action: A): Observed | null;
	/** True when `observed` is what the action expects. False for an unguarded action. */
	holds(action: A, observed: Observed): boolean;
	/** The fields that make `observed` the action's new expectation. */
	patch(observed: Observed): Partial<A>;
}

/** An observation whose compared form is the SHA-256 of its text. */
function hashed(text: string): Observed {
	return { text, value: sha256Hex(text) };
}

const addRelationship: ExpectationSpec<AddRelationshipAction> = {
	kind: "add_relationship",
	field: "expected_line",
	path: (action) => action.target_moc_path,
	// Trailing whitespace never counts (F1-AC5). `trimEnd` on both sides, so
	// NBSP and U+FEFF are whitespace here whatever Tomo's own strip left.
	expected: (action) => action.expected_line?.trimEnd(),
	observe(content, action) {
		const line = locateMarkerLine(content, action.marker);
		return line === null ? null : { text: line.stripped, value: line.stripped.trimEnd() };
	},
	holds: (action, observed) => observed.value === addRelationship.expected(action),
	patch: (observed) => ({ expected_line: observed.value }),
};

const updateTracker: ExpectationSpec<UpdateTrackerAction> = {
	kind: "update_tracker",
	field: "expected_value",
	path: (action) => action.daily_note_path,
	// A checkbox is idempotent by its own state and carries no expectation.
	expected: (action) => (action.syntax === "checkbox" ? undefined : action.expected_value),
	observe(content, action) {
		const tracker = locateTracker(content, action.field, action.syntax, action.section);
		return tracker.found ? { text: tracker.value, value: tracker.value } : null;
	},
	// String compare on purpose: "" is no value, "0" and "false" are values (F2-AC6).
	holds: (action, observed) => observed.value === updateTracker.expected(action),
	patch: (observed) => ({ expected_value: observed.value }),
};

const replaceBetweenMarkers: ExpectationSpec<ReplaceBetweenMarkersAction> = {
	kind: "replace_between_markers",
	field: "expected_block_sha256",
	path: (action) => action.target_path,
	expected: (action) => action.expected_block_sha256,
	observe(content, action) {
		const block = locateMarkerBlock(content, action.start_marker, action.end_marker, action.scope);
		if (!block.found) return null;
		// The indexes hold for the raw note; `canonicalBlock` drops each line's `\r`.
		return hashed(canonicalBlock(content.split("\n").slice(block.start + 1, block.end)));
	},
	holds: (action, observed) => observed.value === replaceBetweenMarkers.expected(action),
	patch: (observed) => ({ expected_block_sha256: observed.value }),
};

const replaceSection: ExpectationSpec<ReplaceSectionAction> = {
	kind: "replace_section",
	field: "expected_section_sha256",
	path: (action) => action.target_path,
	expected: (action) => action.expected_section_sha256,
	observe(content, action) {
		const heading = action.anchor.value;
		if (action.anchor.type !== "heading" || heading === null) return null;
		const body = locateSectionBody(lfView(content), heading);
		return body.found ? hashed(canonicalBlock(body.lines)) : null;
	},
	holds: (action, observed) => observed.value === replaceSection.expected(action),
	patch: (observed) => ({ expected_section_sha256: observed.value }),
};

export type SectionBody =
	| {
			readonly found: true;
			/** Index of the first body line: the line after the heading. */
			readonly startLine: number;
			/** Index of the last body line; `-1` when the section runs to the end of the note. */
			readonly endLine: number;
			/** The body lines, as split on `\n`. */
			readonly lines: readonly string[];
	  }
	| { readonly found: false; readonly reason: string };

/**
 * The body of the one section headed `heading`: what `replace_section`
 * overwrites and what its expectation hashes. The handler and `observe` both
 * read it here, so they cannot disagree on where the section is. Not found
 * when the heading is missing or occurs more than once; `reason` is the
 * handler's failure text. `content` is the LF view of the note.
 */
export function locateSectionBody(content: string, heading: string): SectionBody {
	const lines = content.split("\n");
	const occurrences = parseHeadings(lines).filter((h) => h.heading === heading).length;
	if (occurrences > 1) {
		return { found: false, reason: `ambiguous anchor: heading '${heading}' occurs ${occurrences} times` };
	}

	const section = locateSection(content, heading);
	if (section === null || section.kind !== "heading") {
		return { found: false, reason: `anchor not found: ${heading}` };
	}

	// The empty string after a final line break is not a line of the note.
	const body = content.endsWith("\n") ? lines.slice(0, -1) : lines;
	const endInclusive = section.endLine === -1 ? body.length - 1 : section.endLine;
	return {
		found: true,
		startLine: section.startLine,
		endLine: section.endLine,
		lines: body.slice(section.startLine, endInclusive + 1),
	};
}

const deleteSource: ExpectationSpec<DeleteSourceAction> = {
	kind: "delete_source",
	field: "expected_body_sha256",
	path: (action) => action.source_path,
	// Only markdown has a body to hash; `.MD` counts, an attachment carries none.
	expected: (action) => (isMarkdown(action.source_path) ? action.expected_body_sha256 : undefined),
	observe: (content) => hashed(canonicalBody(content)),
	holds: (action, observed) => observed.value === deleteSource.expected(action),
	patch: (observed) => ({ expected_body_sha256: observed.value }),
};

/** One spec per guarded kind. */
export const EXPECTATIONS = {
	add_relationship: addRelationship,
	update_tracker: updateTracker,
	replace_between_markers: replaceBetweenMarkers,
	replace_section: replaceSection,
	delete_source: deleteSource,
} as const;

// The same specs, looked up by any action's kind. Each spec is only ever
// handed back for an action of its own kind (`expectationFor`), which is what
// makes reading it as a spec over `Action` sound.
const SPEC_BY_KIND = new Map<ActionKind, ExpectationSpec>(
	Object.values(EXPECTATIONS).map((spec) => [spec.kind, spec as ExpectationSpec]),
);

/**
 * The spec that guards `action`, or `null` when nothing does: a kind without
 * a spec, or an action that carries no expectation (`ExpectationSpec.expected`).
 */
export function expectationFor(action: Action): ExpectationSpec | null {
	const spec = SPEC_BY_KIND.get(action.action);
	return spec === undefined || spec.expected(action) === undefined ? null : spec;
}

export type GuardRefusal = Extract<ActionOutcome, { kind: "failed" }> & {
	readonly refusal: NonNullable<Extract<ActionOutcome, { kind: "failed" }>["refusal"]>;
};

/**
 * The refusal for `action` when `observed` is not what it expects; `null`
 * when the expectation holds or the action is not guarded. The reason names
 * kind, field and note path, never a value (F6-AC7).
 */
export function guard(action: Action, observed: Observed): GuardRefusal | null {
	const spec = expectationFor(action);
	if (spec === null || spec.holds(action, observed)) return null;

	const path = spec.path(action);
	return {
		kind: "failed",
		reason: refusalReason(spec.kind, spec.field, path),
		refusal: { field: spec.field, path },
	};
}
