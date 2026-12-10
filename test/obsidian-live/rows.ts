/**
 * Row traceability of the live suite (spec 008 T1.4, SDD ADR-6, PRD F3).
 *
 * Why this file exists: every live check names the spec 007 QA checklist rows it
 * proves in its title (`[007 1.5, 7.9] …`), and the checklist itself is the row
 * registry. This pure module parses both and folds check results into one result
 * per row, so the run reporter (runLog.ts) and the static coverage gate (npm test)
 * share one definition of "row", "manual" and "missing". No Obsidian, no vitest.
 */
import { readFileSync } from "node:fs";

/** Repo-relative path of the spec 007 manual QA checklist (the row registry). */
export const CHECKLIST_007 = "docs/XDD/specs/007-declarative-settings/plan/manual-qa-checklist.md";

/**
 * Rows that stay manual (owner decision 2026-12-09, PRD "Won't Have"): 6.3–6.5 need a
 * real Tomo container, 10.2 is Obsidian's own installer behaviour.
 */
export const MANUAL_ROWS: readonly string[] = ["6.3", "6.4", "6.5", "10.2"];

export interface RowRegistry {
	/** Every row id, in checklist order. */
	all: string[];
	/** Rows no live check may claim. */
	manual: string[];
	/** `all` minus `manual`: each must be covered by a live check. */
	automatable: string[];
}

export type RowResult = "pass" | "fail" | "skip" | "missing";

export interface CheckResult {
	rows: string[];
	state: "pass" | "fail" | "skip";
	reason?: string;
}

export interface RowOutcome {
	result: RowResult;
	reasons: string[];
}

const TITLE_PREFIX = /^\[007\s+(\d+\.\d+(?:\s*,\s*\d+\.\d+)*)\]/;
const CHECKLIST_ROW = /^\|\s*(\d+\.\d+)\s*\|/;

/** `"[007 1.5, 7.9] …"` → `["1.5", "7.9"]`; a title without the prefix proves no row. */
export function rowsOf(title: string): string[] {
	const m = TITLE_PREFIX.exec(title);
	if (m === null || m[1] === undefined) return [];
	return m[1].split(",").map((id) => id.trim());
}

/** Numeric order of `section.row` ids: 9.3 < 9.10 < 10.1. */
export function compareRowIds(a: string, b: string): number {
	const [aSection = 0, aRow = 0] = a.split(".").map(Number);
	const [bSection = 0, bRow = 0] = b.split(".").map(Number);
	return aSection - bSection || aRow - bRow;
}

/** The registry from the checklist's Markdown: one id per table row whose first cell is `x.y`. */
export function parseRegistry(markdown: string): RowRegistry {
	const all: string[] = [];
	for (const line of markdown.split("\n")) {
		const id = CHECKLIST_ROW.exec(line)?.[1];
		if (id === undefined) continue;
		if (all.indexOf(id) !== -1) throw new Error(`QA checklist has a duplicate row ${id}`);
		all.push(id);
	}
	const absent = MANUAL_ROWS.filter((id) => all.indexOf(id) === -1);
	if (absent.length > 0) throw new Error(`QA checklist lacks the manual row(s) ${absent.join(", ")}`);
	return {
		all,
		manual: all.filter((id) => MANUAL_ROWS.indexOf(id) !== -1),
		automatable: all.filter((id) => MANUAL_ROWS.indexOf(id) === -1),
	};
}

export function loadRegistry(checklistPath: string): RowRegistry {
	return parseRegistry(readFileSync(checklistPath, "utf8"));
}

const MAX_SLUG = 50;

/**
 * Folder name of a failed check's evidence (`failures/<row>-<slug>/`, SDD F4 AC1):
 * the first row id plus a slug of the rest of the title.
 */
export function failureDirName(title: string): string {
	const first = rowsOf(title)[0];
	const rest = title.replace(TITLE_PREFIX, "");
	const slug = rest
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, MAX_SLUG)
		.replace(/^-+|-+$/g, "");
	const parts = [first, slug].filter((p): p is string => p !== undefined && p !== "");
	return parts.length > 0 ? parts.join("-") : "check";
}

/**
 * One result per row: `fail` if any check of the row fails, `skip` only if all of
 * them skip, otherwise `pass`; automatable rows without a check are `missing`.
 * Manual rows are not in the map unless a check claims one (the coverage gate
 * rejects that). Order: checklist order, then ids the checklist lacks.
 */
export function aggregate(results: CheckResult[], reg: RowRegistry): Map<string, RowOutcome> {
	const byRow = new Map<string, CheckResult[]>();
	for (const check of results) {
		for (const row of check.rows) byRow.set(row, [...(byRow.get(row) ?? []), check]);
	}
	const unknown = [...byRow.keys()].filter((id) => reg.all.indexOf(id) === -1).sort(compareRowIds);
	const order = [...reg.all.filter((id) => reg.automatable.indexOf(id) !== -1 || byRow.has(id)), ...unknown];
	const out = new Map<string, RowOutcome>();
	for (const row of order) out.set(row, outcomeOf(byRow.get(row) ?? []));
	return out;
}

function outcomeOf(checks: CheckResult[]): RowOutcome {
	if (checks.length === 0) return { result: "missing", reasons: [] };
	const failed = checks.filter((c) => c.state === "fail");
	if (failed.length > 0) return { result: "fail", reasons: reasonsOf(failed) };
	if (checks.every((c) => c.state === "skip")) return { result: "skip", reasons: reasonsOf(checks) };
	return { result: "pass", reasons: [] };
}

function reasonsOf(checks: CheckResult[]): string[] {
	const reasons: string[] = [];
	for (const { reason } of checks) {
		if (reason !== undefined && reason !== "" && reasons.indexOf(reason) === -1) reasons.push(reason);
	}
	return reasons;
}
