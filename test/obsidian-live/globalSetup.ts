// Ported from MMoMM-org/obsidian-story-forge test/live/globalSetup.ts (MIT). Changes: Hashi config
// and banner, shared run stamp for the workers, reporter hook for runs without live files, the
// run-wide isolation gate (T2.4).
/**
 * Live run preamble and run-wide isolation gate, run by the main vitest process
 * (spec 008 T1.1, T2.4; PRD F2 AC1, F1 AC1; SDD ADR-8).
 *
 * Why this file exists: collection-time logs of skipped files are not shown, so the
 * skip reason (container, CI, HASHI_OBSIDIAN_LIVE=0) or the output folder is printed
 * here once. It also fixes the run stamp in the environment before the forked worker
 * starts, so every file of one run writes to the same output folder. And it brackets
 * the whole run with the isolation fingerprint (isolationGate.ts): taken before the
 * first live file, compared in the teardown after the last — a change fails the run.
 *
 * vitest runs globalSetup only when it found test files; the banner reporter's onInit
 * runs before file discovery, so the reason is printed on every run. Both call
 * `announceLiveRun`, which prints once per process (guarded through the environment,
 * since vitest loads this module separately for the reporter and for globalSetup).
 */
import { liveBanner, loadLiveConfig, runStamp } from "./config";
import { liveIsolationGate, type IsolationGate } from "./isolationGate";

const SHOWN = "HASHI_OBSIDIAN_BANNER_SHOWN";

export function announceLiveRun(): void {
	process.env["HASHI_OBSIDIAN_RUN_STAMP"] ??= runStamp(new Date());
	if (process.env[SHOWN] === "1") return;
	process.env[SHOWN] = "1";
	process.stdout.write(liveBanner(loadLiveConfig()));
}

export interface GlobalSetupDeps {
	announce(): void;
	/** Built when the run starts (the live config is read then, not at import). */
	gate(): IsolationGate;
}

/** The globalSetup function: banner, fingerprint before the run; its returned teardown compares after it. */
export function createGlobalSetup(deps: GlobalSetupDeps): () => Promise<() => Promise<void>> {
	return async () => {
		deps.announce();
		const gate = deps.gate();
		await gate.before();
		return () => gate.after();
	};
}

export default function setup(): Promise<() => Promise<void>> {
	return createGlobalSetup({ announce: announceLiveRun, gate: () => liveIsolationGate(loadLiveConfig()) })();
}
