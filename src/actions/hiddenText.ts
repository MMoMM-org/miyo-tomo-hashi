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
 * Hidden here, as Obsidian's own parser reads it (measured against the
 * parser in Obsidian 1.15.0's worker.js, miyo-tomo-hashi#259):
 *   - lines of an Obsidian comment across lines. It opens only on a line that
 *     begins with `%%`, after three spaces at most, with no further `%` on
 *     that line; it may interrupt a paragraph or a list. It closes at the
 *     next `%%`, wherever on a line it stands, or runs to the end of the
 *     note. A `%%` in prose, in a quote or in a heading opens nothing, and a
 *     `%% … %%` on one line hides only inline text;
 *   - lines of an HTML block, types 1 to 7 (CommonMark 0.31, §4.6, with the
 *     type-6 tag names of Obsidian's parser), `<!-- … -->` being type 2 —
 *     except a start line directly followed by a `---` or `===` line, which
 *     Obsidian reads as a setext heading, and none inside a list item;
 *   - lines of fenced and indented code, which Obsidian shows as code, not
 *     as Markdown.
 * A line counts as hidden when it starts inside a comment, opens one, belongs
 * to an HTML block or is code. The frontmatter is not parsed, and neither a
 * comment nor an HTML block opens inside code.
 *
 * Content-only like markdownStructure (#68).
 */

import { frontmatterLineCount, isCodeFenceLine, isThematicBreak, nonBodyLineMask } from "./markdownStructure.js";

const OBSIDIAN_COMMENT = "%%";

/** Up to three spaces of indent, then the rest of the line. */
const INDENT_RE = /^ {0,3}(?=\S)/;

// Type 6: the block-level tag names of Obsidian's parser (remark-parse 8).
// Not CommonMark's list: it adds hgroup, meta, pre and source and lacks
// search, so a lone `</pre>` opens a block as it does in Obsidian (#259).
const BLOCK_TAGS = new Set(
	(
		"address article aside base basefont blockquote body caption center col colgroup dd details dialog dir " +
		"div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr " +
		"html iframe legend li link main menu menuitem meta nav noframes ol optgroup option p param pre section " +
		"source title summary table tbody td tfoot th thead tr track ul"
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
/** A list item line; `* * *` and `- - -` are dividers, not items. */
const isListItem = (line: string): boolean => LIST_ITEM_RE.test(line) && !isThematicBreak(line);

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
		} else if (isListItem(line)) {
			inList = true;
		} else if (!indented && afterBlank) {
			inList = false;
		}
		afterBlank = false;
	}
	return mask;
}

/** A line that opens an Obsidian comment running across lines. */
const COMMENT_OPEN_RE = /^ {0,3}%%[^%]*$/;

/** A setext underline: under a line that could start a paragraph, a heading. */
const SETEXT_UNDERLINE_RE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/** A line indented by a space or a tab, with text after the indent. */
const INDENTED_LINE_RE = /^[ \t]+\S/;

/**
 * Whether an unindented line directly below a list item continues its text
 * (lazy continuation) instead of ending the list: anything but a line that
 * starts a block of its own.
 */
function continuesLazily(line: string): boolean {
	return !(
		ATX_HEADING_RE.test(line) ||
		SETEXT_UNDERLINE_RE.test(line) ||
		isThematicBreak(line) ||
		isCodeFenceLine(line) ||
		/^ {0,3}>/.test(line) ||
		COMMENT_OPEN_RE.test(line)
	);
}

/**
 * Mark each line Obsidian does not show as Markdown: inside a `%% … %%`
 * comment, part of an HTML block, or code. One pass, because whichever opens
 * first hides the others' syntax: a `<div>` or a code fence inside a comment
 * opens nothing, and a `%%` inside an HTML block or fenced code opens no
 * comment. Code lines count too, so a fence a comment hides does not leave
 * the headings after it to a fence count that did not see the comment.
 * Inside a list item (its indented lines, and the lines that continue its
 * text) neither a comment nor an HTML block opens across blocks: Obsidian
 * ends them with the item.
 */
export function hiddenLineMask(lines: readonly string[]): boolean[] {
	const view = lines.map((line) => line.replace(/\r$/, ""));
	const frontmatter = frontmatterLineCount(view);
	const code = indentedCodeMask(view, nonBodyLineMask(view));
	const mask = new Array<boolean>(view.length).fill(false);

	let comment = false;
	let fence = false;
	let block: BlockEnd | null = null;
	let inParagraph = false;
	let inList = false;
	let afterBlank = false;
	for (let i = frontmatter; i < view.length; i++) {
		const line = view[i] ?? "";
		const blank = isBlank(line);
		const indented = INDENTED_LINE_RE.test(line);
		const inItem = inList && !blank && (indented || (!afterBlank && continuesLazily(line)));
		// Lines inside a fence, a comment or an HTML block are not Markdown:
		// they neither start nor end a list.
		const endsBlock = block !== null && "untilBlank" in block && (blank || code[i] === true);
		if (!fence && !comment && (block === null || endsBlock)) {
			if (isListItem(line)) inList = true;
			else if (!blank && !inItem) inList = false;
			afterBlank = blank;
		}

		if (fence) {
			mask[i] = true;
			fence = !isCodeFenceLine(line);
			continue;
		}
		// A block that runs to a blank line ends before one, and before code.
		if (block !== null && "untilBlank" in block && (isBlank(line) || code[i])) block = null;
		if (code[i]) {
			mask[i] = true;
			inParagraph = false;
			continue;
		}
		if (comment) {
			mask[i] = true;
			// The next `%%` closes it; the rest of that line opens nothing.
			comment = !line.includes(OBSIDIAN_COMMENT);
			inParagraph = false;
			continue;
		}
		if (block !== null) {
			mask[i] = true;
			if ("until" in block && block.until(line)) block = null;
			continue;
		}
		if (isCodeFenceLine(line)) {
			mask[i] = true;
			fence = true;
			inParagraph = false;
			continue;
		}
		const next = view[i + 1];
		const setext = next !== undefined && !code[i + 1] && SETEXT_UNDERLINE_RE.test(next);
		const start = setext || inItem ? null : htmlBlockStart(line, inParagraph);
		if (start !== null) {
			// The line that meets the end condition belongs to the block.
			mask[i] = true;
			block = "until" in start && start.until(line) ? null : start;
			inParagraph = false;
			continue;
		}
		if (COMMENT_OPEN_RE.test(line) && !inItem) {
			mask[i] = true;
			comment = true;
			inParagraph = false;
			continue;
		}
		// A heading is no paragraph: a type-7 block may follow it directly.
		// A list item or a quote is: its next line continues it (CommonMark
		// lazy continuation), so no type-7 block starts there.
		inParagraph = !isBlank(line) && !ATX_HEADING_RE.test(line);
	}
	return mask;
}
