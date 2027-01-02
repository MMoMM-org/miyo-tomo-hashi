// @vitest-environment node
/**
 * Suite separation (spec 008 T1.1, PRD F2 AC2, SDD ADR-2/ADR-4): `npm test`
 * never picks up the live Obsidian suite, and the live config runs one file
 * at a time in one forked worker.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import unitConfig from "../../../vitest.config";
import obsidianConfig from "../../../vitest.obsidian-live.config";
import sharedLiveConfig from "../../../vitest.obsidian.config";
import { LAUNCH_WAITS_MS, RESTART_TEST_TIMEOUT_MS, RESTART_WAITS_MS, TIMEOUTS } from "../../obsidian-live/lifecycle";

const LIVE_FILE = "test/obsidian-live/selftest.test.ts";
const HARNESS_UNIT_FILE = "test/unit/obsidian-live/config.test.ts";
const SHARED_LIVE_FILE = "test/obsidian/plugin.test.ts";

const matchesAny = (file: string, patterns: readonly string[] | undefined): boolean =>
	(patterns ?? []).some((pattern) => path.matchesGlob(file, pattern));

const selected = (file: string, include: readonly string[] | undefined, exclude: readonly string[] | undefined): boolean =>
	matchesAny(file, include) && !matchesAny(file, exclude);

describe("vitest.config.ts (npm test)", () => {
	const { include, exclude } = unitConfig.test ?? {};

	it("excludes test/obsidian-live/**", () => {
		expect(exclude).toContain("test/obsidian-live/**");
		expect(selected(LIVE_FILE, include, exclude)).toBe(false);
	});

	it("still runs the harness unit tests and keeps the Docker live suite excluded", () => {
		expect(selected(HARNESS_UNIT_FILE, include, exclude)).toBe(true);
		expect(selected("test/live/e2e.live.test.ts", include, exclude)).toBe(false);
	});

	it("excludes the shared live tests (test/obsidian/**, npm run live:test)", () => {
		expect(exclude).toContain("test/obsidian/**");
		expect(selected(SHARED_LIVE_FILE, include, exclude)).toBe(false);
	});
});

describe("vitest.obsidian.config.ts (npm run live:test, #263)", () => {
	const test = sharedLiveConfig.test ?? {};

	it("selects only the shared live tests, not the spec-008 harness", () => {
		expect(selected(SHARED_LIVE_FILE, test.include, test.exclude)).toBe(true);
		expect(selected(LIVE_FILE, test.include, test.exclude)).toBe(false);
		expect(selected(HARNESS_UNIT_FILE, test.include, test.exclude)).toBe(false);
	});

	it("runs its files one after another in one Obsidian", () => {
		expect(test).toMatchObject({ fileParallelism: false, maxWorkers: 1 });
	});
});

describe("vitest.obsidian-live.config.ts (npm run test:obsidian)", () => {
	const test = obsidianConfig.test ?? {};

	it("selects only the live Obsidian suite", () => {
		expect(selected(LIVE_FILE, test.include, test.exclude)).toBe(true);
		expect(selected(HARNESS_UNIT_FILE, test.include, test.exclude)).toBe(false);
		expect(selected("test/live/e2e.live.test.ts", test.include, test.exclude)).toBe(false);
	});

	it("runs one Obsidian at a time, without retries, with the live timeouts", () => {
		expect(test).toMatchObject({
			environment: "node",
			pool: "forks",
			maxWorkers: 1,
			fileParallelism: false,
			retry: 0,
			testTimeout: 90_000,
			hookTimeout: 270_000,
			passWithNoTests: true,
		});
		expect(test.globalSetup).toEqual(["./test/obsidian-live/globalSetup.ts"]);
		expect(test.reporters).toContain("./test/obsidian-live/bannerReporter.ts");
	});

	/** Room for the work between the waits (spawn, CDP connect, evaluates, window sizing). */
	const MARGIN_MS = 20_000;

	it("lets a slow launch or restart in a hook reach the harness's own diagnose/evidence message before vitest's hook timeout", () => {
		// findWindow, layout, plugins-on after the reload, layout again (API fallback), plugin ready.
		expect(LAUNCH_WAITS_MS).toBe(TIMEOUTS.window + 3 * TIMEOUTS.layout + TIMEOUTS.plugin);
		expect(test.hookTimeout).toBeGreaterThanOrEqual(LAUNCH_WAITS_MS + MARGIN_MS);
		// A suite may also restart in beforeAll/beforeEach.
		expect(test.hookTimeout).toBeGreaterThanOrEqual(RESTART_WAITS_MS + MARGIN_MS);
	});

	it("gives a check that restarts Obsidian a per-test timeout above the restart's waits (testTimeout alone is too short)", () => {
		expect(RESTART_WAITS_MS).toBe(TIMEOUTS.quit + TIMEOUTS.kill + LAUNCH_WAITS_MS);
		expect(test.testTimeout).toBeLessThan(RESTART_WAITS_MS);
		expect(RESTART_TEST_TIMEOUT_MS).toBeGreaterThanOrEqual(RESTART_WAITS_MS + MARGIN_MS);
	});
});
