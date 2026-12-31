/**
 * locators — where in a note an action's line, tracker, marker block or
 * section body is.
 *
 * Why this file exists: a handler, the stale-write guard and the Fixer must
 * agree on "the first matching line" (spec 009, ADR-3). The lookups used to
 * live inside `add_relationship`, `update_tracker` and
 * `replace_between_markers`; here they are one implementation, pinned to the
 * vectors Tomo and Hashi share (test/fixtures/052-guard-vectors). Whether an
 * action is already done stays in its handler.
 *
 * Line endings: a handler calls these on the LF view `processResolved` hands
 * over; a guard may call them on the raw note. `locateTracker` and
 * `locateMarkerBlock` read through the same LF view (`lfView`), so both get
 * the same answer, and the line indexes hold for the raw note as well.
 * `locateMarkerLine` needs no view: a trailing `\r` falls to its `trimEnd`.
 * In a note with mixed endings a line may still carry its `\r`, exactly as it
 * does for the handlers.
 *
 * [ref: SDD/ADR-3; Tomo spec 052]
 */

import type { ReplaceBetweenMarkersAction, UpdateTrackerAction } from "../../schema/types.js";
import { fencedLineMask, parseHeadings } from "../markdownStructure.js";
import { lfView } from "../processResolved.js";
import { locateSection } from "../sectionLocator.js";

// ---------------------------------------------------------------------------
// marker line — add_relationship
// ---------------------------------------------------------------------------

const CALLOUT_PREFIX_RE = /^>\s*/;
// Optional Markdown list-item bullet: `-`, `*`, `+`, or an ordered `N.`,
// followed by whitespace. Capture group 1 is the bullet token.
const LIST_BULLET_RE = /^([-*+]|\d+\.)\s+/;

export interface MarkerLine {
	/** Index of the line in `content.split("\n")`. */
	readonly index: number;
	/** The line without callout prefix, bullet and trailing whitespace; the marker included. */
	readonly stripped: string;
	readonly inCallout: boolean;
	/** The bullet token with one trailing space (e.g. `"- "`), or `""`. */
	readonly bullet: string;
}

/**
 * The first line that starts with `marker` after an optional `>` callout
 * prefix, indent and list bullet, or null. Frontmatter and code blocks are not
 * skipped: the first such line wins wherever it stands.
 */
export function locateMarkerLine(content: string, marker: string): MarkerLine | null {
	const lines = content.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const raw = lines[i] ?? "";
		const calloutMatch = CALLOUT_PREFIX_RE.exec(raw);
		const afterCallout = (calloutMatch !== null ? raw.slice(calloutMatch[0].length) : raw).trimStart();
		const bulletMatch = LIST_BULLET_RE.exec(afterCallout);
		const stripped = bulletMatch !== null ? afterCallout.slice(bulletMatch[0].length) : afterCallout;
		if (stripped.startsWith(marker)) {
			return {
				index: i,
				stripped: stripped.trimEnd(),
				inCallout: calloutMatch !== null,
				bullet: bulletMatch !== null ? `${bulletMatch[1]} ` : "",
			};
		}
	}
	return null;
}

// ---------------------------------------------------------------------------
// tracker — update_tracker
// ---------------------------------------------------------------------------

/** A Dataview inline field: on its own line, `[field:: v]` or `(field:: v)`. */
export interface InlineTracker {
	readonly found: true;
	readonly syntax: "inline_field";
	readonly index: number;
	/** The trimmed current value; `""` when the field has none. */
	readonly value: string;
	/** `line` with the value replaced, the matched form kept byte for byte. */
	rewrite(line: string, newValue: string): string;
}

/** A `> field:: value` line inside the named section. */
export interface CalloutTracker {
	readonly found: true;
	readonly syntax: "callout_body";
	readonly index: number;
	readonly value: string;
	/** `> <field>::`, what the line starts with. */
	readonly prefix: string;
}

/** Every `- [x] field` and `- [ ] field` line; a ticked line wins. */
export interface CheckboxTracker {
	readonly found: true;
	readonly syntax: "checkbox";
	/** `"true"` when a box is ticked, `""` when all are unticked. */
	readonly value: "true" | "";
	readonly checked: readonly number[];
	readonly unchecked: readonly number[];
}

export interface TrackerAbsent {
	readonly found: false;
	/** `section` only for `callout_body`, when its section is not in the note. */
	readonly absent: "field" | "section";
}

export type TrackerLocation = InlineTracker | CalloutTracker | CheckboxTracker;

