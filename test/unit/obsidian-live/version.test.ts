// @vitest-environment node
/**
 * Obsidian version gate of the live harness (spec 008 T1.1, PRD F2 AC3,
 * F9 AC2): results below minAppVersion or from an unexpected version must
 * fail the launch with a message that names both versions.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	asarVersionOf,
	compareVersions,
	expectedVersion,
	loadMinAppVersion,
	readMinAppVersion,
	versionProblem,
} from "../../obsidian-live/version";

const repoRoot = path.resolve(__dirname, "../../..");

describe("compareVersions", () => {
	it("compares dotted versions numerically", () => {
		expect(compareVersions("1.14.4", "1.14.4")).toBe(0);
		expect(compareVersions("1.15.0", "1.14.4")).toBeGreaterThan(0);
		expect(compareVersions("1.9.0", "1.14.4")).toBeLessThan(0);
		expect(compareVersions("1.14.10", "1.14.4")).toBeGreaterThan(0);
	});

	it("counts missing parts as 0", () => {
		expect(compareVersions("1.15", "1.15.0")).toBe(0);
		expect(compareVersions("2", "1.99.99")).toBeGreaterThan(0);
	});
});

describe("minAppVersion", () => {
	it("is read from manifest.json", () => {
		const manifest = JSON.parse(readFileSync(path.join(repoRoot, "manifest.json"), "utf-8")) as { minAppVersion: string };
		expect(loadMinAppVersion(repoRoot)).toBe(manifest.minAppVersion);
	});

	it("rejects a manifest without minAppVersion", () => {
		expect(() => readMinAppVersion(JSON.stringify({ id: "x" }))).toThrow(/minAppVersion/);
	});
});

describe("asarVersionOf", () => {
	it("reads the version from an obsidian-<x.y.z>.asar file name", () => {
		expect(asarVersionOf("/cache/obsidian-1.15.2.asar")).toBe("1.15.2");
	});

	it("rejects other file names, naming OBSIDIAN_ASAR", () => {
		expect(() => asarVersionOf("/cache/app.asar")).toThrow(/OBSIDIAN_ASAR/);
	});
});

describe("expectedVersion", () => {
	it("prefers OBSIDIAN_EXPECT_VERSION", () => {
		expect(expectedVersion({ expectVersion: "1.15.0", asar: "/c/obsidian-1.16.0.asar" })).toEqual({
			version: "1.15.0",
			source: "OBSIDIAN_EXPECT_VERSION",
		});
	});

	it("derives the version from the OBSIDIAN_ASAR file name when OBSIDIAN_EXPECT_VERSION is unset", () => {
		expect(expectedVersion({ asar: "/c/obsidian-1.16.0.asar" })).toEqual({
			version: "1.16.0",
			source: "OBSIDIAN_ASAR obsidian-1.16.0.asar",
		});
	});

	it("is null when neither is set", () => {
		expect(expectedVersion({})).toBeNull();
	});
});

describe("versionProblem", () => {
	const min = "1.14.4";

	it("accepts a version at or above minAppVersion", () => {
		expect(versionProblem({ appVersion: "1.14.4", minAppVersion: min })).toBeNull();
		expect(versionProblem({ appVersion: "1.15.0", minAppVersion: min })).toBeNull();
	});

	it("rejects a version below minAppVersion, naming both versions", () => {
		const problem = versionProblem({ appVersion: "1.13.0", minAppVersion: min });
		expect(problem).toContain("1.13.0");
		expect(problem).toContain(min);
		expect(problem).toContain("minAppVersion");
	});

	it("rejects a mismatch with OBSIDIAN_EXPECT_VERSION, naming both versions", () => {
		const problem = versionProblem({ appVersion: "1.15.0", minAppVersion: min, expectVersion: "1.15.2" });
		expect(problem).toContain("1.15.0");
		expect(problem).toContain("1.15.2");
		expect(problem).toContain("OBSIDIAN_EXPECT_VERSION");
	});

	it("detects an ignored asar: expected version from the file name when OBSIDIAN_EXPECT_VERSION is unset", () => {
		const problem = versionProblem({ appVersion: "1.14.4", minAppVersion: min, asar: "/c/obsidian-1.15.2.asar" });
		expect(problem).toContain("1.14.4");
		expect(problem).toContain("1.15.2");
		expect(problem).toContain("OBSIDIAN_ASAR");
	});

	it("accepts a running version matching the asar", () => {
		expect(versionProblem({ appVersion: "1.15.2", minAppVersion: min, asar: "/c/obsidian-1.15.2.asar" })).toBeNull();
	});

	it("rejects an unreadable app version", () => {
		expect(versionProblem({ appVersion: "unknown", minAppVersion: min })).toMatch(/could not read/i);
	});
});
