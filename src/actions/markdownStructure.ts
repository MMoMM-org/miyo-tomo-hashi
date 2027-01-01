/**
 * markdownStructure — content-only structural parsing for Markdown notes.
 *
 * Shared by anchorResolver (link_to_moc) and sectionLocator (the daily-note
 * update_* handlers). Both must locate callouts and headings by parsing the
 * freshly-read file content rather than Obsidian's async metadataCache: the
 * cache rebuilds asynchronously after each vault write, so a batch with ≥2
 * actions into the same file races the rebuild and can read a null/stale cache
 * — spuriously missing a structure that is present in the file. Parsing from
 * the current content is the only race-free source of truth. [miyo-tomo-hashi#68]
 *
 * Callout/heading scans skip lines inside fenced code blocks (``` / ~~~) and
 * the leading YAML frontmatter block, which is what the metadataCache did
 * implicitly. Without the frontmatter skip a YAML `# comment` line parses as an
 * H1 anchor (Tomo handoff 2026-12-21, Ask 2.4).
 */

export interface CalloutSpan {
	readonly openerLine: number; // line index of `> [!type] Title`
	readonly endLine: number; // last consecutive `>`-prefixed line (inclusive)
}

export interface HeadingInfo {
	readonly heading: string; // text after the `#`s, trimmed
	readonly level: number; // 1..6
	readonly line: number; // line index of the heading
}

/** A callout's opening line, split into the two halves `[!type] Title` carries. */
export interface CalloutOpener {
	readonly type: string; // the `!type` token, verbatim casing
	readonly title: string; // text after `[!type]`, trimmed
	readonly line: number; // line index of the opener
}

const CODE_FENCE_RE = /^\s*(?:```|~~~)/;
const CALLOUT_FIRST_LINE_RE = /^>\s*\[!(\w+)\]\s*(.*)$/;
const CALLOUT_CONTINUATION_RE = /^>/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const FRONTMATTER_DELIMITER = "---";

const THEMATIC_BREAK_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** Whether `line` is a divider (`---`, `* * *`, `- - -`, `___`), which is never a list item. */
export function isThematicBreak(line: string): boolean {
	return THEMATIC_BREAK_RE.test(line);
}

/** Whether `line` opens or closes a fenced code block. */
export function isCodeFenceLine(line: string): boolean {
	return CODE_FENCE_RE.test(line);
}

/**
 * How many lines the leading frontmatter block takes, delimiters included: a
 * `---` first line through the next `---` line. 0 when there is none, also
 * for a `---` first line with no closing delimiter.
 */
export function frontmatterLineCount(lines: readonly string[]): number {
	if ((lines[0] ?? "").trimEnd() !== FRONTMATTER_DELIMITER) return 0;
	const close = lines.findIndex((line, i) => i > 0 && line.trimEnd() === FRONTMATTER_DELIMITER);
	return close + 1;
}

/**
 * Mark each line that sits inside a fenced code block. Fence delimiter lines
 * themselves are marked too — they are never valid callout/heading anchors.
 */
export function fencedLineMask(lines: readonly string[]): boolean[] {
	const mask = new Array<boolean>(lines.length).fill(false);
	let inFence = false;
	for (let i = 0; i < lines.length; i++) {
		if (CODE_FENCE_RE.test(lines[i] ?? "")) {
			mask[i] = true;
			inFence = !inFence;
			continue;
		}
		mask[i] = inFence;
	}
	return mask;
}

/**
 * Mark each line that is not note body: lines inside fenced code blocks and the
 * leading frontmatter block (a `---` first line through the next `---` line,
 * delimiters included). A `---` first line with no closing delimiter is body.
 */
export function nonBodyLineMask(lines: readonly string[]): boolean[] {
	const mask = fencedLineMask(lines);
	const frontmatter = frontmatterLineCount(lines);
	for (let i = 0; i < frontmatter; i++) mask[i] = true;
	return mask;
}

/** All ATX headings outside fenced code blocks and frontmatter, in document order. */
export function parseHeadings(lines: readonly string[]): HeadingInfo[] {
	const fenced = nonBodyLineMask(lines);
	const headings: HeadingInfo[] = [];
	for (let i = 0; i < lines.length; i++) {
		if (fenced[i]) continue;
		// Strip a CRLF note's trailing `\r`: `.` does not match it, so the
		// anchored HEADING_RE would otherwise reject every heading line.
		const m = HEADING_RE.exec((lines[i] ?? "").replace(/\r$/, ""));
		if (m === null) continue;
		headings.push({ heading: m[2]!.trim(), level: m[1]!.length, line: i });
	}
	return headings;
}

/**
 * Every callout opener (outside fenced code blocks and frontmatter) in document order.
 *
 * The counterpart to `findCallout`, which answers "where is THIS callout" for a
 * caller that already knows the `{type, title}` pair it wants. Enumeration is
 * what a PICKER needs instead: the Suggestions Editor's `SpotPicker` and the
 * Instruction Fixer's anchor picker both offer the user a choice among the
 * callouts a note actually has, and neither can ask `findCallout` for a pair it
 * does not yet know. Both matched openers locally before this existed; it lives
 * here so the opener shape stays defined once, next to the fence masking and
 * the heading parse that are subject to the same #68 content-only rule.
 */
export function enumerateCallouts(lines: readonly string[]): CalloutOpener[] {
	const fenced = nonBodyLineMask(lines);
	const callouts: CalloutOpener[] = [];
	for (let i = 0; i < lines.length; i++) {
		if (fenced[i]) continue;
		const m = CALLOUT_FIRST_LINE_RE.exec(withoutCr(lines[i] ?? ""));
		if (m === null) continue;
		callouts.push({ type: m[1]!, title: m[2]!.trim(), line: i });
	}
	return callouts;
}

/**
 * First callout (outside code fences and frontmatter) whose type and title match. `type` is
 * compared case-insensitively when given; null matches any callout type. `title`
 * is always compared case-insensitively. The body extends through consecutive
 * `>`-prefixed lines. Returns the span or null when no callout matches.
 */
export function findCallout(
	lines: readonly string[],
	type: string | null,
	title: string,
): CalloutSpan | null {
	const wantType = type === null ? null : type.toLowerCase();
	const wantTitle = title.trim().toLowerCase();
	const fenced = nonBodyLineMask(lines);

	for (let i = 0; i < lines.length; i++) {
		if (fenced[i]) continue;
		const m = CALLOUT_FIRST_LINE_RE.exec(withoutCr(lines[i] ?? ""));
		if (m === null) continue;
		if (wantType !== null && m[1]!.toLowerCase() !== wantType) continue;
		if (m[2]!.trim().toLowerCase() !== wantTitle) continue;

		let endLine = i;
		for (let j = i + 1; j < lines.length; j++) {
			if (!CALLOUT_CONTINUATION_RE.test(lines[j] ?? "")) break;
			endLine = j;
		}
		return { openerLine: i, endLine };
	}

	return null;
}

/**
 * `line` without the trailing `\r` a CRLF note leaves after a split on `\n`;
 * `(.*)$` in the opener pattern would otherwise reject the line (#222).
 */
function withoutCr(line: string): string {
	return line.endsWith("\r") ? line.slice(0, -1) : line;
}
