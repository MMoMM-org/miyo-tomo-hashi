/**
 * linkToMoc handler — insert a text block into a target MOC at an
 * anchor + placement coordinate. This is Hashi's general "put this text here"
 * primitive: Tomo decides the text and the position, Hashi performs the insert.
 *
 * Action shape (per Tomo contract; `before` + multi-line added 2026-06-13):
 *   - anchor: {type: "callout"|"heading"|"line", value: string} — locator
 *     for the insertion point in the target MOC.
 *   - placement: "inside" | "before" | "after" — where to write relative to
 *     the anchor:
 *       "inside" (callout-only): each line of the block gets a `> ` prefix and
 *         lands as the last content line(s) of the callout body.
 *       "before": block is inserted verbatim immediately before the anchor's
 *         first line (callout opener / heading line / matched line).
 *       "after":  block is inserted verbatim immediately after the anchor's
 *         terminal line (callout closing `>` line / heading line / matched line).
 *   - line_to_add: the text to insert. MAY contain embedded `\n` — every line
 *     is written as a block (blank lines preserved). For "before"/"after" the
 *     lines are verbatim; for "inside" each line gets the `> ` callout prefix.
 *
 *   - new_section (optional, spec 009): text of the heading the entry belongs
 *     under. A heading with that text (any level, any case) → the entry joins
 *     the list directly below it, verbatim, and `anchor`/`placement` are not
 *     used. No such heading → `## <text>`, blank line, entry, blank line at
 *     `anchor`/`placement` ("before"/"after"). See sectionPlacement.
 *
 * Path resolution:
 *   target_moc_path (canonical, Tomo-emitted) takes priority over target_moc.
 *
 * Idempotency:
 *   Scans the target MOC for the would-be block as a consecutive run of lines
 *   (with `> ` prefixes applied when placement=inside). If already present →
 *   skipped-already (no mutation).
 *   With `new_section` only the section of that heading is scanned.
 *
 * Failure cases:
 *   - MOC target file missing                    → "MOC target missing"
 *   - anchor.value is null                       → "anchor not found (null value)"
 *   - anchor cannot be resolved in the MOC       → "anchor not found: <value>"
 *   - placement=inside on non-callout anchor     → "placement: inside requires callout anchor"
 *   - new_section heading missing, placement=inside → "new_section: heading not found and
 *     placement: inside cannot hold a new heading"
 *   - new_section heading missing, the anchor in a comment or HTML block →
 *     "new_section: heading not found and the anchor is in hidden text, …" (#253)
 *   - new_section heading found, the entry would change which text is hidden
 *     (e.g. it turns a following `<div>` into a list continuation) →
 *     "new_section: an entry here would change which text of the note is hidden …"
 *   With `new_section` the anchor/placement failures apply only when the
 *   heading is missing; an existing heading makes them irrelevant.
 *
 * Anchor resolution and the duplicate check run on the content vault.process
 * hands over, NOT the async metadataCache — see anchorResolver. This keeps
 * batches with ≥2 inserts into the same MOC correct: Obsidian rebuilds the
 * metadataCache asynchronously after each write, so a cache-based read would
 * race the rebuild and spuriously miss a present anchor [miyo-tomo-hashi#68].
 * Resolving inside process() also means lines added to the MOC after an
 * earlier read cannot shift the insert [miyo-tomo-hashi#183].
 *
 * [ref: PRD/F4 link_to_moc; Tomo docs/instructions-json.md § Anchor Model;
 *  Tomo integration request 2026-06-13 (insert-primitive generalization);
 *  metadataCache-race fix miyo-tomo-hashi#68; resolve-inside-process #183]
 */

import type { LinkToMocAction } from "../schema/types.js";
import { type HandlerContext } from "./types.js";
import { processResolved, type EditOutcome, type ResolvedEdit } from "./processResolved.js";
import { resolveAnchor } from "./anchorResolver.js";
import { blockAlreadyPresent, matchLineEndings, spliceLines } from "./blockInsert.js";
import { hiddenLineMask } from "./hiddenText.js";
import { entryIndex, findHeadingSection } from "./sectionPlacement.js";

export async function linkToMoc(
	action: LinkToMocAction,
	ctx: HandlerContext,
): Promise<EditOutcome> {
	const { vault } = ctx;
	const mocPath = action.target_moc_path ?? action.target_moc;

	if (!(await vault.exists(mocPath))) {
		return { kind: "failed", reason: "MOC target missing" };
	}

	// With `new_section` the anchor only matters once the heading turns out to
	// be missing, which is known only on the content — checked there instead.
	const sectionText = sectionTextOf(action);
	if (sectionText === "") {
		const unusable = unusableAnchor(action);
		if (unusable !== null) return unusable;
	}

	return processResolved(vault, mocPath, (current) =>
		sectionText === "" ? insertAtAnchor(current, action) : insertIntoSection(current, action, sectionText),
	);
}

const HIDDEN_ANCHOR_REASON =
	"new_section: heading not found and the anchor is in hidden text, where a new heading could not be found again";

