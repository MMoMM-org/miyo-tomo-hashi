/**
 * processResolved — run a content edit inside `vault.process`, resolving the
 * edit on the content process() hands over, and write nothing when it does
 * not resolve (#180).
 *
 * Why it exists: a handler that computes line indexes on an earlier read
 * (`cachedRead`) and splices them into `current` inside process() lands its
 * block at the wrong place, or overwrites the user's lines, when the note
 * changed in between (editor open, sync, a plugin stamping the note). Doing
 * the whole resolve-and-edit in the transform closes that gap. When the edit
 * has an outcome instead of new content (`failed`, `skipped-already`), the
 * transform throws a sentinel, so both Obsidian's process() and FakeVaultFS
 * write nothing.
 *
 * Line endings: a note that uses CRLF throughout is handed to `edit` with LF
 * endings and written back with CRLF, so no handler has to place `\r` itself.
 * Per-handler `\r` patching kept missing the last line of a note without a
 * final line break, which carries no `\r` (review of #234). Notes with mixed
 * endings are handed over as they are.
 *
 * Shared by every handler that edits a note's text: `insert_under_marker`,
 * `replace_section`, `replace_between_markers`, `link_to_moc`,
 * `add_relationship`, `remove_up_link`, `update_tracker`, `update_log_entry`,
 * `update_log_link`, `edit_note_text` and `resolve_dead_link` (#183, #185).
 */

import type { ActionOutcome } from "../executor/state.js";
import type { VaultFS } from "../vault/VaultFS.js";

export type EditOutcome = Extract<ActionOutcome, { kind: "applied" | "skipped-already" | "failed" }>;

/** The rewritten content, or the outcome to report without writing. */
export type ResolvedEdit = string | Exclude<EditOutcome, { kind: "applied" }>;

/** Thrown inside the process() callback to abort the write with an outcome. */
class Abort extends Error {
	constructor(readonly outcome: EditOutcome) {
		super(outcome.kind);
	}
}

export async function processResolved(
	vault: Pick<VaultFS, "process">,
	path: string,
	edit: (current: string) => ResolvedEdit,
): Promise<EditOutcome> {
	try {
		await vault.process(path, (current) => {
			const view = lfView(current);
			const crlf = view !== current;
			const result = edit(view);
			if (typeof result !== "string") throw new Abort(result);
			return crlf ? result.replace(/\r?\n/g, "\r\n") : result;
		});
	} catch (err) {
		if (err instanceof Abort) return err.outcome;
		throw err;
	}
	return { kind: "applied" };
}

/**
 * `content` as `edit` gets it: LF endings when the note uses CRLF throughout,
 * unchanged otherwise. Line indexes are the same in both. The shared locators
 * read through it, so a guard that looks at a raw note finds the line the
 * handler finds inside `processResolved` (spec 009, ADR-3).
 */
export function lfView(content: string): string {
	return usesCrlfThroughout(content) ? content.replace(/\r\n/g, "\n") : content;
}

/**
 * True when every line break in `content` is CRLF. A doubled `\r` before a
 * break keeps the note out, so the LF view never hides a `\r` that a handler's
 * own one-`\r` stripping (the section fingerprint) would otherwise see.
 */
function usesCrlfThroughout(content: string): boolean {
	return content.includes("\r\n") && !/(^|[^\r])\n/.test(content) && !content.includes("\r\r\n");
}
