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

const CHECK_NAME = /\b(it|test|describe)\b/g;
const IDENTIFIER_CHAR = /[\w$.]/;
const MODIFIER = /^\.(\w+)/;
/** Modifiers whose check (or group of checks) never runs: such a check cannot cover a row. */
const NOT_RUN = ["skip", "todo"];
/** Modifier that makes the runner skip every check of the file not marked with it. */
const ONLY = "only";

/**
 * The literal titles of the `it()` / `test()` calls in a suite's source, in order.
 * Comments and string, template and regex literal bodies are not code: a check
 * named there is ignored. A title the scan cannot read for certain (table-driven
 * `.each`, a computed or concatenated expression, an interpolated template, an
 * escape it cannot reproduce) throws, and so does a hard-skipped or todo check or
 * `describe` group and any `.only` (on a check or a group): the gate must never pass
 * on rows it did not see run. `describe` titles are not read; `.skipIf(…)` stays allowed.
 */
export function titlesOf(source: string): string[] {
	const code = codeOnly(source);
	const titles: string[] = [];
	CHECK_NAME.lastIndex = 0;
	let name: RegExpExecArray | null;
	while ((name = CHECK_NAME.exec(code)) !== null) {
		const before = name.index > 0 ? code.charAt(name.index - 1) : "";
		if (IDENTIFIER_CHAR.test(before)) continue; // `x.test(`, `submit(`: not a check
		const call = parseCall(code, name.index + name[0].length);
		if (call === null) continue; // `it` / `test` not called: not a check
		const where = `${name[1] ?? "it"}${call.modifiers.map((m) => `.${m}`).join("")}() at offset ${name.index}`;
		if (call.modifiers.includes(ONLY)) {
			throw new Error(`${where}: .only excludes the file's other checks at runtime, so their rows would not run (remove it)`);
		}
		if (name[1] === "describe") {
			const skipped = call.modifiers.find((m) => NOT_RUN.includes(m));
			if (skipped !== undefined) {
				throw new Error(`${where}: a .${skipped} group never runs its checks, so they cannot cover a row (use .skipIf(condition) or remove it)`);
			}
			continue; // a group title claims no row
		}
		if (call.modifiers.includes("each")) throw new Error(`${where}: table-driven (.each) titles cannot be scanned statically`);
		const notRun = call.modifiers.find((m) => NOT_RUN.includes(m));
		if (notRun !== undefined) {
			throw new Error(`${where}: a .${notRun} check never runs and cannot cover a row (use .skipIf(condition) or remove it)`);
		}
		if (call.nested) throw new Error(`${where}: modifier arguments with unbalanced parentheses cannot be scanned`);
		let at = call.argsAt;
		while (/\s/.test(code.charAt(at))) at++;
		const literal = readStringLiteral(source, at, where);
		if (literal === null) throw new Error(`${where}: the title is not a string literal`);
		let after = literal.end;
		while (/\s/.test(code.charAt(after))) after++;
		const next = code.charAt(after);
		if (next !== "," && next !== ")") throw new Error(`${where}: the title is not a plain literal (followed by ${JSON.stringify(next)})`);
		titles.push(literal.text);
	}
	return titles;
}

interface ParsedCall {
	modifiers: string[];
	/** Offset just after the `(` that opens the check's arguments. */
	argsAt: number;
	/** A modifier's argument list never closes. */
	nested: boolean;
}

/**
 * The modifier chain and argument start of a call whose name ends at `at`
 * (`it.skipIf(!(a && b))(` …), read on comment- and literal-free code so the
 * parentheses balance. Null when the name is not called.
 */
function parseCall(code: string, at: number): ParsedCall | null {
	const modifiers: string[] = [];
	let i = at;
	let argsTaken = true; // the bare name takes no modifier arguments
	for (;;) {
		const ch = code.charAt(i);
		if (ch === ".") {
			const m = MODIFIER.exec(code.slice(i));
			if (m === null || m[1] === undefined) return null;
			modifiers.push(m[1]);
			i += m[0].length;
			argsTaken = false;
			continue;
		}
		if (ch !== "(") return null;
		if (!argsTaken) {
			const close = closingParen(code, i);
			if (close === -1) return { modifiers, argsAt: i + 1, nested: true };
			if (code.charAt(close + 1) === "(") {
				i = close + 1;
				argsTaken = true;
				continue;
			}
		}
		return { modifiers, argsAt: i + 1, nested: false };
	}
}

function closingParen(code: string, open: number): number {
	let depth = 0;
	for (let i = open; i < code.length; i++) {
		const ch = code.charAt(i);
		if (ch === "(") depth++;
		else if (ch === ")" && --depth === 0) return i;
	}
	return -1;
}

