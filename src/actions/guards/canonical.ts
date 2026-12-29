/**
 * Canonical texts — the one place where Hashi decides which bytes a v5 guard
 * hashes or compares. Tomo computes `expected_section_sha256`,
 * `expected_block_sha256` and `expected_body_sha256` on its own read of a
 * note; a guard only works when Hashi reduces the note to the same text, so
 * the rules live here once and are checked against Tomo's vectors
 * (test/fixtures/052-guard-vectors/texts.json). `replace_section` hashes
 * through this module too. (Spec 009 ADR-8.)
 *
 * SHA-256 comes from `node:crypto` because the `vault.process` callback the
 * guards run in is synchronous; Web Crypto's digest is not.
 *
 * Neither canonical text uses `trim`, `trimEnd` or a `\s` pattern: JavaScript
 * and Python disagree on what whitespace is (U+001C to U+001F, U+0085,
 * U+FEFF), and both sides must strip exactly the same characters.
 *
 * [ref: Tomo SDD 052 "Canonical texts", contract §3; spec 009
 *  SDD/CanonicalText; PRD F3-AC3, F4-AC3, F4-AC4, F5-AC8]
 */

import { createHash } from "node:crypto";

const BYTE_ORDER_MARK = "\uFEFF";
const FRONTMATTER_FENCE = "---";

/** What stands in for the inside of a link in `normalizeLinkTargets`. */
const LINK_TARGET_PLACEHOLDER = "§";

/** Lowercase hex SHA-256 of `text` in UTF-8, without Unicode normalisation. */
export function sha256Hex(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * The canonical text of a block or a section: the lines as split on LF, one
 * trailing `\r` removed per line, joined with `\n`. Nothing else changes, so
 * trailing spaces, blank lines at the ends and a U+FEFF all count. No lines
 * give "".
 */
export function canonicalBlock(lines: readonly string[]): string {
	return lines.map((line) => line.replace(/\r$/, "")).join("\n");
}

/**
 * The canonical text of a whole note's body, from its raw content (CRLF and a
 * leading U+FEFF included): frontmatter removed, trailing space, tab and `\r`
 * stripped per line, empty lines at both ends dropped, joined with `\n`.
 */
export function canonicalBody(content: string): string {
	const withoutMark = content.startsWith(BYTE_ORDER_MARK) ? content.slice(1) : content;
	const lines = withoutMark.replace(/\r\n/g, "\n").split("\n");
	const body = withoutFrontmatter(lines).map((line) => line.replace(/[ \t\r]+$/, ""));

	let start = 0;
	while (start < body.length && body[start] === "") start++;
	let end = body.length;
	while (end > start && body[end - 1] === "") end--;

	return body.slice(start, end).join("\n");
}

/**
 * `lines` without the frontmatter: a first line that is exactly `---`, up to
 * and including the next line that is exactly `---`. Without a closing line
 * there is no frontmatter. Stricter than Obsidian on purpose (`--- ` is no
 * fence here), because this is Tomo's rule for the hash.
 */
function withoutFrontmatter(lines: readonly string[]): readonly string[] {
	if (lines[0] !== FRONTMATTER_FENCE) return lines;
	const closing = lines.indexOf(FRONTMATTER_FENCE, 1);
	return closing === -1 ? lines : lines.slice(closing + 1);
}

/**
 * `text` with the whole inside of every `[[…]]`, `![[…]]` and `](…)` replaced
 * by a placeholder, alias included. Two texts that are equal after this differ
 * in link targets alone — what Obsidian rewrites when a note is renamed. A
 * link does not span lines; an unclosed one is left as it is.
 */
export function normalizeLinkTargets(text: string): string {
	return text
		.replace(/\[\[.*?\]\]/g, `[[${LINK_TARGET_PLACEHOLDER}]]`)
		.replace(/\]\(.*?\)/g, `](${LINK_TARGET_PLACEHOLDER})`);
}
