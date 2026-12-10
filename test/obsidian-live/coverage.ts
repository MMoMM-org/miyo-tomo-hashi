/**
 * Static row-coverage gate of the live suite (spec 008 T3.7, SDD ADR-6, PRD F3 AC1, F8 AC2).
 *
 * Why this file exists: the live checks only run on a host with Obsidian, but whether
 * every automatable spec 007 checklist row HAS a check is decidable from source. This
 * pure module reads the check titles out of `test/obsidian-live/*.test.ts` without
 * running them and parses the checklist's "Automated by" column, so `npm test` (in the
 * container and CI) fails on an uncovered, unknown or manual-claimed row and on a
 * column that no longer matches the titles. Row semantics come from rows.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { rowsOf, type RowRegistry } from "./rows";

/** One live check: the suite file (base name) and its literal title. */
export interface LiveCheck {
	file: string;
	title: string;
}

/** A checklist row's "Automated by" cell: `manual`, or the live checks that prove it. */
export interface AutomatedBy {
	manual: boolean;
	checks: LiveCheck[];
}

export interface CoverageGaps {
	/** Automatable rows no title claims. */
	uncovered: string[];
	/** Manual rows a title claims. */
	manualClaimed: string[];
	/** Claimed row ids the checklist lacks. */
	unknown: string[];
}

/** `it(` / `test(` with optional modifiers (`.skip`, `.skipIf(c)`, `.each(t)`), up to the title. */
const CHECK_CALL = /\b(it|test)((?:\.\w+(?:\([^()]*\))?)*)\(\s*/g;
const IDENTIFIER_CHAR = /[\w$.]/;

/**
 * The literal titles of the `it()` / `test()` calls in a suite's source, in order.
 * A title the scan cannot read for certain (table-driven `.each`, a computed
 * expression, an interpolated template) throws: the gate must never pass on rows it
 * did not see.
 */
export function titlesOf(source: string): string[] {
	const titles: string[] = [];
	CHECK_CALL.lastIndex = 0;
	let call: RegExpExecArray | null;
	while ((call = CHECK_CALL.exec(source)) !== null) {
		const before = call.index > 0 ? source.charAt(call.index - 1) : "";
		if (IDENTIFIER_CHAR.test(before)) continue; // `x.test(`, `submit(`: not a check
		const at = call.index + call[0].length;
		const where = `${call[1] ?? "it"}() at offset ${call.index}`;
		if (/\.each\b/.test(call[2] ?? "")) throw new Error(`${where}: table-driven (.each) titles cannot be scanned statically`);
		const literal = readStringLiteral(source, at);
		if (literal === null) throw new Error(`${where}: the title is not a string literal`);
		titles.push(literal);
	}
	return titles;
}

/** The string literal starting at `at` (', " or ` without `${`), unescaped; null when there is none. */
function readStringLiteral(source: string, at: number): string | null {
	const quote = source.charAt(at);
	if (quote !== '"' && quote !== "'" && quote !== "`") return null;
	let out = "";
	for (let i = at + 1; i < source.length; i++) {
		const ch = source.charAt(i);
		if (ch === "\\") {
			out += unescapeChar(source.charAt(i + 1));
			i++;
			continue;
		}
		if (ch === quote) return out;
		if (quote === "`" && ch === "$" && source.charAt(i + 1) === "{") {
			throw new Error(`template title at offset ${at} is interpolated and cannot be scanned statically`);
		}
		out += ch;
	}
	return null;
}

function unescapeChar(ch: string): string {
	if (ch === "n") return "\n";
	if (ch === "t") return "\t";
	return ch;
}

/** Every check of the `*.test.ts` files in `dir`, files in name order. */
export function liveChecks(dir: string): LiveCheck[] {
	return readdirSync(dir)
		.filter((name) => name.endsWith(".test.ts"))
		.sort()
		.flatMap((file) => titlesOf(readFileSync(path.join(dir, file), "utf8")).map((title) => ({ file, title })));
}

/** The titles of `liveChecks(dir)` (SDD test example). */
export function liveTitles(dir: string): string[] {
	return liveChecks(dir).map((c) => c.title);
}

/** Uncovered, manual-claimed and unknown rows for the claimed row ids (duplicates allowed). */
export function coverageGaps(reg: RowRegistry, claimed: string[]): CoverageGaps {
	const covered = new Set(claimed);
	return {
		uncovered: reg.automatable.filter((id) => !covered.has(id)),
		manualClaimed: reg.manual.filter((id) => covered.has(id)),
		unknown: [...covered].filter((id) => reg.all.indexOf(id) === -1),
	};
}

const COLUMN = "Automated by";
const ROW_ID = /^\d+\.\d+$/;
const ENTRY = /^`([^`]+)` › `([^`]+)`$/;

/**
 * The "Automated by" cell of every checklist row, by row id. Cell format: `manual`,
 * or one or more `` `file.test.ts` › `title` `` entries separated by `<br>`.
 */
export function parseAutomatedBy(markdown: string): Map<string, AutomatedBy> {
	const out = new Map<string, AutomatedBy>();
	let column = -1;
	for (const line of markdown.split("\n")) {
		if (!line.startsWith("|")) {
			column = -1;
			continue;
		}
		const cells = splitRow(line);
		const id = cells[0] ?? "";
		if (!ROW_ID.test(id)) {
			if (id === "#") column = cells.indexOf(COLUMN);
			continue;
		}
		if (column === -1) throw new Error(`QA checklist row ${id}: its table has no "${COLUMN}" column`);
		out.set(id, parseCell(id, cells[column] ?? ""));
	}
	return out;
}

function splitRow(line: string): string[] {
	return line
		.replace(/^\|/, "")
		.replace(/\|\s*$/, "")
		.split("|")
		.map((c) => c.trim());
}

function parseCell(id: string, cell: string): AutomatedBy {
	if (cell === "manual") return { manual: true, checks: [] };
	if (cell === "") throw new Error(`QA checklist row ${id}: empty "${COLUMN}" cell`);
	const checks = cell.split("<br>").map((entry) => {
		const m = ENTRY.exec(entry.trim());
		if (m === null || m[1] === undefined || m[2] === undefined) {
			throw new Error(`QA checklist row ${id}: unreadable "${COLUMN}" entry ${JSON.stringify(entry)}`);
		}
		return { file: m[1], title: m[2] };
	});
	return { manual: false, checks };
}

/**
 * Where the column disagrees with the titles: per registry row, the listed checks
 * must be exactly the checks whose titles claim the row, and manual rows must say
 * `manual`. Empty when they agree.
 */
export function automatedByProblems(reg: RowRegistry, column: Map<string, AutomatedBy>, checks: LiveCheck[]): string[] {
	const problems: string[] = [];
	const key = (c: LiveCheck): string => `\`${c.file}\` › \`${c.title}\``;
	for (const id of reg.all) {
		const cell = column.get(id);
		if (cell === undefined) {
			problems.push(`${id}: no "${COLUMN}" cell`);
			continue;
		}
		const isManual = reg.manual.indexOf(id) !== -1;
		if (cell.manual !== isManual) {
			problems.push(isManual ? `${id}: manual row is not marked manual` : `${id}: automatable row is marked manual`);
		}
		const expected = checks.filter((c) => rowsOf(c.title).indexOf(id) !== -1).map(key);
		const listed = cell.checks.map(key);
		for (const k of expected) if (listed.indexOf(k) === -1) problems.push(`${id}: column lacks ${k}`);
		for (const k of listed) if (expected.indexOf(k) === -1) problems.push(`${id}: column lists ${k}, which claims no such row or does not exist`);
	}
	return problems;
}
