/**
 * blockInsert — shared pure helpers for inserting a multi-line block of text
 * into markdown content by line index.
 *
 * Extracted from linkToMoc so the `link_to_moc` and `insert_under_marker`
 * handlers share one implementation (DRY): both are "put this block of lines
 * at this position" primitives. `replaceLines` adds the overwrite primitive
 * `replace_section` needs. Pure string/array work — no vault access, no
 * Obsidian API — so they are trivially unit-testable and reused verbatim.
 *
 * [ref: PRD/F4 link_to_moc + insert_under_marker; Tomo insert-under-marker
 *  request 2026-06-23; replace_section request 2026-06-25]
 */

/**
 * True iff `block` already appears in `content` as a consecutive run of lines.
 * Generalises the single-line "is this bullet already here" check to multi-line
 * blocks; reduces to exact-line-anywhere when block.length === 1.
 *
 * `from`/`to` (line indexes, `to` exclusive) limit the search to one region;
 * the default is the whole note. `insert_under_marker` passes the section the
 * block lands in, so a matching block elsewhere is never a false skip.
 *
 * A trailing `\r` is ignored on both sides, so a block is recognised in a note
 * with mixed line endings and on an unterminated last line.
 */
export function blockAlreadyPresent(
	content: string,
	block: readonly string[],
	from = 0,
	to = Number.POSITIVE_INFINITY,
): boolean {
	if (block.length === 0) return true;
	const lines = content.split("\n");
	const end = Math.min(to, lines.length);
	for (let i = Math.max(0, from); i + block.length <= end; i++) {
		let matched = true;
		for (let j = 0; j < block.length; j++) {
			if (withoutCr(lines[i + j] ?? "") !== withoutCr(block[j] ?? "")) {
				matched = false;
				break;
			}
		}
		if (matched) return true;
	}
	return false;
}

/**
 * `lines` with a trailing `\r` added when `content` uses CRLF line endings, so
 * an insert or replace does not mix line endings in the note. The helpers here
 * split on `\n` only, which leaves each CRLF line carrying its `\r`.
 */
export function matchLineEndings(content: string, lines: readonly string[]): string[] {
	return content.includes("\r\n") ? lines.map((line) => `${line}\r`) : [...lines];
}

/** Insert `newLines` as a block at index `at` in `content`. Preserves trailing newline. */
export function spliceLines(content: string, at: number, newLines: readonly string[]): string {
	const lines = content.split("\n");
	const hasTrailingNewline = content.endsWith("\n");
	const body = hasTrailingNewline ? lines.slice(0, -1) : lines;
	const index = Math.max(0, Math.min(at, body.length));
	body.splice(index, 0, ...newLines);
	return body.join("\n") + (hasTrailingNewline ? "\n" : "");
}

/**
 * Replace lines `[start..endInclusive]` of `content` with `newLines`.
 * `endInclusive === -1` means "to the end of the file". Preserves trailing
 * newline. The `replace_section` overwrite primitive — symmetric with
 * `spliceLines` (which only inserts).
 */
export function replaceLines(
	content: string,
	start: number,
	endInclusive: number,
	newLines: readonly string[],
): string {
	const lines = content.split("\n");
	const hasTrailingNewline = content.endsWith("\n");
	const body = hasTrailingNewline ? lines.slice(0, -1) : lines;
	const from = Math.max(0, Math.min(start, body.length));
	const to = endInclusive === -1 ? body.length - 1 : Math.min(endInclusive, body.length - 1);
	const deleteCount = Math.max(0, to - from + 1);
	body.splice(from, deleteCount, ...newLines);
	return body.join("\n") + (hasTrailingNewline ? "\n" : "");
}

function withoutCr(line: string): string {
	return line.endsWith("\r") ? line.slice(0, -1) : line;
}
