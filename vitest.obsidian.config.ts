import { defineConfig } from "vitest/config";

/**
 * Live Obsidian suite (spec 008, SDD ADR-2/ADR-4; docs/live-testing.md): checks that
 * run against a temporary, real Obsidian on the macOS host. One Obsidian at a time —
 * files run one after another in a single forked worker, in a fixed order, without
 * retries. Elsewhere (container, CI) every check skips and the run exits 0;
 * globalSetup (and the banner reporter, for runs without live files) prints the
 * reason; the run-log reporter writes run.log and the per-row summary.md into the
 * output folder (live runs only). Never part of `npm test` (vitest.config.ts excludes
 * it). Reporters are given as paths so this config imports no local module (vite
 * native config loader).
 */
export default defineConfig({
	test: {
		globals: true,
		environment: "node",
		include: ["test/obsidian-live/**/*.test.ts"],
		pool: "forks",
		maxWorkers: 1,
		fileParallelism: false,
		sequence: { shuffle: false, concurrent: false },
		retry: 0,
		// A check that restarts Obsidian in its body sets lifecycle RESTART_TEST_TIMEOUT_MS itself.
		testTimeout: 90_000,
		// Above a launch's or restart's worst-case waits (lifecycle LAUNCH_WAITS_MS / RESTART_WAITS_MS
		// + margin), so a slow start reports the harness's diagnose/evidence, not vitest's timeout.
		hookTimeout: 270_000,
		globalSetup: ["./test/obsidian-live/globalSetup.ts"],
		passWithNoTests: true,
		reporters: ["default", "./test/obsidian-live/bannerReporter.ts", "./test/obsidian-live/runLog.ts"],
	},
});
