// @vitest-environment node
/**
 * Row traceability (spec 008 T1.4, SDD ADR-6): live check titles carry spec 007
 * checklist row ids, the checklist is the registry, and `aggregate` folds check
 * results into one result per row.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	aggregate,
	CHECKLIST_007,
	compareRowIds,
	failureDirName,
	loadRegistry,
	MANUAL_ROWS,
	parseRegistry,
	rowsOf,
	type RowRegistry,
} from "../../obsidian-live/rows";

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");

describe("rowsOf", () => {
	it("reads the row ids from a title prefix", () => {
		expect(rowsOf("[007 1.5, 7.9] open/switch/close 10 times")).toEqual(["1.5", "7.9"]);
		expect(rowsOf("[007 7.4] status shows 1 client")).toEqual(["7.4"]);
		expect(rowsOf("[007 8.1,8.26] search")).toEqual(["8.1", "8.26"]);
	});

	it("returns no rows without the prefix", () => {
		expect(rowsOf("self-test: discovery probe")).toEqual([]);
		expect(rowsOf("see [007 1.5] later")).toEqual([]);
		expect(rowsOf("[008 1.5] other spec")).toEqual([]);
		expect(rowsOf("[007 x.y] malformed")).toEqual([]);
	});
});

describe("compareRowIds", () => {
	it("orders by section, then row number (numeric, not lexical)", () => {
		expect(["9.20", "10.1", "9.3", "1.5", "9.10"].sort(compareRowIds)).toEqual(["1.5", "9.3", "9.10", "9.20", "10.1"]);
	});
});

describe("parseRegistry", () => {
	const table = (ids: string[]): string =>
		["| # | Step | Expected | Ref | Result |", "|---|------|----------|-----|--------|", ...ids.map((id) => `| ${id} | step | expected | F1 | |`)].join("\n");

	it("lists every row id in checklist order and splits manual from automatable", () => {
		const reg = parseRegistry(table(["1.1", "6.3", "6.4", "6.5", "10.2", "10.1"]));
		expect(reg.all).toEqual(["1.1", "6.3", "6.4", "6.5", "10.2", "10.1"]);
		expect(reg.manual).toEqual(["6.3", "6.4", "6.5", "10.2"]);
		expect(reg.automatable).toEqual(["1.1", "10.1"]);
	});

	it("ignores header, separator and prose lines", () => {
		const md = `# Title\n\nText with 1.5 in it.\n\n${table(["1.1", "6.3", "6.4", "6.5", "10.2"])}\n`;
		expect(parseRegistry(md).all).toEqual(["1.1", "6.3", "6.4", "6.5", "10.2"]);
	});

	it("rejects a duplicate row id", () => {
		expect(() => parseRegistry(table(["1.1", "1.1", "6.3", "6.4", "6.5", "10.2"]))).toThrow(/duplicate row 1\.1/i);
	});

	it("rejects a checklist that lacks a manual row", () => {
		expect(() => parseRegistry(table(["1.1", "6.3", "6.4", "6.5"]))).toThrow(/10\.2/);
	});
});

describe("loadRegistry on the real spec 007 checklist", () => {
	const reg = loadRegistry(path.join(REPO_ROOT, CHECKLIST_007));

	it("has 93 rows, 4 manual and 89 automatable", () => {
		expect(reg.all).toHaveLength(93);
		expect(new Set(reg.all).size).toBe(93);
		expect(reg.manual).toEqual(["6.3", "6.4", "6.5", "10.2"]);
		expect(reg.automatable).toHaveLength(89);
		expect(reg.automatable).not.toContain("6.3");
		expect(reg.all[0]).toBe("1.1");
		expect(reg.all[92]).toBe("10.2");
	});

	it("keeps the manual list equal to the owner decision", () => {
		expect([...MANUAL_ROWS]).toEqual(["6.3", "6.4", "6.5", "10.2"]);
	});
});

describe("failureDirName", () => {
	it("is the first row plus a slug of the rest of the title", () => {
		expect(failureDirName("[007 1.5, 7.9] Open/switch/close ×10")).toBe("1.5-open-switch-close-10");
	});

	it("is only the slug for a title without rows", () => {
		expect(failureDirName("self-test: Discovery probe")).toBe("self-test-discovery-probe");
	});

	it("caps the slug and never returns an empty name", () => {
		expect(failureDirName(`[007 9.7] ${"drag ".repeat(30)}`).length).toBeLessThanOrEqual(60);
		expect(failureDirName("[007 9.7] ???")).toBe("9.7");
		expect(failureDirName("???")).toBe("check");
	});
});

describe("aggregate (SDD per-row summary trace)", () => {
	const reg: RowRegistry = {
		all: ["1.5", "6.3", "6.4", "6.5", "7.2", "7.4", "7.9", "9.7", "10.2"],
		manual: ["6.3", "6.4", "6.5", "10.2"],
		automatable: ["1.5", "7.2", "7.4", "7.9", "9.7"],
	};

	it("reproduces the traced example", () => {
		const out = aggregate(
			[
				{ rows: ["7.4"], state: "pass" },
				{ rows: ["7.2"], state: "skip", reason: "port 23027 in use" },
				{ rows: ["1.5", "7.9"], state: "fail", reason: "Timed out" },
			],
			reg,
		);
		expect([...out.keys()]).toEqual(["1.5", "7.2", "7.4", "7.9", "9.7"]);
		expect(out.get("7.4")).toEqual({ result: "pass", reasons: [] });
		expect(out.get("7.2")).toEqual({ result: "skip", reasons: ["port 23027 in use"] });
		expect(out.get("1.5")).toEqual({ result: "fail", reasons: ["Timed out"] });
		expect(out.get("7.9")).toEqual({ result: "fail", reasons: ["Timed out"] });
		expect(out.get("9.7")).toEqual({ result: "missing", reasons: [] });
		for (const manual of reg.manual) expect(out.has(manual)).toBe(false);
	});

	it("fails a row when any of its checks fails", () => {
		const out = aggregate(
			[
				{ rows: ["1.5"], state: "pass" },
				{ rows: ["1.5"], state: "skip", reason: "busy" },
				{ rows: ["1.5"], state: "fail", reason: "boom" },
			],
			reg,
		);
		expect(out.get("1.5")).toEqual({ result: "fail", reasons: ["boom"] });
	});

	it("skips a row only when all of its checks skip", () => {
		const mixed = aggregate(
			[
				{ rows: ["7.2"], state: "skip", reason: "port 23027 in use" },
				{ rows: ["7.2"], state: "pass" },
			],
			reg,
		);
		expect(mixed.get("7.2")).toEqual({ result: "pass", reasons: [] });
		const allSkip = aggregate(
			[
				{ rows: ["7.2"], state: "skip", reason: "a" },
				{ rows: ["7.2"], state: "skip" },
				{ rows: ["7.2"], state: "skip", reason: "a" },
			],
			reg,
		);
		expect(allSkip.get("7.2")).toEqual({ result: "skip", reasons: ["a"] });
	});

	it("keeps rows a check names that the checklist lacks, after the checklist rows", () => {
		const out = aggregate([{ rows: ["99.1"], state: "pass" }], reg);
		expect([...out.keys()].pop()).toBe("99.1");
		expect(out.get("99.1")).toEqual({ result: "pass", reasons: [] });
	});

	it("reports every automatable row missing for a run without checks", () => {
		const out = aggregate([], reg);
		expect([...out.values()].every((r) => r.result === "missing")).toBe(true);
		expect([...out.keys()]).toEqual(reg.automatable);
	});
});
