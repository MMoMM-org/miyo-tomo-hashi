import { defineConfig } from "vitest/config";

// The shared live tests, in a real Obsidian: npm run live:test (#263). The unit
// tests have their own configuration, vitest.config.ts; the older spec-008 harness
// (npm run test:obsidian) has vitest.obsidian-live.config.ts. This name is the one
// scripts/obsidian-live/tests.mjs runs.
export default defineConfig({
	test: {
		include: ["test/obsidian/**/*.test.ts"],
		// All tests share one running Obsidian.
		fileParallelism: false,
		maxWorkers: 1,
		testTimeout: 60_000,
		hookTimeout: 60_000,
	},
});
