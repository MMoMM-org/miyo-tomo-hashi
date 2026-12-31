/**
 * insertUnderMarker handler — insert a multi-line block beneath a marker in an
 * ARBITRARY vault note. This is `link_to_moc`'s insert primitive generalised to
 * any note: Tomo decides the text (`content`) and the position (`anchor` +
 * `placement`), Hashi performs the insert. (Tomo spec 024 / miyo-tomo#47.)
 *
 * Deltas vs link_to_moc:
 *   - `target_path` is a full vault-relative path to any note, not a MOC stem.
 *   - `content` is a multi-line markdown block, not a single bullet.
 *
 * Placement × marker type:
 *   - `inside` + callout → each line `> `-prefixed, appended to the callout body
 *     (reuses anchorResolver's `insertInside`).
 *   - `inside` + heading → appended at the END of the heading's section —
 *     immediately above the next heading of same-or-higher level, or EOF —
 *     verbatim (reuses sectionLocator's heading section range). This matches
 *     Tomo's "append, never replace" guarantee.
 *   - `inside` + line / block → unsupported; fails gracefully (reported).
 *   - `before`/`after`  → verbatim, relative to the marker, for any marker type
 *     (reuses anchorResolver's `anchorLine` / `insertAfter`). A `block` anchor
 *     (header+separator rows) + `after` lands the new row as the first table
 *     data row — the newest-first table-insert case (Tomo handoff 2026-06-25).
 *
 * Heading anchors must be unambiguous: when the heading text occurs more than
 * once (outside code fences and frontmatter) the action fails without a write
 * rather than editing the first match (Tomo handoff 2026-12-21, Ask 2.4).
 *
 * Behaviour guarantees (per Tomo contract):
 *   - Modify-only, never create — a missing `target_path` fails (Tomo guarantees
 *     existence before emitting; we still fail gracefully if it's gone).
 *   - Marker not resolvable at apply time → fail gracefully (no blind append).
 *   - Append, never replace.
 *
 * Anchor resolution reads file content, NOT the async metadataCache — same
 * race discipline as link_to_moc. [miyo-tomo-hashi#68] It resolves INSIDE the
 * `vault.process` callback on the content it hands over (processResolved), so
 * line indexes from an earlier read are never spliced into a note that changed
 * since; an anchor that no longer resolves fails without a write. [#180]
 *
 * Stale-write guard (spec 009, schema_version 5): an action that carries
 * `expected_absent_marker` inserts only while the note has no line for that
 * marker, anywhere (callout, frontmatter and code included). Order: resolve
 * the anchor, block already present, marker absent, write. The refusal offers
 * no "Apply anyway": a second marker line would never be found again.
 *
 * [ref: PRD/F4 insert_under_marker; Tomo handoff 2026-06-23
 *  (insert-under-marker-action); Tomo spec 024-tag-handler-framework;
 *  spec 009 PRD/F1-AC3]
 */

import type { InsertUnderMarkerAction } from "../schema/types.js";
import { type HandlerContext } from "./types.js";
import { processResolved, type EditOutcome, type ResolvedEdit } from "./processResolved.js";
import { resolveAnchor } from "./anchorResolver.js";
import { locateSection } from "./sectionLocator.js";
import { blockAlreadyPresent, matchLineEndings, spliceLines } from "./blockInsert.js";
import { parseHeadings } from "./markdownStructure.js";
import { locateMarkerLine } from "./guards/locators.js";
import { refusalReason } from "./guards/refusal.js";

type InsertOutcome = EditOutcome;

export async function insertUnderMarker(
	action: InsertUnderMarkerAction,
	ctx: HandlerContext,
): Promise<InsertOutcome> {
	const { vault } = ctx;
	const path = action.target_path;

	if (!(await vault.exists(path))) {
		return { kind: "failed", reason: "target note missing" };
	}

	const value = action.anchor.value;
	if (value === null) {
		return { kind: "failed", reason: "anchor not found (null value)" };
	}

	if (
		action.placement === "inside" &&
		(action.anchor.type === "line" || action.anchor.type === "block")
	) {
		return {
			kind: "failed",
			reason: `placement: inside not supported for ${action.anchor.type} anchor`,
		};
	}

	return processResolved(vault, path, (current) => insertBlock(current, action, value));
}