/** The tracker `field` as `update_tracker` finds it, with its current value. */
export function locateTracker(
	content: string,
	field: string,
	syntax: UpdateTrackerAction["syntax"],
	section?: string | null,
): TrackerLocation | TrackerAbsent {
	const view = lfView(content);
	switch (syntax) {
		case "inline_field":
			return locateInlineField(view.split("\n"), field);
		case "callout_body":
			return locateCalloutField(view, field, section ?? field);
		case "checkbox":
			return locateCheckbox(view.split("\n"), field);
	}
}

const FIELD_ABSENT: TrackerAbsent = { found: false, absent: "field" };

// Per-field RegExp cache (review M7). Pre-fix the three patterns were
// reconstructed on every call. Field cardinality in real instruction
// sets is small, so a Map keyed by field name is the right shape.
//
// review round 2 / L48: this Map is intentionally unbounded. Field names
// in real instruction sets come from the renderer's small, fixed
// vocabulary (energy, mood, weight, etc.) and the practical ceiling per
// vault is ~50 distinct fields across years of use. Module-scope means
// the cache survives plugin disable/enable through Obsidian's CJS module
// cache; that survivorship is also intentional (the regexes are pure
// functions of the field name and never change). If a future
// instruction-set version introduces user-supplied free-text field
// names, swap to a bounded LRU.
//
// review round 2 / L49: the bracketed/parenthesized patterns use
// `[^\]]*` / `[^)]*` which silently truncate values containing the
// matching closer (e.g. `[score:: a)b]` matches "a)b]" wrongly because
// `)` is allowed inside the bracketed value class). Real Tomo-emitted
// values do not carry these characters today; documenting the
// limitation rather than introducing a more permissive grammar that
// might capture across legitimate field boundaries.
interface InlineMatchers {
	readonly lineAnchored: RegExp;
	readonly bracketed: RegExp;
	readonly parenthesized: RegExp;
}
const inlineMatcherCache = new Map<string, InlineMatchers>();

function getInlineMatchers(field: string): InlineMatchers {
	const cached = inlineMatcherCache.get(field);
	if (cached !== undefined) return cached;
	const escaped = escapeRegExp(field);
	const matchers: InlineMatchers = {
		lineAnchored: new RegExp(`^(\\s*(?:[-*]\\s+)?(?:>\\s+)?)${escaped}::\\s*(.*)$`),
		bracketed: new RegExp(`\\[${escaped}::\\s*([^\\]]*)\\]`),
		parenthesized: new RegExp(`\\(${escaped}::\\s*([^)]*)\\)`),
	};
	inlineMatcherCache.set(field, matchers);
	return matchers;
}

/**
 * The first matching inline field across the 3 priority classes.
 *
 * Priority is line-anchored > bracketed > parenthesized. The walk is a
 * single pass (review M7); we eagerly return on line-anchored (highest
 * priority — no later line can outrank it) and otherwise track the
 * earliest bracketed and parenthesized hits, returning the
 * highest-priority survivor at the end.
 */
function locateInlineField(lines: readonly string[], field: string): InlineTracker | TrackerAbsent {
	const { lineAnchored, bracketed, parenthesized } = getInlineMatchers(field);

	let bracketedMatch: InlineTracker | null = null;
	let parenthesizedMatch: InlineTracker | null = null;

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";

		const la = lineAnchored.exec(withoutCr(line));
		if (la) {
			const prefix = la[1] ?? "";
			return {
				found: true,
				syntax: "inline_field",
				index: i,
				value: (la[2] ?? "").trim(),
				rewrite: (l, v) => keepCr(l, `${prefix}${field}:: ${v}`),
			};
		}

		if (bracketedMatch === null) {
			const b = bracketed.exec(line);
			if (b) {
				const inner = b[0];
				bracketedMatch = {
					found: true,
					syntax: "inline_field",
					index: i,
					value: (b[1] ?? "").trim(),
					// A function, so `$&`, `$$` and the like in the value stay literal.
					rewrite: (l, v) => l.replace(inner, () => `[${field}:: ${v}]`),
				};
			}
		}

		if (parenthesizedMatch === null) {
			const p = parenthesized.exec(line);
			if (p) {
				const inner = p[0];
				parenthesizedMatch = {
					found: true,
					syntax: "inline_field",
					index: i,
					value: (p[1] ?? "").trim(),
					rewrite: (l, v) => l.replace(inner, () => `(${field}:: ${v})`),
				};
			}
		}
	}

	return bracketedMatch ?? parenthesizedMatch ?? FIELD_ABSENT;
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `> <field>:: <value>` (double-colon only) inside the named section. */
function locateCalloutField(
	content: string,
	field: string,
	sectionName: string,
): CalloutTracker | TrackerAbsent {
	const range = locateSection(content, sectionName);
	if (!range) return { found: false, absent: "section" };

	const lines = content.split("\n");
	const end = range.endLine === -1 ? lines.length - 1 : range.endLine;
	const prefix = `> ${field}::`;

	for (let i = range.startLine; i <= end; i++) {
		const line = lines[i] ?? "";
		if (line.startsWith(prefix)) {
			return {
				found: true,
				syntax: "callout_body",
				index: i,
				value: line.slice(prefix.length).trim(),
				prefix,
			};
		}
	}
	return FIELD_ABSENT;
}

