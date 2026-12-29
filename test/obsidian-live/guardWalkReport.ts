/**
 * Result file and real-set reader of the stale-write guard walks (spec 009 T6.2).
 *
 * Why this file exists: the owner runs the walks with one command and pastes the result into
 * plan/phase-6.md T6.2. Each walk therefore leaves one table row in `guard-walks.md` of the run's
 * output folder: pass or fail, counts, and — for walk E on a real Tomo-built set — the refused
 * actions by id, kind and guard field only. Nothing written here may carry a note's text, a value,
 * a note path of a real set or a failure reason (reasons can quote an anchor).
 *
 * `readLiveSet` turns the folder `HASHI_LIVE_SET` names into the file map of a temp vault for walk E.
 * No Obsidian, no vitest: unit-tested in test/unit/obsidian-live/guardWalkReport.test.ts.
 */
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { VaultFiles } from "./fixtures";
import type { RunRecord } from "./guardWalkPage";
import type { WalkOutcome } from "./guardWalkSeed";

/** The result file in the run's output folder (`test/obsidian-live/output/<stamp>/`). */
export const WALKS_FILE = "guard-walks.md";

export interface WalkCounts {
	applied: number;
	refused: number;
	/** Failures that are not refusals. */
	failed: number;
	skipped: number;
}

export interface WalkReport {
	/** "A" … "E". */
	walk: string;
	what: string;
	pass: boolean;
	counts?: WalkCounts;
	notes: string[];
}

export function countOutcomes(outcomes: readonly WalkOutcome[]): WalkCounts {
	const count = (accept: (o: WalkOutcome) => boolean): number => outcomes.filter(accept).length;
	return {
		applied: count((o) => o === "applied"),
		refused: count((o) => o === "refused"),
		failed: count((o) => o === "failed"),
		skipped: count((o) => o.startsWith("skipped-")),
	};
}

const cell = (text: string): string => text.replace(/\s+/g, " ").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").trim();

export function walkLine(report: WalkReport): string {
	const c = report.counts;
	const counts = c === undefined ? "—" : `${c.applied} applied · ${c.refused} refused · ${c.failed} failed · ${c.skipped} skipped`;
	return `| ${cell(report.walk)} | ${cell(report.what)} | ${report.pass ? "PASS" : "FAIL"} | ${counts} | ${report.notes.map(cell).join("; ")} |`;
}

const MAX_NOTE = 300;

/** The first line of a failure, shortened: enough to find it in run.log. */
export function failureNote(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return (message.split("\n")[0] ?? "").slice(0, MAX_NOTE);
}

/** Appends the walk's row to `guard-walks.md` (header first when the file is new); returns the file. */
export async function recordWalk(outputDir: string, report: WalkReport, versionLine: string): Promise<string> {
	const file = path.join(outputDir, WALKS_FILE);
	await mkdir(outputDir, { recursive: true });
	const header = ["# Stale-write guard walks (spec 009 T6.2)", "", versionLine, "", "| Walk | What | Result | Counts | Notes |", "|---|---|---|---|---|", ""].join("\n");
	// "wx": only the first walk of a run writes the header.
	await writeFile(file, header, { flag: "wx" }).catch((err: unknown) => {
		if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
	});
	await appendFile(file, `${walkLine(report)}\n`);
	return file;
}

// ── Walk E: a real set ────────────────────────────────────────────────

/** Refused actions as "id kind field" — never the note path or the reason. */
export function needlessRefusals(records: readonly RunRecord[]): string[] {
	return records.flatMap((r) => (r.outcome !== null && r.outcome.kind === "failed" && r.outcome.refusal !== null ? [`${r.id} ${r.kind} ${r.outcome.refusal.field}`] : []));
}

/** Failures that are no refusals as "id kind" — the reason stays in the temp vault's run log. */
export function otherFailures(records: readonly RunRecord[]): string[] {
	return records.flatMap((r) => (r.outcome !== null && r.outcome.kind === "failed" && r.outcome.refusal === null ? [`${r.id} ${r.kind}`] : []));
}

export interface LiveSet {
	/** Every file of the folder, vault-relative; text as string, anything else as bytes. */
	files: VaultFiles;
	/** The schema_version 5 instruction sets, in path order, each with the folder it lies in (the Tomo inbox). */
	sets: { path: string; inbox: string }[];
	/** `*_instructions.json` files walk E does not run, with the reason. */
	skipped: { path: string; why: string }[];
}

/** Not vault content: Obsidian's own folders, VCS and OS litter, the QA vault's snapshot archives and scripts. */
const IGNORED = (name: string): boolean => name === ".obsidian" || name === ".trash" || name === ".git" || name === ".DS_Store" || /\.(zip|sh)$/i.test(name);
const TEXT = /\.(md|json|canvas|base|txt|ya?ml|csv|cjs|js|css)$/i;
const SET_FILE = /_instructions\.json$/;

async function walk(root: string, rel: string, out: VaultFiles): Promise<void> {
	for (const entry of (await readdir(path.join(root, rel), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
		if (IGNORED(entry.name)) continue;
		const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
		if (entry.isDirectory()) await walk(root, child, out);
		else if (entry.isFile()) {
			const bytes = await readFile(path.join(root, child));
			out[child] = TEXT.test(entry.name) ? bytes.toString("utf8") : new Uint8Array(bytes);
		}
	}
}

/**
 * Reads the folder `HASHI_LIVE_SET` names: a copy of a vault's content (the Tomo inbox with the set
 * and its notes, and every folder the set's actions target), laid out as in the vault. Read-only:
 * the folder itself is never changed; the walk runs on a temp copy.
 */
export async function readLiveSet(dir: string): Promise<LiveSet> {
	const root = path.resolve(dir);
	if (!(await stat(root).then((s) => s.isDirectory(), () => false))) throw new Error(`HASHI_LIVE_SET: ${root} is not a folder`);
	const files: VaultFiles = {};
	await walk(root, "", files);

	const sets: LiveSet["sets"] = [];
	const skipped: LiveSet["skipped"] = [];
	for (const file of Object.keys(files).sort()) {
		if (!SET_FILE.test(file)) continue;
		let version: unknown;
		try {
			version = (JSON.parse(String(files[file])) as { schema_version?: unknown } | null)?.schema_version;
		} catch {
			skipped.push({ path: file, why: "not JSON" });
			continue;
		}
		if (version === "5") sets.push({ path: file, inbox: file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "" });
		else skipped.push({ path: file, why: `schema_version ${String(version)} (no guards)` });
	}
	return { files, sets, skipped };
}
