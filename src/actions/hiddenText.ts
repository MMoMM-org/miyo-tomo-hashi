/**
 * hiddenText — which lines of a note Obsidian does not show as Markdown.
 *
 * Why it exists: `link_to_moc` with `new_section` joins the list under the
 * heading with that text. A heading inside an Obsidian comment, an HTML comment
 * or an HTML block is not a heading the user sees, so an entry that joins it
 * would land in hidden text. The join lookup skips such headings (agreed with
 * Tomo 2026-12-31, miyo-tomo-hashi#253). The shared heading parse in
 * markdownStructure stays as it is: anchors and the other kinds keep their
 * behaviour.
 *
 * Hidden here:
 *   - lines inside an Obsidian comment: from a `%%` to the next `%%`, also
 *     inline and across blocks, as Obsidian reads it;
 *   - lines of a CommonMark HTML block, types 1 to 7 (CommonMark 0.31, §4.6),
 *     `<!-- … -->` being type 2.
 * A line counts as hidden when it starts inside a comment or belongs to an
 * HTML block. The frontmatter and fenced code are not parsed for either.
 *
 * Content-only like markdownStructure (#68).
 */

import { nonBodyLineMask } from "./markdownStructure.js";

const OBSIDIAN_COMMENT = "%%";

/** Up to three spaces of indent, then the rest of the line. */
const INDENT_RE = /^ {0,3}(?=\S)/;

// Type 6: the block-level tag names CommonMark lists.
const BLOCK_TAGS = new Set(
	(
		"address article aside base basefont blockquote body caption center col colgroup dd details dialog dir " +
		"div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html " +
		"iframe legend li link main menu menuitem nav noframes ol optgroup option p param search section summary " +
		"table tbody td tfoot th thead title tr track ul"
	).split(" "),
);
const RAW_TAGS = /^<(?:script|pre|style|textarea)(?:\s|>|$)/i;
const RAW_END = /<\/(?:script|pre|style|textarea)>/i;
const TAG_NAME_RE = /^<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s|\/?>|$)/;

// Type 7: one complete open or closing tag, and nothing but blanks behind it.
const ATTRIBUTE = String.raw`\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s*=\s*(?:[^\s"'=<>\x60]+|'[^']*'|"[^"]*"))?`;
const OPEN_TAG = String.raw`<[A-Za-z][A-Za-z0-9-]*(?:${ATTRIBUTE})*\s*\/?>`;
const CLOSING_TAG = String.raw`<\/[A-Za-z][A-Za-z0-9-]*\s*>`;
const COMPLETE_TAG_LINE = new RegExp(`^(?:${OPEN_TAG}|${CLOSING_TAG})\\s*$`);

/**
 * How an HTML block that starts on a line ends: at the first line that meets
 * `until`, or at the next blank line.
 *
 * The end conditions are CommonMark's and nothing else. This is no HTML
 * filter: it decides which lines Markdown does not parse, as markdown-it does
 * for Obsidian. So a type-2 block ends at `-->` only; a browser also closes a
 * comment at `--!>`, but CommonMark does not end the block there, and the
 * lines up to `-->` are still raw HTML, not Markdown headings.
 */
type BlockEnd = { readonly until: (line: string) => boolean } | { readonly untilBlank: true };

const endsAt = (marker: string): BlockEnd => ({ until: (line) => line.includes(marker) });

/**
 * The HTML block a line opens, or null. `afterParagraph` is true when the line
 * would continue a paragraph: a type-7 block cannot interrupt one.
 */
function htmlBlockStart(line: string, afterParagraph: boolean): BlockEnd | null {
	const indent = INDENT_RE.exec(line);
	if (indent === null) return null;
	const text = line.slice(indent[0].length);
	if (!text.startsWith("<")) return null;

	if (RAW_TAGS.test(text)) return { until: (l) => RAW_END.test(l) }; // type 1
	if (text.startsWith("<!--")) return endsAt("-->"); // type 2
	if (text.startsWith("<?")) return endsAt("?>"); // type 3
	if (/^<![A-Za-z]/.test(text)) return endsAt(">"); // type 4
	if (text.startsWith("<![CDATA[")) return endsAt("]]>"); // type 5

	const name = TAG_NAME_RE.exec(text)?.[1]?.toLowerCase();
	if (name !== undefined && BLOCK_TAGS.has(name)) return { untilBlank: true }; // type 6
	if (!afterParagraph && COMPLETE_TAG_LINE.test(text)) return { untilBlank: true }; // type 7
	return null;
}

const isBlank = (line: string): boolean => line.trim() === "";

/** Mark each line that belongs to a CommonMark HTML block (types 1–7). */
function htmlBlockMask(lines: readonly string[], skip: readonly boolean[]): boolean[] {
	const mask = new Array<boolean>(lines.length).fill(false);
	let inParagraph = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (skip[i]) {
			inParagraph = false;
			continue;
		}
		const start = htmlBlockStart(line, inParagraph);
		if (start === null) {
			inParagraph = !isBlank(line);
			continue;
		}
		// The block runs to its end condition; the line that meets it belongs to it.
		let end = i;
		if ("until" in start) {
			while (end < lines.length - 1 && !start.until(lines[end] ?? "")) end++;
		} else {
			while (end < lines.length - 1 && !isBlank(lines[end + 1] ?? "") && !skip[end + 1]) end++;
		}
		for (let j = i; j <= end; j++) mask[j] = true;
		i = end;
		inParagraph = false;
	}
	return mask;
}

/** Mark each line that starts inside an Obsidian `%% … %%` comment. */
function obsidianCommentMask(lines: readonly string[], skip: readonly boolean[]): boolean[] {
	const mask = new Array<boolean>(lines.length).fill(false);
	let open = false;
	for (let i = 0; i < lines.length; i++) {
		if (skip[i]) continue;
		mask[i] = open;
		const markers = (lines[i] ?? "").split(OBSIDIAN_COMMENT).length - 1;
		if (markers % 2 === 1) open = !open;
	}
	return mask;
}

/**
 * Mark each line Obsidian does not show as Markdown: inside a `%% … %%`
 * comment or part of an HTML block. A line inside both is marked once.
 */
export function hiddenLineMask(lines: readonly string[]): boolean[] {
	const view = lines.map((line) => line.replace(/\r$/, ""));
	const skip = nonBodyLineMask(view);
	const comments = obsidianCommentMask(view, skip);
	// A `<div>` inside a `%%` comment opens no block: comments are read first.
	const html = htmlBlockMask(view, skip.map((s, i) => s || (comments[i] ?? false)));
	return view.map((_, i) => (comments[i] ?? false) || (html[i] ?? false));
}
