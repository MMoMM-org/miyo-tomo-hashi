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
/** The shared live tests (npm run live:test, #263): the 007 checks move here one file at a time. */
const SHARED_LIVE_DIR = path.join(REPO_ROOT, "test", "obsidian");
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

	it("reads modifier chains (it.skipIf(c), it.skipIf with nested parentheses, test.runIf(c), it.concurrent)", () => {
		const src = [
			`it.skipIf(!ok)("[007 1.2] b", f);`,
			`test.runIf(ok)("[007 1.3] c", f);`,
			`it.concurrent("[007 1.4] d", f);`,
			`it.skipIf(!(a && b("x)")))("[007 1.5] e", f);`,
		].join("\n");
		expect(titlesOf(src)).toEqual(["[007 1.2] b", "[007 1.3] c", "[007 1.4] d", "[007 1.5] e"]);
	});

	it("rejects hard-skipped and todo checks: nothing runs, so they cannot cover a row", () => {
		expect(() => titlesOf(`it.skip("[007 1.1] a", f);`)).toThrow(/skip.*cannot cover/);
		expect(() => titlesOf(`test.skip("[007 1.1] a", f);`)).toThrow(/skip.*cannot cover/);
		expect(() => titlesOf(`it.todo("[007 1.1] a");`)).toThrow(/todo.*cannot cover/);
		expect(() => titlesOf(`test.todo("[007 1.1] a");`)).toThrow(/todo.*cannot cover/);
		expect(() => titlesOf(`it.concurrent.skip("[007 1.1] a", f);`)).toThrow(/skip.*cannot cover/);
	});

	it("rejects skipped and todo describe groups: none of their checks runs", () => {
		expect(() => titlesOf(`describe.skip("group", () => { it("[007 1.1] a", f); });`)).toThrow(/describe\.skip.*cannot cover/);
		expect(() => titlesOf(`describe.todo("group");`)).toThrow(/describe\.todo.*cannot cover/);
		expect(() => titlesOf(`describe.concurrent.skip("group", () => {});`)).toThrow(/describe\.concurrent\.skip.*cannot cover/);
	});

	it("rejects .only on checks and groups: it excludes the file's other checks at runtime", () => {
		expect(() => titlesOf(`it.only("[007 1.1] a", f);`)).toThrow(/it\.only.*excludes/);
		expect(() => titlesOf(`test.only("[007 1.1] a", f);`)).toThrow(/test\.only.*excludes/);
		expect(() => titlesOf(`it.concurrent.only("[007 1.1] a", f);`)).toThrow(/only.*excludes/);
		expect(() => titlesOf(`describe.only("group", () => { it("[007 1.1] a", f); });`)).toThrow(/describe\.only.*excludes/);
	});

	it("allows describe.skipIf / describe.runIf groups and reads the checks inside", () => {
		const src = [`describe.skipIf(!ok)("group", () => {`, `\tit("[007 1.1] a", f);`, `});`, `describe.runIf(ok)("g2", () => { it("[007 1.2] b", f); });`].join("\n");
		expect(titlesOf(src)).toEqual(["[007 1.1] a", "[007 1.2] b"]);
	});

	it("ignores commented-out checks (line and block comments)", () => {
		const src = [
			`// it("[007 1.1] gone", f);`,
			`/* test("[007 1.2] x", f) */`,
			`/**`,
			` * it("[007 1.3] doc", f);`,
			` */`,
			`it("[007 1.4] kept", f); // trailing it("[007 1.5] no", f)`,
		].join("\n");
		expect(titlesOf(src)).toEqual(["[007 1.4] kept"]);
	});

	it("does not mistake prose in comments or strings for a check", () => {
		const src = [
			`// every it() must have a title`,
			`/* test(x) too */`,
			`const note = "see it(x)";`,
			`const other = 'and test(y)';`,
			"const tpl = `it(z) ${'it(w)'}`;",
			`const re = /"it(/;`,
			`it("[007 1.1] real", f);`,
		].join("\n");
		expect(titlesOf(src)).toEqual(["[007 1.1] real"]);
	});

	it("rejects a title that continues past its closing quote", () => {
		expect(() => titlesOf(`it("[007 1.1] a" + " b", f);`)).toThrow(/not a plain literal/);
		expect(() => titlesOf("it(`[007 1.1] a`.trim(), f);")).toThrow(/not a plain literal/);
		expect(titlesOf(`it("[007 1.1] a" /* c */ , f);\nit(\n\t"[007 1.2] b"\n);`)).toEqual(["[007 1.1] a", "[007 1.2] b"]);
	});

	it("rejects escapes it cannot reproduce exactly (unicode, hex, line continuation)", () => {
		expect(() => titlesOf(String.raw`it("[007 1.1] caf\u00e9", f);`)).toThrow(/escape/);
		expect(() => titlesOf(String.raw`it("[007 1.1] \x41", f);`)).toThrow(/escape/);
		expect(() => titlesOf(`it("[007 1.1] a\\\nb", f);`)).toThrow(/escape/);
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

	it("throws when a suite file yields no checks, so a silently dropped file cannot hide", () => {
		const empty = mkdtempSync(path.join(tmpdir(), "row-coverage-empty-"));
		try {
			writeFileSync(path.join(empty, "a.test.ts"), `it("[007 1.1] a", f);`);
			writeFileSync(path.join(empty, "z.test.ts"), `// it("[007 2.1] commented out", f);`);
			expect(() => liveChecks(empty)).toThrow(/z\.test\.ts.*no checks/);
		} finally {
			rmSync(empty, { recursive: true, force: true });
		}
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

	it("rejects a row id that appears twice", () => {
		expect(() => parseAutomatedBy("| # | Automated by |\n|---|---|\n| 1.1 | manual |\n| 1.1 | manual |")).toThrow(/1\.1.*more than once/);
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
	const checks = [...liveChecks(LIVE_DIR), ...liveChecks(SHARED_LIVE_DIR)];
	const claimed = checks.map((c) => c.title).flatMap(rowsOf);

	it("every automatable 007 row has a live check and no manual row is claimed", () => {
		expect(coverageGaps(reg, claimed)).toEqual({ uncovered: [], manualClaimed: [], unknown: [] });
		expect(reg.automatable).toHaveLength(89);
		expect(new Set(claimed).size).toBe(reg.automatable.length);
	});

	it("the checklist's Automated by column agrees with the live check titles on every row", () => {
		const column = parseAutomatedBy(readFileSync(CHECKLIST, "utf8"));
		expect(automatedByProblems(reg, column, checks)).toEqual([]);
		expect(reg.all).toHaveLength(93);
		expect(column.size).toBe(reg.all.length);
	});

	it("fails when a row's only check is removed (negative case on the real data)", () => {
		const without = checks.filter((c) => rowsOf(c.title).indexOf("8.26") === -1);
		expect(coverageGaps(reg, without.map((c) => c.title).flatMap(rowsOf)).uncovered).toEqual(["8.26"]);
	});
});
