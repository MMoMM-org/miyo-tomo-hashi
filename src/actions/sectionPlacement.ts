/**
 * sectionPlacement — where a `link_to_moc` entry with `new_section` lands.
 *
 * Why it exists: Tomo sends one `link_to_moc` per note and names the heading
 * the entry belongs under (Tomo SDD 052 ADR-4), instead of one merged action
 * per heading. So the first entry creates the section and every later one has
 * to find it again and join its list. Tomo does not compute the heading match;
 * the rule lives here alone: text without `#`s, trimmed, `toLowerCase()`,
 * first match at any level.
 *
 * Content-only like markdownStructure (#68): no metadataCache, so the second
 * entry of a batch sees the heading the first one wrote.
 *
 * [ref: spec 009 SDD/ADR-9; PRD/F5-AC4, F5-AC5, F5-AC6]
 */

import { hiddenLineMask } from "./hiddenText.js";
import { isThematicBreak, nonBodyLineMask, parseHeadings } from "./markdownStructure.js";

export interface HeadingSection {
	readonly headingLine: number; // line index of the heading
	readonly level: number; // 1..6
	/** Line index after the section's last line: the next heading of the same or a higher level, or the note's end. */
	readonly end: number;
}

const CLOSING_HASHES_RE = /\s+#+$/;
const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])(?:\s|$)/;
const INDENTED_TEXT_RE = /^\s+\S/;

// What Obsidian shows of a heading: an inline `%% … %%` comment is not part
// of its text (#253). A lone `%%` is: a heading opens no comment (#259).
const INLINE_COMMENT_RE = /%%.*?%%/g;

/** The text two headings are compared by. `toLowerCase()` on purpose: `ß` stays `ß`. */
function comparable(text: string): string {
	const visible = text.replace(INLINE_COMMENT_RE, "");
	return visible.trim().replace(CLOSING_HASHES_RE, "").trim().toLowerCase();
}

/**
 * The section of the first heading whose text is `text`, at any level, or null.
 * `lines` is the note split on `\n`; the empty string a final line break leaves
 * is not a line of the section. A heading Obsidian does not show (inside a
 * `%% … %%` comment or an HTML block) is not looked up: an entry joining it
 * would land in hidden text (#253). It still ends a section above it, as the
 * shared heading parse reads it.
 */
export function findHeadingSection(lines: readonly string[], text: string): HeadingSection | null {
	const wanted = comparable(text);
	const headings = parseHeadings(lines);
	const hidden = hiddenLineMask(lines);
	const found = headings.find((h) => !hidden[h.line] && comparable(h.heading) === wanted);
	if (found === undefined) return null;

	const next = headings.find((h) => h.line > found.line && h.level <= found.level);
	const noteEnd = lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
	return { headingLine: found.line, level: found.level, end: next?.line ?? noteEnd };
}

/**
 * Line index at which a new entry of `section` is inserted: after the last
 * list item of the text directly below the heading, else directly under the
 * heading. That text ends at the first sub-heading or callout, so an entry
 * never lands in a footer callout or a sub-section. Indented lines following
 * the last item belong to it and stay with it. Lines Obsidian does not show (a
 * `%% … %%` comment, an HTML block) are passed over like code: an entry never
 * lands after a hidden list item (#253).
 */
export function entryIndex(lines: readonly string[], section: HeadingSection): number {
	const hidden = hiddenLineMask(lines);
	const nonBody = nonBodyLineMask(lines).map((n, i) => n || (hidden[i] ?? false));
	const firstLine = section.headingLine + 1;

	// Sub-headings as `parseHeadings` reads them: the heading rule lives there.
	const headingLines = new Set(parseHeadings(lines).map((h) => h.line));

	let textEnd = section.end;
	for (let i = firstLine; i < section.end; i++) {
		if (nonBody[i]) continue;
		if ((lines[i] ?? "").startsWith(">") || headingLines.has(i)) {
			textEnd = i;
			break;
		}
	}

	let lastItem = -1;
	for (let i = firstLine; i < textEnd; i++) {
		const line = lines[i] ?? "";
		if (!nonBody[i] && LIST_ITEM_RE.test(line) && !isThematicBreak(line)) lastItem = i;
	}
	if (lastItem === -1) return firstLine;

	let after = lastItem + 1;
	while (after < textEnd && !nonBody[after] && INDENTED_TEXT_RE.test(lines[after] ?? "")) after++;
	return after;
}
