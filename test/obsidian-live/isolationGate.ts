/**
 * Run-wide isolation gate of the live suite (spec 008 T2.4, SDD ADR-8, PRD F1 AC1). New — not in manabi.
 *
 * Why this file exists: the isolation fingerprint (isolation.ts) only proves
 * anything when it brackets the WHOLE run — every launch, restart and close of
 * every live file. globalSetup takes the fingerprint before the first file and
 * compares in its teardown after the last, failing the run naming each file that
 * changed, appeared or vanished. Without Obsidian (container, CI) nothing ran, so
 * the gate does nothing. Fingerprinting, the file list and the log are injected,
 * so unit tests never touch the owner's real files.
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
	assertIsolated,
	defaultIsolationFiles,
	fingerprint,
	obsidianProfileDir,
	type CompareMode,
	type FileFingerprint,
} from "./isolation";

export interface IsolationGateDeps {
	/** Obsidian can run (`LiveConfig.available`); otherwise the gate does nothing. */
	available: boolean;
	mode: CompareMode;
	/** The owner's real files to guard (read once, before the run). */
	files(): Promise<string[]>;
	fingerprint(paths: readonly string[]): Promise<FileFingerprint[]>;
	log(line: string): void;
}

export interface IsolationGate {
	/** Fingerprints the owner's files; call before the first live file. */
	before(): Promise<void>;
	/** Compares with the `before` fingerprint; throws naming every changed file. */
	after(): Promise<void>;
}

export function createIsolationGate(deps: IsolationGateDeps): IsolationGate {
	let files: string[] = [];
	let baseline: FileFingerprint[] | null = null;
	return {
		async before() {
			if (!deps.available) return;
			files = await deps.files();
			baseline = await deps.fingerprint(files);
		},
		async after() {
			if (baseline === null) return;
			const after = await deps.fingerprint(files);
			try {
				assertIsolated(baseline, after, deps.mode);
			} catch (error) {
				const hint =
					deps.mode === "content+mtime"
						? "\nIf only the mtime of the owner's obsidian.json changed because their own Obsidian rewrote it, compare content only with HASHI_OBSIDIAN_ISOLATION_MTIME=0."
						: "";
				throw new Error(`${error instanceof Error ? error.message : String(error)}${hint}`);
			}
			deps.log(`[obsidian-live] isolation: ${files.length} owner files unchanged (${deps.mode})`);
		},
	};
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

/** The gate of this process: the owner's real home, this repo, real fingerprints, stdout. */
export function liveIsolationGate(cfg: Pick<LiveConfig, "available">, env: Env = process.env): IsolationGate {
	return createIsolationGate({
		available: cfg.available,
		mode: compareModeFromEnv(env),
		files: () => isolationFiles({ home: homedir(), repoRoot: REPO_ROOT, platform: process.platform, readFile: (f) => fsReadFile(f, "utf8") }),
		fingerprint,
		log: (line) => void process.stdout.write(`${line}\n`),
	});
}