/** Characters after which a `/` starts a regex literal rather than a division. */
const REGEX_PRECEDER = /[(,=:[!&|?{};+\-*%<>~^]/;
const REGEX_KEYWORD = /\b(?:return|typeof|case|do|else|in|of|void|yield|await)$/;

/**
 * `source` with comments and the bodies of string, template and regex literals
 * replaced by spaces (newlines kept, so offsets match). Quote characters and the
 * code inside template `${…}` stay. A lexer-lite: enough for test sources.
 * Known limitation: whether `/` starts a regex or a division is guessed from the
 * previous token, so an odd division can blank real code — that fails closed (a
 * check hidden this way shows as an uncovered row), never as a false cover.
 */
function codeOnly(source: string): string {
	const out = source.split("");
	const blank = (i: number): void => {
		if (out[i] !== "\n") out[i] = " ";
	};
	const interpolations: number[] = []; // open-brace depth per enclosing `${`
	let inTemplate = false;
	let lastCode = ""; // last non-space code character, for the regex heuristic
	let lastWordEnd = 0;
	let i = 0;
	while (i < source.length) {
		const ch = source.charAt(i);
		const next = source.charAt(i + 1);
		if (inTemplate) {
			if (ch === "\\") {
				blank(i);
				blank(i + 1);
				i += 2;
			} else if (ch === "`") {
				inTemplate = false;
				lastCode = "`";
				i++;
			} else if (ch === "$" && next === "{") {
				blank(i);
				blank(i + 1);
				interpolations.push(0);
				inTemplate = false;
				lastCode = "{";
				i += 2;
			} else {
				blank(i);
				i++;
			}
			continue;
		}
		if (ch === "/" && next === "/") {
			while (i < source.length && source.charAt(i) !== "\n") blank(i++);
			continue;
		}
		if (ch === "/" && next === "*") {
			const close = source.indexOf("*/", i + 2);
			const stop = close === -1 ? source.length : close + 2;
			while (i < stop) blank(i++);
			continue;
		}
		if (ch === '"' || ch === "'") {
			i++;
			while (i < source.length && source.charAt(i) !== ch && source.charAt(i) !== "\n") {
				if (source.charAt(i) === "\\") blank(i++);
				blank(i++);
			}
			lastCode = ch;
			i++;
			continue;
		}
		if (ch === "`") {
			inTemplate = true;
			i++;
			continue;
		}
		if (ch === "/" && (lastCode === "" || REGEX_PRECEDER.test(lastCode) || REGEX_KEYWORD.test(source.slice(0, lastWordEnd)))) {
			i++;
			let inClass = false;
			while (i < source.length && source.charAt(i) !== "\n") {
				const c = source.charAt(i);
				if (c === "\\") {
					blank(i++);
				} else if (c === "[") {
					inClass = true;
				} else if (c === "]") {
					inClass = false;
				} else if (c === "/" && !inClass) {
					break;
				}
				blank(i++);
			}
			lastCode = "/";
			i++;
			continue;
		}
		if (interpolations.length > 0) {
			const top = interpolations.length - 1;
			if (ch === "{") interpolations[top] = (interpolations[top] ?? 0) + 1;
			else if (ch === "}") {
				if ((interpolations[top] ?? 0) === 0) {
					interpolations.pop();
					blank(i);
					inTemplate = true;
					i++;
					continue;
				}
				interpolations[top] = (interpolations[top] ?? 0) - 1;
			}
		}
		if (!/\s/.test(ch)) {
			lastCode = ch;
			lastWordEnd = i + 1;
		}
		i++;
	}
	return out.join("");
}

/** Escapes whose runtime value is the escaped character itself, or listed here. */
const SIMPLE_ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r" };

/**
 * The string literal starting at `at` (', " or ` without `${`), unescaped, and the
 * offset after its closing quote; null when there is none.
 */
function readStringLiteral(source: string, at: number, where: string): { text: string; end: number } | null {
	const quote = source.charAt(at);
	if (quote !== '"' && quote !== "'" && quote !== "`") return null;
	let out = "";
	for (let i = at + 1; i < source.length; i++) {
		const ch = source.charAt(i);
		if (ch === "\\") {
			const escaped = source.charAt(i + 1);
			if (escaped === "u" || escaped === "x" || escaped === "\n" || escaped === "\r" || /[0-9]/.test(escaped)) {
				throw new Error(`${where}: the title uses an escape (\\${escaped === "\n" || escaped === "\r" ? "<newline>" : escaped}) the scan cannot reproduce; write the character plainly`);
			}
			out += SIMPLE_ESCAPES[escaped] ?? escaped;
			i++;
			continue;
		}
		if (ch === quote) return { text: out, end: i + 1 };
		if (quote === "`" && ch === "$" && source.charAt(i + 1) === "{") {
			throw new Error(`${where}: template title at offset ${at} is interpolated and cannot be scanned statically`);
		}
		out += ch;
	}
	return null;
}

/**
 * Every check of the `*.test.ts` files in `dir`, files in name order. A suite file
 * without a single check throws, so a file the scan silently misreads cannot hide.
 */
export function liveChecks(dir: string): LiveCheck[] {
	return readdirSync(dir)
		.filter((name) => name.endsWith(".test.ts"))
		.sort()
		.flatMap((file) => {
			const titles = titlesOf(readFileSync(path.join(dir, file), "utf8"));
			if (titles.length === 0) throw new Error(`${file}: the scan found no checks in this suite file`);
			return titles.map((title) => ({ file, title }));
		});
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
		if (out.has(id)) throw new Error(`QA checklist row ${id} appears more than once`);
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
