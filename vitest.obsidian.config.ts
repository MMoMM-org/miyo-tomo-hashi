import { defineConfig } from "vitest/config";

/**
 * Live Obsidian suite (spec 008, SDD ADR-2/ADR-4; docs/live-testing.md): checks that
 * run against a temporary, real Obsidian on the macOS host. One Obsidian at a time —
 * files run one after another in a single forked worker, in a fixed order, without
 * retries. Elsewhere (container, CI) every check skips and the run exits 0;
 * globalSetup (and the banner reporter, for runs without live files) prints the
 * reason. Never part of `npm test` (vitest.config.ts excludes it). The reporter is
 * given as a path so this config imports no local module (vite native config loader).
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
		testTimeout: 90_000,
		hookTimeout: 120_000,
		globalSetup: ["./test/obsidian-live/globalSetup.ts"],
		passWithNoTests: true,
		reporters: ["default", "./test/obsidian-live/bannerReporter.ts"],
	},
});
