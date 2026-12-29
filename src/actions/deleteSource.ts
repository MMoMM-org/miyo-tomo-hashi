/**
 * deleteSource handler — trash the source file via Obsidian's trash facility.
 *
 * Idempotency:
 *   source present → trashed via vault.trash (the port method; backed by
 *                    fileManager.trashFile on the Obsidian adapter); returns applied
 *   source absent  → no-op; returns skipped-already
 *
 * Stale-write guard (schema v5): an action that carries
 * `expected_body_sha256` for a markdown source is checked first. The file is
 * read from disk (`vault.read`, never the cache) directly before the trash
 * call, and a body that no longer hashes to the expectation is kept and
 * refused. Anything else — an attachment, a v3/v4 action — is trashed without
 * a read. [ref: spec 009 PRD/F4; Tomo SDD 052 contract §7]
 *
 * Deletion honors the user's Obsidian "Deleted files" preference (system trash
 * / .trash / permanent). When that preference is permanent, the executor
 * surfaces a one-time warning. [ref: PRD/F4; Kokoro decision 2026-06-12]
 */

import type { DeleteSourceAction } from "../schema/types.js";
import type { ActionOutcome } from "../executor/state.js";
import { EXPECTATIONS, expectationFor, guard } from "./guards/expectations.js";
import type { HandlerContext } from "./types.js";

// L4: shared handler outcome union — see skip.ts. "failed" is the v5 guard
// (a refusal, or a source that could not be read for it); vault.trash()
// failures still bubble as exceptions, not outcomes.
type HandlerOutcome = Extract<
	ActionOutcome,
	{ kind: "applied" | "skipped-already" | "failed" }
>;

export async function deleteSource(
	action: DeleteSourceAction,
	ctx: HandlerContext,
): Promise<HandlerOutcome> {
	const { vault } = ctx;

	if (!(await vault.exists(action.source_path))) {
		return { kind: "skipped-already" };
	}

	if (expectationFor(action) !== null) {
		let content: string;
		try {
			content = await vault.read(action.source_path);
		} catch {
			return unreadable(action);
		}
		// A whole body is always there to observe: `null` is unreachable while
		// the handler and the registry share the locator (here: the whole body).
		// It is the registry's shared signature, kept on the safe side.
		const observed = EXPECTATIONS.delete_source.observe(content, action);
		if (observed === null) return unreadable(action);
		const refusal = guard(action, observed);
		if (refusal) return refusal;
	}

	await vault.trash(action.source_path);
	return { kind: "applied" };
}

/** Not a refusal: nothing was compared, so there is nothing to apply anyway. */
function unreadable(action: DeleteSourceAction): HandlerOutcome {
	return { kind: "failed", reason: `Could not read source: ${action.source_path}` };
}
