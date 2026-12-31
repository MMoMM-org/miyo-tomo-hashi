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
 * HTML block. The frontmatter, fenced code and indented code are not parsed
 * for either, and a `%%` inside an inline code span opens no comment.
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

const ATX_HEADING_RE = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const LIST_ITEM_RE = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const CODE_INDENT_RE = /^(?: {4}|\t)/;

/**
 * Mark each line of an indented code block: indented by four spaces or a tab,
 * after a blank line (or another such line), and not inside a list, where the
 * same indent continues a list item. Simplified from CommonMark §4.4: a list
 * ends at the first unindented line after a blank one.
 */
function indentedCodeMask(lines: readonly string[], skip: readonly boolean[]): boolean[] {
	const mask = new Array<boolean>(lines.length).fill(false);
	let inList = false;
	let afterBlank = true; // the note's first body line may open a code block
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (skip[i]) {
			afterBlank = false;
			continue;
		}
		if (isBlank(line)) {
			afterBlank = true;
			continue;
		}
		const indented = CODE_INDENT_RE.test(line);
		if (indented && !inList && (afterBlank || mask[i - 1] === true)) {
			mask[i] = true;
		} else if (LIST_ITEM_RE.test(line)) {
			inList = true;
		} else if (!indented && afterBlank) {
			inList = false;
		}
		afterBlank = false;
	}
	return mask;
}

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
			// A heading is no paragraph: a type-7 block may follow it directly.
			// A list item or a quote is: its next line continues it (CommonMark
			// lazy continuation), so no type-7 block starts there.
			inParagraph = !isBlank(line) && !ATX_HEADING_RE.test(line);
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

/**
 * Whether a comment is open at the end of `line`, given whether one was open
 * at its start. Outside a comment an inline code span is skipped whole: a
 * `%%` inside it is code, not a comment marker (CommonMark §6.1, a backtick
 * run closed by a run of the same length). Inside a comment only the next
 * `%%` counts.
 */
function commentOpenAfter(line: string, open: boolean): boolean {
	let i = 0;
	while (i < line.length) {
		if (open) {
			const close = line.indexOf(OBSIDIAN_COMMENT, i);
			if (close === -1) return true;
			open = false;
			i = close + OBSIDIAN_COMMENT.length;
			continue;
		}
		if (line[i] === "`") {
			let run = 1;
			while (line[i + run] === "`") run++;
			const end = closingRun(line, i + run, run);
			i = end === -1 ? i + run : end + run;
			continue;
		}
		if (line.startsWith(OBSIDIAN_COMMENT, i)) {
			open = true;
			i += OBSIDIAN_COMMENT.length;
			continue;
		}
		i++;
	}
	return open;
}

/** Index of the next run of exactly `length` backticks from `from`, or -1. */
function closingRun(line: string, from: number, length: number): number {
	for (let i = from; i < line.length; i++) {
		if (line[i] !== "`") continue;
		let run = 1;
		while (line[i + run] === "`") run++;
		if (run === length) return i;
		i += run - 1;
	}
	return -1;
}

/** Mark each line that starts inside an Obsidian `%% … %%` comment. */
function obsidianCommentMask(lines: readonly string[], skip: readonly boolean[]): boolean[] {
	const mask = new Array<boolean>(lines.length).fill(false);
	let open = false;
	for (let i = 0; i < lines.length; i++) {
		if (skip[i]) continue;
		mask[i] = open;
		open = commentOpenAfter(lines[i] ?? "", open);
	}
	return mask;
}

/**
 * Mark each line Obsidian does not show as Markdown: inside a `%% … %%`
 * comment or part of an HTML block. A line inside both is marked once.
 */
export function hiddenLineMask(lines: readonly string[]): boolean[] {
	const view = lines.map((line) => line.replace(/\r$/, ""));
	const nonBody = nonBodyLineMask(view);
	const code = indentedCodeMask(view, nonBody);
	const skip = nonBody.map((s, i) => s || (code[i] ?? false));
	const comments = obsidianCommentMask(view, skip);
	// A `<div>` inside a `%%` comment opens no block: comments are read first.
	const html = htmlBlockMask(view, skip.map((s, i) => s || (comments[i] ?? false)));
	return view.map((_, i) => (comments[i] ?? false) || (html[i] ?? false));
}
