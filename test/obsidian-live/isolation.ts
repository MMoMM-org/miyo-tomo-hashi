/**
 * Isolation fingerprint of the live harness (spec 008, SDD ADR-8, PRD F1 AC1). New — not in manabi.
 *
 * Why this file exists: the live run launches the owner's installed Obsidian, so
 * it must prove it left the owner's real profile (`obsidian.json`) and real Hashi
 * data (`data.json` of their vaults) untouched. The run fingerprints those files
 * (hash + size + mtime) before and after and fails naming any file that changed,
 * appeared or vanished. A file absent both times is a valid state (a vault
 * without Hashi data). The real-file list is a separate, injectable function so
 * unit tests only ever fingerprint temp files.
 */
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { PLUGIN_ID } from "./vault";


export type FileFingerprint =
	| { path: string; exists: false }
	| { path: string; exists: true; sha256: string; size: number; mtimeMs: number };

export interface IsolationChange {
	path: string;
	change: "changed" | "created" | "deleted";
}

export async function fingerprint(paths: readonly string[]): Promise<FileFingerprint[]> {
	return Promise.all(paths.map(fingerprintOne));
}

async function fingerprintOne(file: string): Promise<FileFingerprint> {
	try {
		const info = await stat(file);
		const bytes = await readFile(file);
		return {
			path: file,
			exists: true,
			sha256: createHash("sha256").update(bytes).digest("hex"),
			size: info.size,
			mtimeMs: info.mtimeMs,
		};
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return { path: file, exists: false };
		throw err;
	}
}

/** Files of `before` that differ in `after`, in `before` order. */
export function compareFingerprints(before: FileFingerprint[], after: FileFingerprint[]): IsolationChange[] {
	const changes: IsolationChange[] = [];
	for (const b of before) {
		const a = after.find((f) => f.path === b.path) ?? { path: b.path, exists: false as const };
		if (!b.exists && a.exists) changes.push({ path: b.path, change: "created" });
		else if (b.exists && !a.exists) changes.push({ path: b.path, change: "deleted" });
		else if (b.exists && a.exists && (b.sha256 !== a.sha256 || b.size !== a.size || b.mtimeMs !== a.mtimeMs))
			changes.push({ path: b.path, change: "changed" });
	}
	return changes;
}

/** Throws an error naming every changed file; returns quietly when isolated. */
export function assertIsolated(before: FileFingerprint[], after: FileFingerprint[]): void {
	const changes = compareFingerprints(before, after);
	if (changes.length === 0) return;
	const lines = changes.map((c) => `  ${c.change}: ${c.path}`).join("\n");
	throw new Error(`Isolation broken — the live run touched the owner's files:\n${lines}`);
}

export interface IsolationFilesOptions {
	home: string;
	repoRoot: string;
	platform: NodeJS.Platform;
	/** Content of the owner's `obsidian.json`, when readable: adds each listed vault's Hashi data. */
	profileJson?: string;
}

/** The owner's Obsidian profile folder per platform. */
export function obsidianProfileDir(home: string, platform: NodeJS.Platform): string {
	if (platform === "darwin") return path.join(home, "Library", "Application Support", "obsidian");
	if (platform === "win32") return path.join(home, "AppData", "Roaming", "obsidian");
	return path.join(home, ".config", "obsidian");
}

/**
 * The owner's real files a live run must not touch: the Obsidian profile's
 * `obsidian.json`, the QA vault's Hashi `data.json` (`test/Hashi/`, where
 * `HASHI_DEPLOY_VAULT` builds deploy) and the Hashi `data.json` of every vault
 * the profile lists.
 */
export function defaultIsolationFiles(options: IsolationFilesOptions): string[] {
	const files = [
		path.join(obsidianProfileDir(options.home, options.platform), "obsidian.json"),
		hashiDataPath(path.join(options.repoRoot, "test", "Hashi")),
		...hashiDataPathsFromProfile(options.profileJson),
	];
	return [...new Set(files.map((f) => path.resolve(f)))];
}

/** Hashi `data.json` of every vault listed in an `obsidian.json`; `[]` when missing or malformed. */
export function hashiDataPathsFromProfile(profileJson: string | undefined): string[] {
	if (profileJson === undefined) return [];
	let parsed: unknown;
	try {
		parsed = JSON.parse(profileJson);
	} catch {
		return [];
	}
	const vaults = (parsed as { vaults?: Record<string, { path?: unknown }> } | null)?.vaults ?? {};
	return Object.values(vaults)
		.map((v) => v?.path)
		.filter((p): p is string => typeof p === "string" && p !== "")
		.map(hashiDataPath);
}

function hashiDataPath(vault: string): string {
	return path.join(vault, ".obsidian", "plugins", PLUGIN_ID, "data.json");
}
