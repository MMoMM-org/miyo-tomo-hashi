/**
 * replaceSection handler — OVERWRITE the body of a heading section in an
 * arbitrary vault note. The deliberate counterpart to `insert_under_marker`:
 * where insert appends and never replaces, `replace_section` writes over the
 * section body. Breaking the "append, never replace" invariant is the whole
 * point of the action, so it is explicit and opt-in (its own action kind)
 * rather than a mode on an insert. (Tomo handoff 2026-06-25.)
 *
 * Heading-scoped for v1: the `anchor` must be `heading`. The replaced range is
 * the section body — the line after the heading down to the next heading of
 * same-or-higher level, or EOF — exactly the range `insert_under_marker`'s
 * `inside`-on-heading computes (reuses sectionLocator). The heading line itself
 * is preserved.
 *
 * The heading must be unambiguous: when its text occurs more than once
 * (outside code fences and frontmatter) the action fails without a write
 * (Tomo handoff 2026-12-21, Ask 2.4). Replacement lines take the note's line
 * endings (CRLF stays CRLF).
 *
 * Section fingerprint (schema_version 5, Tomo spec 051): when the action
 * carries `expected_section_sha256`, the body span is hashed on the content
 * `vault.process` hands over and compared BEFORE the identical-body skip. A
 * mismatch means the user edited the section after Tomo read it, so the action
 * fails and nothing is written (ADR-029 §4: no component overwrites data). The
 * handler checks whenever the field is present; the schema makes it required
 * for v5 sets. `node:crypto` because the process callback is synchronous.
 *
 * Behaviour guarantees:
 *   - Modify-only, never create — missing `target_path` fails gracefully.
 *   - Null value / non-heading anchor / anchor-not-found → fail gracefully,
 *     never a blind write.
 *   - Body already byte-identical to `content` → skipped-already (no rewrite).
 *
 * Anchor resolution reads file content, NOT the async metadataCache — same
 * race discipline as link_to_moc. [miyo-tomo-hashi#68] The section resolves
 * INSIDE the `vault.process` callback on the content it hands over
 * (processResolved), so a range from an earlier read never overwrites lines of
 * a note that changed since; a heading that no longer resolves fails without a
 * write. [#180]
 *
 * [ref: Tomo handoff 2026-06-25 block-anchor-and-replace-section; Tomo spec
 *  024-tag-handler-framework]
 */

import { createHash } from "node:crypto";
import type { ReplaceSectionAction } from "../schema/types.js";
import { type HandlerContext } from "./types.js";
import { processResolved, type EditOutcome, type ResolvedEdit } from "./processResolved.js";
import { locateSection } from "./sectionLocator.js";
import { matchLineEndings, replaceLines } from "./blockInsert.js";
import { parseHeadings } from "./markdownStructure.js";

type ReplaceOutcome = EditOutcome;

export async function replaceSection(
	action: ReplaceSectionAction,
	ctx: HandlerContext,
): Promise<ReplaceOutcome> {
	const { vault } = ctx;
	const path = action.target_path;

	if (!(await vault.exists(path))) {
		return { kind: "failed", reason: "target note missing" };
	}

	const value = action.anchor.value;
	if (value === null) {
		return { kind: "failed", reason: "anchor not found (null value)" };
	}

	if (action.anchor.type !== "heading") {
		return { kind: "failed", reason: "replace_section v1 supports heading anchors only" };
	}

	return processResolved(vault, path, (current) => replaceBody(current, action, value));
}

/** `content` with the section body replaced, or the outcome to report without writing. */
function replaceBody(
	content: string,
	action: ReplaceSectionAction,
	value: string,
): ResolvedEdit {
	const occurrences = parseHeadings(content.split("\n")).filter((h) => h.heading === value).length;
	if (occurrences > 1) {
		return {
			kind: "failed",
			reason: `ambiguous anchor: heading '${value}' occurs ${occurrences} times`,
		};
	}

	const section = locateSection(content, value);
	if (section === null || section.kind !== "heading") {
		return { kind: "failed", reason: `anchor not found: ${value}` };
	}

	const hasTrailingNewline = content.endsWith("\n");
	const lines = content.split("\n");
	const body = hasTrailingNewline ? lines.slice(0, -1) : lines;
	const start = section.startLine;
	const endInclusive = section.endLine === -1 ? body.length - 1 : section.endLine;
	const newLines = matchLineEndings(content, action.content.split("\n"));

	// Byte-identical body → no-op. Consistent with insert_under_marker's
	// duplicate guard; harmless and avoids a redundant rewrite.
	const existing = body.slice(start, endInclusive + 1);

	const expected = action.expected_section_sha256;
	if (expected !== undefined && sectionSha256(existing) !== expected) {
		return {
			kind: "failed",
			reason: `section '${value}' in ${action.target_path} changed since Tomo read it — nothing replaced; ask Tomo to redo the change`,
		};
	}

	if (existing.length === newLines.length && existing.every((l, i) => l === newLines[i])) {
		return { kind: "skipped-already" };
	}

	return replaceLines(content, start, section.endLine, newLines);
}

/**
 * The v5 section fingerprint: one trailing `\r` removed per line, joined with
 * `\n`, UTF-8, SHA-256, lowercase hex. No other normalisation, so it matches
 * the bytes Tomo hashed on its Kado read. An empty section hashes "".
 */
function sectionSha256(lines: readonly string[]): string {
	const text = lines.map((line) => line.replace(/\r$/, "")).join("\n");
	return createHash("sha256").update(text, "utf8").digest("hex");
}
