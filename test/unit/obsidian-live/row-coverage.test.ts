// @vitest-environment node
/**
 * Row-coverage gate (spec 008 T3.7, SDD ADR-6, PRD F3 AC1 / F8 AC2): every
 * automatable spec 007 checklist row is claimed by a live check title, no manual
 * row is claimed, no title names an unknown row, and the checklist's
 * "Automated by" column agrees with the titles. Static: reads the live suite's
 * source and the checklist, never starts Obsidian.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
	automatedByProblems,
	coverageGaps,
	liveChecks,
	liveTitles,
	parseAutomatedBy,
	titlesOf,
	type LiveCheck,
} from "../../obsidian-live/coverage";
import { CHECKLIST_007, loadRegistry, parseRegistry, rowsOf, type RowRegistry } from "../../obsidian-live/rows";

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const LIVE_DIR = path.join(REPO_ROOT, "test", "obsidian-live");
const CHECKLIST = path.join(REPO_ROOT, CHECKLIST_007);

describe("titlesOf (static title scan)", () => {
	it("reads single-, double-quoted and plain template titles, also when the title is on the next line", () => {
		const src = [
			`it("[007 1.1] double", async () => {});`,
			`it('[007 1.2] single "quoted"', () => {});`,
			"test(`[007 1.3] template`, () => {});",
			`it(`,
			`\t"[007 1.4] next line",`,
			`\tasync () => {},`,
			`);`,
		].join("\n");
		expect(titlesOf(src)).toEqual(["[007 1.1] double", '[007 1.2] single "quoted"', "[007 1.3] template", "[007 1.4] next line"]);
	});

	it("unescapes the title like the runtime string", () => {
		expect(titlesOf(String.raw`it("[007 5.2] C:\\x and \"q\"", () => {});`)).toEqual(['[007 5.2] C:\\x and "q"']);
	});

	it("reads modifier chains (it.skip, it.skipIf(c), test.only)", () => {
		const src = `it.skip("[007 1.1] a", f);\nit.skipIf(!ok)("[007 1.2] b", f);\ntest.only("[007 1.3] c", f);`;
		expect(titlesOf(src)).toEqual(["[007 1.1] a", "[007 1.2] b", "[007 1.3] c"]);
	});

	it("ignores describe titles, method calls named test and identifiers ending in it", () => {
		const src = [
			"describe.skipIf(!ok)(`007 group${note}`, () => {});",
			`if (/\\bsave\\b/i.test("x save")) {}`,
			`TOKEN_FORMAT.test(token); submit("[007 9.9] not a check");`,
		].join("\n");
		expect(titlesOf(src)).toEqual([]);
	});

	it("rejects titles it cannot read statically: table-driven, computed and interpolated", () => {
		expect(() => titlesOf(`it.each(rows)("[007 %s] row", f);`)).toThrow(/each/);
		expect(() => titlesOf(`it(titleFor("8.1"), f);`)).toThrow(/literal/);
		expect(() => titlesOf("it(`[007 ${id}] row`, f);")).toThrow(/interpolat/);
	});
});

describe("liveTitles / liveChecks (directory scan)", () => {
	const dir = mkdtempSync(path.join(tmpdir(), "row-coverage-"));
	writeFileSync(path.join(dir, "b.test.ts"), `it("[007 2.1] b", f);`);
	writeFileSync(path.join(dir, "a.test.ts"), `it("[007 1.1] a", f);\nit("self-test", f);`);
	writeFileSync(path.join(dir, "helper.ts"), `it("[007 9.9] not a suite file", f);`);
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	it("scans only *.test.ts files, in file order, keeping the file name", () => {
		expect(liveChecks(dir)).toEqual([
			{ file: "a.test.ts", title: "[007 1.1] a" },
			{ file: "a.test.ts", title: "self-test" },
			{ file: "b.test.ts", title: "[007 2.1] b" },
		]);
		expect(liveTitles(dir)).toEqual(["[007 1.1] a", "self-test", "[007 2.1] b"]);
	});
});

const REG: RowRegistry = parseRegistry(
	["| # | Step |", "|---|---|", ...["1.1", "1.2", "6.3", "6.4", "6.5", "10.2"].map((id) => `| ${id} | s |`)].join("\n"),
);

describe("coverageGaps", () => {
	const checks = (titles: string[]): string[] => titles.flatMap(rowsOf);

	it("is clean when every automatable row is claimed and nothing else", () => {
		expect(coverageGaps(REG, checks(["[007 1.1] a", "[007 1.2] b", "self-test"]))).toEqual({ uncovered: [], manualClaimed: [], unknown: [] });
	});

	it("fails when a row loses its check (negative case)", () => {
		expect(coverageGaps(REG, checks(["[007 1.1] a"])).uncovered).toEqual(["1.2"]);
	});

	it("fails on a claimed manual row and on an unknown row id", () => {
		const gaps = coverageGaps(REG, checks(["[007 1.1, 1.2] a", "[007 6.4] b", "[007 1.9] c"]));
		expect(gaps.manualClaimed).toEqual(["6.4"]);
		expect(gaps.unknown).toEqual(["1.9"]);
	});
});

describe("parseAutomatedBy (the checklist column)", () => {
	const md = [
		"| # | Step | Automated by | Result |",
		"|---|------|--------------|--------|",
		"| 1.1 | s | `a.test.ts` › `[007 1.1] a` | |",
		"| 1.2 | s | `a.test.ts` › `[007 1.2] b`<br>`b.test.ts` › `[007 1.2] c` | PASS |",
		"| 6.3 | s | manual | |",
	].join("\n");

	it("reads the checks of each row and the manual marker", () => {
		const col = parseAutomatedBy(md);
		expect(col.get("1.1")).toEqual({ manual: false, checks: [{ file: "a.test.ts", title: "[007 1.1] a" }] });
		expect(col.get("1.2")).toEqual({
			manual: false,
			checks: [
				{ file: "a.test.ts", title: "[007 1.2] b" },
				{ file: "b.test.ts", title: "[007 1.2] c" },
			],
		});
		expect(col.get("6.3")).toEqual({ manual: true, checks: [] });
	});

	it("rejects a table without the column and an unreadable cell", () => {
		expect(() => parseAutomatedBy("| # | Step | Result |\n|---|---|---|\n| 1.1 | s | |")).toThrow(/Automated by/);
		expect(() => parseAutomatedBy("| # | Automated by |\n|---|---|\n| 1.1 | a.test.ts |")).toThrow(/1\.1/);
		expect(() => parseAutomatedBy("| # | Automated by |\n|---|---|\n| 1.1 | |")).toThrow(/1\.1/);
	});
});

describe("automatedByProblems (column agrees with the titles)", () => {
	const a: LiveCheck = { file: "a.test.ts", title: "[007 1.1] a" };
	const b: LiveCheck = { file: "a.test.ts", title: "[007 1.2] b" };
	const col = (cells: Record<string, string>): string =>
		["| # | Automated by |", "|---|---|", ...Object.entries(cells).map(([id, cell]) => `| ${id} | ${cell} |`)].join("\n");
	const withoutRow = (cells: Record<string, string>, id: string): Record<string, string> => {
		const out: Record<string, string> = {};
		for (const row of Object.keys(cells)) if (row !== id) out[row] = cells[row] ?? "";
		return out;
	};
	const good = { "1.1": "`a.test.ts` › `[007 1.1] a`", "1.2": "`a.test.ts` › `[007 1.2] b`", "6.3": "manual", "6.4": "manual", "6.5": "manual", "10.2": "manual" };

	it("is clean when each row lists exactly the checks claiming it", () => {
		expect(automatedByProblems(REG, parseAutomatedBy(col(good)), [a, b])).toEqual([]);
	});

	it("reports a check the column lacks, a listed check that does not exist, a wrong manual marker and a missing row", () => {
		const problems = automatedByProblems(
			REG,
			parseAutomatedBy(col(withoutRow({ ...good, "1.1": "`a.test.ts` › `[007 1.1] renamed`", "1.2": "manual", "6.3": "`a.test.ts` › `[007 1.2] b`" }, "6.4"))),
			[a, b],
		);
		expect(problems.join("\n")).toMatch(/1\.1.*\[007 1\.1\] a/);
		expect(problems.join("\n")).toMatch(/1\.1.*renamed/);
		expect(problems.join("\n")).toMatch(/1\.2.*manual/);
		expect(problems.join("\n")).toMatch(/6\.3.*manual/);
		expect(problems.join("\n")).toMatch(/6\.4/);
	});
});

describe("the gate on the real checklist and live suite", () => {
	const reg = loadRegistry(CHECKLIST);
	const checks = liveChecks(LIVE_DIR);
	const covered = new Set(checks.map((c) => c.title).flatMap(rowsOf));

	it("every automatable 007 row has a live check and no manual row is claimed", () => {
		expect(reg.automatable.filter((r) => !covered.has(r))).toEqual([]);
		expect(reg.manual.filter((r) => covered.has(r))).toEqual([]);
		expect([...covered].filter((r) => !reg.all.includes(r))).toEqual([]);
		expect(reg.automatable.filter((r) => covered.has(r))).toHaveLength(89);
	});

	it("the checklist's Automated by column agrees with the live check titles on every row", () => {
		const column = parseAutomatedBy(readFileSync(CHECKLIST, "utf8"));
		expect(automatedByProblems(reg, column, checks)).toEqual([]);
		expect(column.size).toBe(93);
	});

	it("fails when a row's only check is removed (negative case on the real data)", () => {
		const without = checks.filter((c) => rowsOf(c.title).indexOf("8.26") === -1);
		expect(coverageGaps(reg, without.map((c) => c.title).flatMap(rowsOf)).uncovered).toEqual(["8.26"]);
	});
});
