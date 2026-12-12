// @vitest-environment node
/**
 * Live harness configuration (spec 008 T1.1, SDD LiveConfig, ADR-2): which
 * Obsidian runs, when the live suite skips, and where a run's output goes.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	DEFAULT_OBSIDIAN_BIN,
	DEFAULT_WINDOW,
	liveBanner,
	parseWindowSize,
	resolveLiveConfig,
	runStamp,
	type ConfigProbes,
} from "../../obsidian-live/config";

const AT = new Date(2026, 11, 10, 9, 5, 3);
const everything: ConfigProbes = { exists: () => true, now: () => AT };
const nothing: ConfigProbes = { exists: () => false, now: () => AT };

describe("resolveLiveConfig window parsing", () => {
	const bad = { HASHI_OBSIDIAN_WINDOW: "huge" };

	it("does not throw on an invalid window when Obsidian is unavailable; the skip reason stays", () => {
		const cfg = resolveLiveConfig(bad, nothing, "/repo");
		expect(cfg.available).toBe(false);
		expect(cfg.skipReason).toContain("Obsidian not found");
		expect(cfg.window).toEqual(DEFAULT_WINDOW);
	});

	it("still throws on an invalid window when Obsidian is available", () => {
		expect(() => resolveLiveConfig(bad, everything, "/repo")).toThrow(/HASHI_OBSIDIAN_WINDOW/);
	});
});

describe("resolveLiveConfig", () => {
	it("defaults to the macOS app, the plain build and a 1280x900 window", () => {
		const cfg = resolveLiveConfig({}, everything, "/repo");
		expect(DEFAULT_OBSIDIAN_BIN).toBe("/Applications/Obsidian.app/Contents/MacOS/Obsidian");
		expect(cfg).toMatchObject({
			bin: DEFAULT_OBSIDIAN_BIN,
			available: true,
			pluginDir: path.join("/repo", "build"),
			reviewShots: false,
			keep: false,
			window: { width: 1280, height: 900 },
		});
		expect(DEFAULT_WINDOW).toEqual({ width: 1280, height: 900 });
		expect(cfg.skipReason).toBeUndefined();
		expect(cfg.asar).toBeUndefined();
		expect(cfg.expectVersion).toBeUndefined();
	});

	it("takes the binary from OBSIDIAN_BIN and probes that path", () => {
		const seen: string[] = [];
		const cfg = resolveLiveConfig(
			{ OBSIDIAN_BIN: "/opt/Obsidian/obsidian" },
			{ exists: (f) => (seen.push(f), true), now: () => AT },
			"/repo",
		);
		expect(cfg.bin).toBe("/opt/Obsidian/obsidian");
		expect(seen).toEqual(["/opt/Obsidian/obsidian"]);
	});

	it("is unavailable with a skip reason naming the path when the binary is missing", () => {
		const cfg = resolveLiveConfig({}, nothing, "/repo");
		expect(cfg.available).toBe(false);
		expect(cfg.skipReason).toContain(DEFAULT_OBSIDIAN_BIN);
		expect(cfg.skipReason).toContain("OBSIDIAN_BIN");
	});

	it("is unavailable with a skip reason when HASHI_OBSIDIAN_LIVE=0, even if the binary exists", () => {
		const cfg = resolveLiveConfig({ HASHI_OBSIDIAN_LIVE: "0" }, everything, "/repo");
		expect(cfg.available).toBe(false);
		expect(cfg.skipReason).toContain("HASHI_OBSIDIAN_LIVE=0");
	});

	it("treats empty variables as unset", () => {
		const cfg = resolveLiveConfig(
			{ OBSIDIAN_BIN: "", OBSIDIAN_ASAR: "", OBSIDIAN_EXPECT_VERSION: "", HASHI_OBSIDIAN_PLUGIN_DIR: "", HASHI_OBSIDIAN_WINDOW: "" },
			everything,
			"/repo",
		);
		expect(cfg).toMatchObject({ bin: DEFAULT_OBSIDIAN_BIN, pluginDir: path.join("/repo", "build"), window: DEFAULT_WINDOW });
		expect(cfg.asar).toBeUndefined();
		expect(cfg.expectVersion).toBeUndefined();
	});

	it("passes OBSIDIAN_ASAR and OBSIDIAN_EXPECT_VERSION through", () => {
		const cfg = resolveLiveConfig(
			{ OBSIDIAN_ASAR: "/cache/obsidian-1.15.0.asar", OBSIDIAN_EXPECT_VERSION: "1.15.0" },
			everything,
			"/repo",
		);
		expect(cfg).toMatchObject({ asar: "/cache/obsidian-1.15.0.asar", expectVersion: "1.15.0" });
	});

	it("resolves HASHI_OBSIDIAN_PLUGIN_DIR against the repo root", () => {
		expect(resolveLiveConfig({ HASHI_OBSIDIAN_PLUGIN_DIR: "/elsewhere" }, everything, "/repo").pluginDir).toBe("/elsewhere");
		expect(resolveLiveConfig({ HASHI_OBSIDIAN_PLUGIN_DIR: "out" }, everything, "/repo").pluginDir).toBe(path.join("/repo", "out"));
	});

	it("turns review shots and keep on only with the value 1", () => {
		const on = resolveLiveConfig({ HASHI_OBSIDIAN_REVIEW_SHOTS: "1", HASHI_OBSIDIAN_KEEP: "1" }, everything, "/repo");
		expect(on).toMatchObject({ reviewShots: true, keep: true });
		for (const value of ["", "0", "true", undefined]) {
			const off = resolveLiveConfig({ HASHI_OBSIDIAN_REVIEW_SHOTS: value, HASHI_OBSIDIAN_KEEP: value }, everything, "/repo");
			expect(off).toMatchObject({ reviewShots: false, keep: false });
		}
	});

	it("parses HASHI_OBSIDIAN_WINDOW", () => {
		expect(resolveLiveConfig({ HASHI_OBSIDIAN_WINDOW: "1600x1000" }, everything, "/repo").window).toEqual({ width: 1600, height: 1000 });
	});

	it("builds a timestamped output folder under test/obsidian-live/output", () => {
		const cfg = resolveLiveConfig({}, everything, "/repo");
		expect(cfg.outputDir).toBe(path.join("/repo", "test", "obsidian-live", "output", "20261210-090503"));
	});

	it("reuses the run stamp shared by globalSetup so every worker writes to one folder", () => {
		const cfg = resolveLiveConfig({ HASHI_OBSIDIAN_RUN_STAMP: "20260101-000000" }, everything, "/repo");
		expect(cfg.outputDir).toBe(path.join("/repo", "test", "obsidian-live", "output", "20260101-000000"));
	});
});

describe("parseWindowSize", () => {
	it("accepts WIDTHxHEIGHT with x, X or × and spaces", () => {
		expect(parseWindowSize("1280x900")).toEqual({ width: 1280, height: 900 });
		expect(parseWindowSize(" 1920 X 1200 ")).toEqual({ width: 1920, height: 1200 });
		expect(parseWindowSize("800×600")).toEqual({ width: 800, height: 600 });
	});

	it("rejects malformed or out-of-range sizes, naming the variable", () => {
		for (const bad of ["1280", "wide", "1280x", "100x100", "20000x900"]) {
			expect(() => parseWindowSize(bad)).toThrow(/HASHI_OBSIDIAN_WINDOW/);
		}
	});
});

describe("runStamp", () => {
	it("formats local time as YYYYMMDD-HHMMSS", () => {
		expect(runStamp(AT)).toBe("20261210-090503");
	});
});

describe("liveBanner", () => {
	it("prints the skip reason and that nothing ran when unavailable", () => {
		const text = liveBanner(resolveLiveConfig({ HASHI_OBSIDIAN_LIVE: "0" }, everything, "/repo"));
		expect(text).toContain("HASHI_OBSIDIAN_LIVE=0");
		expect(text).toMatch(/skip/i);
	});

	it("prints the binary and the output folder when available", () => {
		const cfg = resolveLiveConfig({}, everything, "/repo");
		const text = liveBanner(cfg);
		expect(text).toContain(cfg.bin);
		expect(text).toContain(cfg.outputDir);
	});
});
