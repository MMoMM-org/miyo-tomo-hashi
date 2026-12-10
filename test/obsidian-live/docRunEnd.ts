/**
 * Ending an executor run in a docs shot's undo step (spec 008 T4.3, SDD ADR-9).
 *
 * Why this file exists: the executor scenes of the docs screenshot run (docScenes.ts) change the docs
 * vault — notes edited, run logs added to the inbox. Their undo step must finish the run AND put the
 * vault back, and the restore must happen however the finishing went (a run that never ends, a failing
 * in-page step); otherwise every later run-log/executor shot starts on a changed vault and its image is
 * silently wrong. The sequencing is here, with the page behind `RunEndDeps`, so it is unit-tested
 * without Obsidian (test/unit/obsidian-live/docRunEnd.test.ts); docScenes.ts supplies the snippets.
 */

/** One in-page step towards "no run in flight" (docScenes.ts finishRunStepSnippet). */
export type RunStep = "done" | "disclosure" | "closing" | "cancelling" | "running";

export interface RunEndDeps {
	/** One step: gate released, a disclosure answered, a preview cancelled, a summary closed. */
	step(): Promise<RunStep>;
	/** Releases the gate hook (best effort, before the restore when the run did not end). */
	release(): Promise<unknown>;
	/** Writes the vault's content files back and removes extra inbox files. */
	restore(): Promise<unknown>;
	sleep(ms: number): Promise<void>;
	now(): number;
	/** How long the whole run may take to finish. */
	timeoutMs: number;
	/** Bounded poll interval between steps. */
	pollMs: number;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Steps until two reads in a row say "done"; a failing step is retried until the deadline. */
async function untilNoRun(deps: RunEndDeps): Promise<void> {
	const deadline = deps.now() + deps.timeoutMs;
	let doneReads = 0;
	let last: RunStep = "running";
	let lastError: unknown = null;
	while (doneReads < 2) {
		if (deps.now() > deadline) {
			const cause = lastError === null ? "" : `; last error: ${message(lastError)}`;
			throw new Error(`the executor run did not finish within ${deps.timeoutMs} ms (last step: ${last}${cause})`);
		}
		try {
			last = await deps.step();
			lastError = null;
		} catch (e) {
			lastError = e;
			last = "running";
		}
		doneReads = last === "done" ? doneReads + 1 : 0;
		if (doneReads < 2) await deps.sleep(deps.pollMs);
	}
}

/**
 * Ends the run, then restores the vault — unconditionally. The run's error is rethrown after the
 * restore (a gate release is tried first); a restore error is thrown when the run ended, or appended to
 * the run's error when both failed.
 */
export async function endRunThenRestore(deps: RunEndDeps): Promise<void> {
	let runError: unknown = null;
	try {
		await untilNoRun(deps);
	} catch (e) {
		runError = e;
		await deps.release().catch(() => undefined);
	}
	try {
		await deps.restore();
	} catch (restoreError) {
		if (runError === null) throw restoreError;
		throw new Error(`${message(runError)}; the vault restore failed too: ${message(restoreError)}`);
	}
	if (runError !== null) throw runError;
}
