/**
 * Run-wide isolation gate of the live suite (spec 008 T2.4, SDD ADR-8, PRD F1 AC1). New — not in manabi.
 *
 * Why this file exists: the isolation fingerprint (isolation.ts) only proves
 * anything when it brackets the WHOLE run — every launch, restart and close of
 * every live file. The run-log reporter (runLog.ts) owns the one gate of a run:
 * `before` in its onInit (main process, before globalSetup and any test file),
 * `after` in its onTestRunEnd (after every file's afterAll closed Obsidian). The
 * gate only reports — the reporter writes the result into summary.md and run.log
 * and fails the run through `process.exitCode`. (A throwing globalSetup teardown
 * would not: vitest 4 only logs teardown errors in `close()`, after the reporters
 * ran, without touching the exit code.) Without Obsidian (container, CI) nothing
 * ran, so the gate does nothing. Fingerprinting and the file list are injected, so
 * unit tests never touch the owner's real files.
 *
 * Comparison mode: `content+mtime` by default. If the owner's own running
 * Obsidian rewrites its `obsidian.json` during a run (an mtime-only change — to be
 * decided at the discovery run, T5.2), set `HASHI_OBSIDIAN_ISOLATION_MTIME=0` to
 * compare content (hash + size) only.
 */
import { readFile as fsReadFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { Env, LiveConfig } from "./config";
import { REPO_ROOT } from "./config";
import {
	compareFingerprints,
	defaultIsolationFiles,
	fingerprint,
	obsidianProfileDir,
	type CompareMode,
	type FileFingerprint,
	type IsolationChange,
} from "./isolation";

export interface IsolationGateDeps {
	/** Obsidian can run (`LiveConfig.available`); otherwise the gate does nothing. */
	available: boolean;
	mode: CompareMode;
	/** The owner's real files to guard (read once, before the run). */
	files(): Promise<string[]>;
	fingerprint(paths: readonly string[]): Promise<FileFingerprint[]>;
}

/** Result of one run's comparison; `error` when the files could not be fingerprinted (fails the run too). */
export type IsolationOutcome =
	| { ok: true; checked: number; mode: CompareMode }
	| { ok: false; checked: number; mode: CompareMode; changes: IsolationChange[]; error?: string };

export interface IsolationGate {
	/** Fingerprints the owner's files; call before the first live file. Never throws. */
	before(): Promise<void>;
	/** Compares with the `before` fingerprint; `null` when the gate did not run (Obsidian unavailable). Never throws. */
	after(): Promise<IsolationOutcome | null>;
}

export function createIsolationGate(deps: IsolationGateDeps): IsolationGate {
	let files: string[] = [];
	let baseline: FileFingerprint[] | null = null;
	let started = false;
	let beforeError: unknown = "no fingerprint before the run";
	const failed = (error: unknown): IsolationOutcome => ({
		ok: false,
		checked: files.length,
		mode: deps.mode,
		changes: [],
		error: error instanceof Error ? error.message : String(error),
	});
	return {
		async before() {
			if (!deps.available) return;
			started = true;
			try {
				files = await deps.files();
				baseline = await deps.fingerprint(files);
			} catch (error) {
				beforeError = error;
			}
		},
		async after() {
			if (!started) return null;
			if (baseline === null) return failed(beforeError);
			try {
				const changes = compareFingerprints(baseline, await deps.fingerprint(files), deps.mode);
				return changes.length === 0
					? { ok: true, checked: files.length, mode: deps.mode }
					: { ok: false, checked: files.length, mode: deps.mode, changes };
			} catch (error) {
				return failed(error);
			}
		},
	};
}

/** The `Isolation:` lines of summary.md and run.log. */
export function isolationLines(outcome: IsolationOutcome): string[] {
	if (outcome.ok) return [`Isolation: OK (${outcome.checked} files checked, mode ${outcome.mode})`];
	if (outcome.error !== undefined) return [`Isolation: FAIL — could not compare the owner's files: ${outcome.error}`];
	const lines = [
		`Isolation: FAIL — the live run touched the owner's files: ${outcome.changes.map((c) => c.path).join(", ")}`,
		...outcome.changes.map((c) => `- ${c.change}: ${c.path}`),
	];
	if (outcome.mode === "content+mtime")
		lines.push(
			"If only the mtime of the owner's obsidian.json changed because their own Obsidian rewrote it, compare content only with HASHI_OBSIDIAN_ISOLATION_MTIME=0.",
		);
	return lines;
}

/** `HASHI_OBSIDIAN_ISOLATION_MTIME=0` → content-only; anything else → content+mtime. */
export function compareModeFromEnv(env: Env): CompareMode {
	return env["HASHI_OBSIDIAN_ISOLATION_MTIME"] === "0" ? "content" : "content+mtime";
}

export interface IsolationFilesInput {
	home: string;
	repoRoot: string;
	platform: NodeJS.Platform;
	readFile(file: string): Promise<string>;
}

/** {@link defaultIsolationFiles} with the owner's `obsidian.json` read for its vault list (absent → profile + QA vault only). */
export async function isolationFiles(input: IsolationFilesInput): Promise<string[]> {
	const profile = path.join(obsidianProfileDir(input.home, input.platform), "obsidian.json");
	const profileJson = await input.readFile(profile).catch(() => undefined);
	return defaultIsolationFiles({
		home: input.home,
		repoRoot: input.repoRoot,
		platform: input.platform,
		...(profileJson === undefined ? {} : { profileJson }),
	});
}

/** The gate of a live run: the owner's real home, this repo, real fingerprints. */
export function liveIsolationGate(cfg: Pick<LiveConfig, "available">, env: Env = process.env): IsolationGate {
	return createIsolationGate({
		available: cfg.available,
		mode: compareModeFromEnv(env),
		files: () => isolationFiles({ home: homedir(), repoRoot: REPO_ROOT, platform: process.platform, readFile: (f) => fsReadFile(f, "utf8") }),
		fingerprint,
	});
}
