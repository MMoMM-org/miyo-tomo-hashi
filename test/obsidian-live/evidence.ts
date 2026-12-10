/**
 * Failure evidence of the live harness (spec 008, SDD ADR-7, PRD F4 AC1). New — not in manabi.
 *
 * Why this file exists: a failed live check runs on the maintainer's host and
 * leaves nothing behind once the windows are closed, so the `afterEach` hook
 * (checkHooks.ts — vitest 4 runs `onTestFailed` only after `afterEach`) saves
 * what is needed to diagnose it first, before it resets the UI: a screenshot per window, the
 * check's console slice and a state dump, in `failures/<row>-<slug>/` (the
 * folder name summary.md links to). Every capture is best effort — one that
 * throws is recorded, never allowed to lose the rest of the evidence.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ConsoleEntry } from "./consoleTap";
import { failureDirName } from "./rows";

export interface EvidenceInput {
	/** Run output folder (`LiveConfig.outputDir`). */
	outputDir: string;
	/** Full check title, `[007 x.y] …`. */
	title: string;
	/** Screenshot captures by window label; each becomes `<label>.png` (label sanitised to a file name). */
	screenshots: Record<string, () => Promise<Buffer>>;
	/** The check's console slice (`tap.since(mark)`). */
	console: ConsoleEntry[];
	/** JSON-serialisable state dump (plugin/app state at failure). */
	state: () => unknown;
}

export interface EvidenceResult {
	/** Absolute folder actually written (`-2`, `-3`… when the name was taken). */
	dir: string;
	/** `dir` relative to `outputDir`, e.g. `failures/<row>-<slug>`; may carry a `-N` suffix the reporter link lacks. */
	relDir: string;
	/** Captures that failed, `"<what>: <message>"`. */
	errors: string[];
}

const MAX_SUFFIX = 100;

/**
 * Writes the evidence and returns the folder it actually used. summary.md (runLog.ts)
 * links the unsuffixed `failures/<failureDirName(title)>/`; a `-N` suffix only occurs
 * for two failing checks with identical titles, where the link targets the first.
 */
export async function writeEvidence(input: EvidenceInput): Promise<EvidenceResult> {
	const dir = await claimDir(path.join(input.outputDir, "failures"), failureDirName(input.title));
	const errors: string[] = [];

	for (const [label, capture] of Object.entries(input.screenshots)) {
		try {
			await writeFile(path.join(dir, `${fileSafe(label)}.png`), await capture());
		} catch (err) {
			errors.push(`screenshot ${label}: ${messageOf(err)}`);
		}
	}

	await writeFile(path.join(dir, "console.txt"), formatConsole(input.console));

	let state: unknown = null;
	try {
		state = await input.state();
	} catch (err) {
		errors.push(`state: ${messageOf(err)}`);
	}
	const dump = (s: unknown): string =>
		`${JSON.stringify({ title: input.title, state: s ?? null, captureErrors: errors }, null, 2)}\n`;
	let json: string;
	try {
		json = dump(state);
	} catch (err) {
		errors.push(`state: not serialisable: ${messageOf(err)}`);
		json = dump(null);
	}
	await writeFile(path.join(dir, "state.json"), json);
	return { dir, relDir: path.relative(input.outputDir, dir), errors };
}

/** A window label as a single file name: no path separators or other unsafe characters. */
function fileSafe(label: string): string {
	return label.replace(/[^A-Za-z0-9._-]/g, "_") || "window";
}

/** One line per entry: `<ISO time> <window> <kind>: <text>`. */
export function formatConsole(entries: ConsoleEntry[]): string {
	if (entries.length === 0) return "(no console entries)\n";
	return entries.map((e) => `${new Date(e.at).toISOString()} ${e.window} ${e.kind}: ${e.text}\n`).join("");
}

/** Creates `<parent>/<name>`, or `<name>-2`, `-3`, … when taken — evidence is never overwritten. */
async function claimDir(parent: string, name: string): Promise<string> {
	await mkdir(parent, { recursive: true });
	for (let n = 1; n <= MAX_SUFFIX; n++) {
		const dir = path.join(parent, n === 1 ? name : `${name}-${n}`);
		try {
			await mkdir(dir);
			return dir;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
		}
	}
	throw new Error(`more than ${MAX_SUFFIX} evidence folders named ${name}`);
}

function messageOf(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}