const CHANGES_HIDDEN_TEXT_REASON =
	"new_section: an entry here would change which text of the note is hidden";

/**
 * True when inserting `count` lines at `at` changes what the note hides: the
 * inserted lines are hidden, or a line around them is read differently. A
 * `- [[…]]` line directly above `<div>` makes `<div>` a list continuation, so
 * the HTML block it opened is gone and the text in it shows (#259 review).
 */
function changesHiddenText(before: string, after: string, at: number, count: number): boolean {
	const old = hiddenLineMask(before.split("\n"));
	const now = hiddenLineMask(after.split("\n"));
	if (now.slice(at, at + count).some(Boolean)) return true;
	const rest = [...now.slice(0, at), ...now.slice(at + count)];
	return rest.some((hidden, i) => hidden !== old[i]);
}

/** The heading text of `new_section`; "" when the action has none. */
function sectionTextOf(action: LinkToMocAction): string {
	return action.new_section?.trim() ?? "";
}

/** The failure for an anchor/placement pair no note content could satisfy, else null. */
function unusableAnchor(action: LinkToMocAction): { kind: "failed"; reason: string } | null {
	if (action.anchor.value === null) {
		return { kind: "failed", reason: "anchor not found (null value)" };
	}
	if (action.placement === "inside" && action.anchor.type !== "callout") {
		return { kind: "failed", reason: "placement: inside requires callout anchor" };
	}
	return null;
}

/**
 * The `new_section` path: the entry joins the section of the heading with that
 * text; without such a heading the section is written at the anchor together
 * with the entry. The heading is never written alone, so a section whose
 * entries all fail or are withheld does not appear (F5-AC5), and the next
 * entry of the same section finds the heading the first one wrote (F5-AC4).
 */
function insertIntoSection(content: string, action: LinkToMocAction, sectionText: string): ResolvedEdit {
	const lines = content.split("\n");
	const entryLines = matchLineEndings(content, action.line_to_add.split("\n"));
	const section = findHeadingSection(lines, sectionText);

	if (section !== null) {
		// "Already done" counts only inside this section: the same link under
		// another heading is another entry.
		if (blockAlreadyPresent(content, entryLines, section.headingLine + 1, section.end)) {
			return { kind: "skipped-already" };
		}
		// The entry goes right after a visible line (the heading or its last
		// visible item), but the line below it can still change meaning: an
		// HTML block start becomes a list continuation. Nothing is written then.
		const at = entryIndex(lines, section);
		const written = spliceLines(content, at, entryLines);
		if (changesHiddenText(content, written, at, entryLines.length)) {
			return { kind: "failed", reason: CHANGES_HIDDEN_TEXT_REASON };
		}
		return written;
	}

	// Heading not found: from here on `anchor` and `placement` decide.
	const unusable = unusableAnchor(action);
	if (unusable !== null) return unusable;

	const match = resolveAnchor(content, action.anchor);
	if (match === null) {
		return { kind: "failed", reason: `anchor not found: ${action.anchor.value}` };
	}
	if (action.placement === "inside") {
		// A heading inside a callout body is not a section a later entry could find.
		return { kind: "failed", reason: "new_section: heading not found and placement: inside cannot hold a new heading" };
	}

	const sectionLines = [...matchLineEndings(content, [`## ${sectionText}`, ""]), ...entryLines, ...matchLineEndings(content, [""])];
	const written = spliceLines(content, action.placement === "before" ? match.anchorLine : match.insertAfter, sectionLines);
	// An anchor inside a comment or an HTML block would put the new heading in
	// hidden text, where the next entry could not find it and would write
	// another one (#253).
	if (findHeadingSection(written.split("\n"), sectionText) === null) {
		return { kind: "failed", reason: HIDDEN_ANCHOR_REASON };
	}
	return written;
}

/** The path without `new_section`: the block goes to `anchor` + `placement`. */
function insertAtAnchor(content: string, action: LinkToMocAction): ResolvedEdit {
	const match = resolveAnchor(content, action.anchor);
	if (match === null) {
		return { kind: "failed", reason: `anchor not found: ${action.anchor.value}` };
	}

	// Build the block to insert. `line_to_add` may be multi-line; "inside"
	// prefixes every line with `> ` (callout body), "before"/"after" verbatim.
	const rawLines = action.line_to_add.split("\n");
	// In a CRLF note the block carries the note's `\r`, so the duplicate check
	// compares like with like and the insert does not mix line endings.
	const blockLines = matchLineEndings(
		content,
		action.placement === "inside" ? rawLines.map((line) => `> ${line}`) : rawLines,
	);

	if (blockAlreadyPresent(content, blockLines)) {
		return { kind: "skipped-already" };
	}

	const insertIndex =
		action.placement === "inside"
			? match.insertInside!
			: action.placement === "before"
				? match.anchorLine
				: match.insertAfter;

	return spliceLines(content, insertIndex, blockLines);
}
