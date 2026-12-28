/**
 * replaceBetweenMarkers handler — replace ONLY the lines strictly between a
 * start-marker line and its end-marker line in an existing note (#179).
 *
 * Why it exists: Tomo's `/review` (Tomo spec 046) writes one block per section
 * of the user's own weekly/monthly/quarterly note, fenced by two invisible
 * marker lines (`%% tomo:s1 2026-W13 %%` … `%% /tomo:s1 2026-W13 %%`). The
 * first delivery is an `insert_under_marker`; a re-run must refresh just that
 * block. `replace_section` would discard the user's text in the same section,
 * so this is its own kind, with the marker lines and every line outside them
 * kept byte-identical.
 *
 * Marker lines (Tomo handoff 2026-11-14 §2): unfenced, starting at column 0,
 * `line.trimEnd() === marker` (trailing whitespace and `\r` tolerated). The
 * start marker must be unique in the whole note; the end is the first end
 * marker after it, and any other end-marker line is an error. The optional
 * `scope` is a level-aware heading lookup (no callout fallback) that can only
 * turn an apply into a failure.
 *
 * Race discipline: the markers are resolved INSIDE the `vault.process`
 * callback on the content it hands over (processResolved) — line indexes from
 * an earlier read are never spliced into a note that may have changed since.
 * When the markers do not resolve, or the block already equals `content`,
 * process() writes nothing.
 *
 * Block guard (schema_version 5, Tomo spec 052): when the action carries
 * `expected_block_sha256`, the lines between the markers are hashed on that
 * same content and compared. A mismatch means the block was edited after Tomo
 * read it, so this action is refused and nothing is written; other actions of
 * the set are not affected. Order (contract §1): locate, "block already equals
 * content" (skipped-already), compare, write. The hash ignores CRLF.
 *
 * Line endings: new lines take the start-marker line's ending, so a CRLF note
 * stays CRLF.
 *
 * [ref: Tomo handoff 2026-11-14 replace-between-markers; Tomo spec 046;
 *  spec 009 PRD F3, SDD/ADR-3]
 */

import type { ReplaceBetweenMarkersAction } from "../schema/types.js";
import { type HandlerContext } from "./types.js";
import { EXPECTATIONS, guard } from "./guards/expectations.js";
import { locateMarkerBlock } from "./guards/locators.js";
import { processResolved, type EditOutcome, type ResolvedEdit } from "./processResolved.js";

export async function replaceBetweenMarkers(
	action: ReplaceBetweenMarkersAction,
	ctx: HandlerContext,
): Promise<EditOutcome> {
	const { vault } = ctx;
	const path = action.target_path;

	if (!(await vault.exists(path))) {
		return { kind: "failed", reason: "target note missing" };
	}
	if (action.start_marker === action.end_marker) {
		return { kind: "failed", reason: "markers equal" };
	}

	return processResolved(vault, path, (current) => replaceBlock(current, action));
}

/** The rewritten content, or the outcome to report without writing. */
function replaceBlock(content: string, action: ReplaceBetweenMarkersAction): ResolvedEdit {
	const block = locateMarkerBlock(content, action.start_marker, action.end_marker, action.scope);
	if (!block.found) return { kind: "failed", reason: block.reason };
	const { start, end } = block;

	const lines = content.split("\n");
	const eol = lines[start]!.endsWith("\r") ? "\r" : "";
	const wanted = action.content === "" ? [] : action.content.split("\n");
	const existing = lines.slice(start + 1, end);
	const unchanged =
		existing.length === wanted.length &&
		existing.every((line, i) => stripCr(line) === wanted[i]);
	if (unchanged) return { kind: "skipped-already" };

	// The registry locates the block with `locateMarkerBlock` as well, so it
	// observes the lines found above; `null` is unreachable while the handler
	// and the registry share the locator.
	const observed = EXPECTATIONS.replace_between_markers.observe(content, action);
	if (observed === null) return { kind: "failed", reason: "start marker not found" };
	const refusal = guard(action, observed);
	if (refusal) return refusal;

	lines.splice(start + 1, end - start - 1, ...wanted.map((line) => line + eol));
	return lines.join("\n");
}

function stripCr(line: string): string {
	return line.endsWith("\r") ? line.slice(0, -1) : line;
}
