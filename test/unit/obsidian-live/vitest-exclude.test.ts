// @vitest-environment node
/**
 * Suite separation (spec 008 T1.1, PRD F2 AC2, SDD ADR-2/ADR-4): `npm test`
 * never picks up the live Obsidian suite, and the live config runs one file
 * at a time in one forked worker.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import unitConfig from "../../../vitest.config";
import obsidianConfig from "../../../vitest.obsidian.config";

const LIVE_FILE = "test/obsidian-live/selftest.test.ts";
const HARNESS_UNIT_FILE = "test/unit/obsidian-live/config.test.ts";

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
});

describe("vitest.obsidian.config.ts (npm run test:obsidian)", () => {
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
			hookTimeout: 120_000,
			passWithNoTests: true,
		});
		expect(test.globalSetup).toEqual(["./test/obsidian-live/globalSetup.ts"]);
		expect(test.reporters).toContain("./test/obsidian-live/bannerReporter.ts");
	});
});