/** `content` with the block inserted, or the outcome to report without writing. */
function insertBlock(
	content: string,
	action: InsertUnderMarkerAction,
	value: string,
): ResolvedEdit {
	const rawLines = matchLineEndings(content, action.content.split("\n"));
	const headings = parseHeadings(content.split("\n"));

	if (action.anchor.type === "heading") {
		const occurrences = headings.filter((h) => h.heading === value).length;
		if (occurrences > 1) {
			return {
				kind: "failed",
				reason: `ambiguous anchor: heading '${value}' occurs ${occurrences} times`,
			};
		}
	}

	// Resolve (insertIndex, blockLines, scopeStart) per the placement × marker-type
	// matrix. scopeStart opens the region the duplicate check searches.
	let insertIndex: number;
	let blockLines: readonly string[];
	let scopeStart: number | null = null;

	if (action.placement === "inside" && action.anchor.type === "heading") {
		// Heading-inside: append at the end of the heading's section. locateSection
		// returns endLine = -1 when the section runs to EOF.
		const section = locateSection(content, value);
		if (section === null || section.kind !== "heading") {
			return { kind: "failed", reason: `anchor not found: ${value}` };
		}
		const lineCount = content.split("\n").length;
		insertIndex = section.endLine === -1 ? lineCount : section.endLine + 1;
		blockLines = rawLines;
		scopeStart = section.startLine;
	} else {
		const match = resolveAnchor(content, action.anchor);
		if (match === null) {
			return { kind: "failed", reason: `anchor not found: ${value}` };
		}
		if (action.placement === "inside") {
			// callout-only here (heading handled above, line rejected earlier).
			insertIndex = match.insertInside!;
			blockLines = rawLines.map((line) => `> ${line}`);
		} else {
			insertIndex = action.placement === "before" ? match.anchorLine : match.insertAfter;
			blockLines = rawLines;
		}
	}

	// Exact-duplicate guard: Tomo does not require idempotency (each dated block
	// differs and the user reviews it), but skipping a byte-identical block is
	// harmless. Scoped to the section the block lands in (Tomo handoff
	// 2026-12-21, Ask 2.3): inside + heading searches the whole heading section,
	// every other case the span between the headings around the insert point. A
	// match elsewhere in the note would otherwise report skipped-already, and the
	// action would be marked applied without ever being inserted.
	const scope = scopeStart === null ? spanBetweenHeadings(headings, insertIndex) : null;
	const from = scopeStart ?? scope!.from;
	const to = scopeStart === null ? scope!.to : insertIndex;
	// A block that holds headings itself (a /review section) crosses that
	// span, so it is also found where an earlier run left it: any copy that
	// touches or covers the insert point. One window for every placement,
	// because where the copy sits relative to the point depends on the block:
	// after/inside leave it starting there, before leaves it ending there, and
	// inside + heading with a lead-in line leaves the point inside the copy,
	// since the block's own heading ends the section.
	const n = blockLines.length;
	const atInsertPoint = blockAlreadyPresent(content, blockLines, insertIndex - n, insertIndex + n);
	if (blockAlreadyPresent(content, blockLines, from, to) || atInsertPoint) {
		return { kind: "skipped-already" };
	}

	// Stale-write guard (spec 009), after "block already present" and before the
	// write: a line for the marker that appeared since Tomo read the note means
	// the block would add a second one. The reason names kind, field and note.
	const absent = action.expected_absent_marker;
	if (absent !== undefined && locateMarkerLine(content, absent) !== null) {
		const path = action.target_path;
		return {
			kind: "failed",
			reason: refusalReason("insert_under_marker", "expected_absent_marker", path),
			refusal: { field: "expected_absent_marker", path },
		};
	}

	return spliceLines(content, insertIndex, blockLines);
}

/** Lines between the nearest heading above `index` and the next one at or below it. */
function spanBetweenHeadings(
	headings: readonly { readonly line: number }[],
	index: number,
): { from: number; to: number } {
	let from = 0;
	let to = Number.POSITIVE_INFINITY;
	for (const h of headings) {
		if (h.line < index) from = h.line + 1;
		else {
			to = h.line;
			break;
		}
	}
	return { from, to };
}