/**
 * Only lines that are exactly the tracker count, so `- [ ] Sport extra` and
 * indented look-alikes are never read or touched. When duplicates disagree,
 * a ticked line wins (Tomo spec 052 shared vectors).
 */
function locateCheckbox(lines: readonly string[], field: string): CheckboxTracker | TrackerAbsent {
	const checkedLine = `- [x] ${field}`;
	const uncheckedLine = `- [ ] ${field}`;

	const checked: number[] = [];
	const unchecked: number[] = [];
	lines.forEach((l, i) => {
		const bare = withoutCr(l);
		if (bare === checkedLine) checked.push(i);
		else if (bare === uncheckedLine) unchecked.push(i);
	});

	if (checked.length === 0 && unchecked.length === 0) return FIELD_ABSENT;
	return {
		found: true,
		syntax: "checkbox",
		value: checked.length > 0 ? "true" : "",
		checked,
		unchecked,
	};
}

// ---------------------------------------------------------------------------
// marker block — replace_between_markers
// ---------------------------------------------------------------------------

export type MarkerBlock =
	/** Line indexes of the start and end marker; the block is strictly between. */
	| { readonly found: true; readonly start: number; readonly end: number }
	| { readonly found: false; readonly reason: string };

/**
 * The one start-marker line and the end-marker line after it. A marker line
 * is the marker alone (trailing whitespace allowed) outside a fenced code
 * block. `scope` can only turn a found block into a miss.
 */
export function locateMarkerBlock(
	content: string,
	startMarker: string,
	endMarker: string,
	scope?: ReplaceBetweenMarkersAction["scope"],
): MarkerBlock {
	const lines = lfView(content).split("\n");
	const fenced = fencedLineMask(lines);
	const markerLines = (marker: string): number[] =>
		lines.flatMap((line, i) => (!fenced[i] && line.trimEnd() === marker ? [i] : []));

	const starts = markerLines(startMarker);
	if (starts.length === 0) return { found: false, reason: "start marker not found" };
	if (starts.length > 1) return { found: false, reason: "start marker duplicated" };
	const start = starts[0]!;

	const ends = markerLines(endMarker);
	const end = ends.find((i) => i > start);
	if (end === undefined) return { found: false, reason: "end marker missing" };
	if (ends.length > 1) {
		return { found: false, reason: "end marker duplicated or out of order" };
	}

	if (scope !== undefined) {
		const range = scopeRange(lines, scope);
		if (range === null) return { found: false, reason: "scope heading not found" };
		if (start <= range.heading || end >= range.endExclusive) {
			return { found: false, reason: "markers outside scope" };
		}
	}

	return { found: true, start, end };
}

/** The scoped heading's line and the index where its section ends. */
function scopeRange(
	lines: readonly string[],
	scope: { readonly heading: string; readonly level: number },
): { heading: number; endExclusive: number } | null {
	const headings = parseHeadings(lines);
	const at = headings.findIndex((h) => h.heading === scope.heading && h.level === scope.level);
	if (at === -1) return null;
	const next = headings.slice(at + 1).find((h) => h.level <= scope.level);
	return { heading: headings[at]!.line, endExclusive: next?.line ?? lines.length };
}

// ---------------------------------------------------------------------------
// section body — replace_section
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// line endings — content is split on `\n`, so a line of a note with mixed
// endings may carry its `\r`
// ---------------------------------------------------------------------------

function withoutCr(line: string): string {
	return line.endsWith("\r") ? line.slice(0, -1) : line;
}

/** `replacement` with the trailing `\r` of `original`, if it had one. */
export function keepCr(original: string, replacement: string): string {
	return original.endsWith("\r") ? `${replacement}\r` : replacement;
}
