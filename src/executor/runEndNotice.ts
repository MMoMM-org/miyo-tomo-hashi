/**
 * The text of the notice a run ends with.
 *
 * Why this file exists: the notice is the only thing a silent run shows, so it
 * has to say when changes were refused and where to decide them (spec 009
 * F6-AC1). Refusals are counted apart from the other failures, as in the
 * summary; one refusal is named by kind and note. The text is built from the
 * record's kind and the refusal marker's path only — never from a value or
 * note text (F6-AC7).
 *
 * [ref: spec 009 PRD/F6-AC1, F6-AC7; SDD/User Interface & UX]
 */

import { refusalFinding } from "../actions/guards/refusal.js";
import { isRefusal, splitFailures } from "./state.js";
import type { ActionRecord, RunCounts } from "./state.js";

export interface RunEndNotice {
	readonly text: string;
	/** How many changes were refused; the caller keeps a silent run's notice up for them. */
	readonly refused: number;
	/** How many sets of the run failed validation and did not run at all; kept up like refusals. */
	readonly notRun: number;
}

export function runEndNotice(run: {
	readonly counts: RunCounts;
	readonly records: readonly ActionRecord[];
	/** Sets whose clean-up stopped before it was done. */
	readonly cleanupSkipped: number;
	/** Sets that failed validation (schema, semantic or path check) and did not run. */
	readonly notRun?: number;
}): RunEndNotice {
	const refusals = run.records.filter((record) => isRefusal(record.outcome));
	const { failed, refused } = splitFailures(run.counts, run.records);
	const cleanupNote =
		run.cleanupSkipped > 0
			? ` · cleanup skipped for ${run.cleanupSkipped} set(s), see the developer console`
			: "";
	const notRun = run.notRun ?? 0;
	const notRunNote = notRun > 0 ? ` · ${notRun} set(s) not run, see the run log` : "";
	const text =
		`Hashi run complete — ${run.counts.applied} applied, ${failed} failed` +
		refusalNote(refusals) +
		notRunNote +
		cleanupNote;
	return { text, refused, notRun };
}

function refusalNote(refusals: readonly ActionRecord[]): string {
	const [only] = refusals;
	if (only === undefined) return "";
	const pointer = " — decide in the Instruction Fixer";
	if (refusals.length === 1 && isRefusal(only.outcome)) {
		const { field, path } = only.outcome.refusal;
		return `, 1 refused: ${only.kind} in ${path}${refusalFinding(field)}${pointer}`;
	}
	return `, ${refusals.length} refused${pointer}`;
}
