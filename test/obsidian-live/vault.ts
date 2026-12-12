// Ported from MMoMM-org/obsidian-manabi test/live/vault.ts (MIT). Changes: plugin id miyo-tomo-hashi,
// styles.css required (Hashi's build always emits it), binary file contents, the build-missing message
// names `run npm run build first`, copyTempVault/ownedVaultDir dropped (Hashi seeds are file maps only).
/**
 * Temp vault and isolated Obsidian profile of the live harness (spec 008, SDD ADR-5, PRD F1 AC2).
 *
 * Why this file exists: every live check runs against a throwaway vault that holds only its seeded
 * files plus the fresh plugin build, and a throwaway Electron `--user-data-dir` whose `obsidian.json`
 * lists only that vault. Obsidian then never reads or writes the owner's real profile, vault list or
 * QA vault (`test/Hashi/`, CON-4), and runs next to the owner's own Obsidian (CON-6).
 */

import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { VaultFiles } from "./fixtures";
import { asarVersionOf } from "./version";

export const PLUGIN_ID = "miyo-tomo-hashi";
/** What `npm run build` puts into `build/` (esbuild.config.mjs, production). */
const PLUGIN_FILES = ["main.js", "manifest.json", "styles.css"];

export interface VaultOptions {
	/** Folder with the plugin build (`build/` by default, HASHI_OBSIDIAN_PLUGIN_DIR). */
	pluginDir: string;
	/** Parent of the temp vault folder (default: the OS temp dir). */
	tmpRoot?: string;
}

function vaultRelative(file: string): string {
	const normal = path.posix.normalize(file.replace(/\\/g, "/"));
	if (file === "" || path.posix.isAbsolute(normal) || normal === ".." || normal.startsWith("../")) {
		throw new Error(`Fixture path must be vault-relative inside the vault: ${JSON.stringify(file)}`);
	}
	return normal;
}

async function exists(file: string): Promise<boolean> {
	return stat(file).then(
		() => true,
		() => false,
	);
}

async function installPlugin(vault: string, pluginDir: string): Promise<void> {
	for (const name of PLUGIN_FILES) {
		const source = path.join(pluginDir, name);
		if (!(await exists(source))) {
			throw new Error(`Plugin build not found: ${source} — run npm run build first (or set HASHI_OBSIDIAN_PLUGIN_DIR).`);
		}
	}
	const target = path.join(vault, ".obsidian", "plugins", PLUGIN_ID);
	await mkdir(target, { recursive: true });
	for (const name of PLUGIN_FILES) await copyFile(path.join(pluginDir, name), path.join(target, name));
}

/** Vault config file holding Obsidian's app settings (`app.vault.getConfig`). */
const APP_JSON = ".obsidian/app.json";

/**
 * Obsidian settings every temp vault gets. `nativeMenus: false`: Obsidian 1.15 app.js
 * `updateUseNativeMenu()` turns an unset (null) `nativeMenus` into `true` on macOS, and
 * `Menu.showAtPosition` (also behind `showAtMouseEvent`) then shows an Electron menu that never
 * reaches the DOM — a check or docs scene waiting for `.menu` would time out (T5.2 host run).
 * Obsidian loads app.json over appearance.json, so app.json is enough.
 */
const HARNESS_APP_CONFIG: Readonly<Record<string, unknown>> = { nativeMenus: false };

/** The seeded app.json (if any) with the harness settings merged in; a key the seed sets wins. */
function appJson(seed: string | Uint8Array | undefined): string {
	if (seed === undefined) return JSON.stringify(HARNESS_APP_CONFIG);
	const text = typeof seed === "string" ? seed : new TextDecoder().decode(seed);
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		parsed = undefined;
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(`Seeded ${APP_JSON} must be a JSON object: ${JSON.stringify(text.slice(0, 80))}`);
	}
	return JSON.stringify({ ...HARNESS_APP_CONFIG, ...(parsed as Record<string, unknown>) });
}

/**
 * Writes a temp vault: the generated Obsidian config (community plugins with Hashi enabled, an
 * app.json with native menus off), the plugin build, then `files` at their vault-relative paths (a
 * seed may override the generated config; a seeded app.json is merged with the harness settings).
 * Returns the vault's real path; on failure nothing is left behind.
 */
export async function createTempVault(files: VaultFiles, options: VaultOptions): Promise<string> {
	const entries = Object.entries(files).map(([file, content]) => [vaultRelative(file), content] as const);
	const vault = await realpath(await mkdtemp(path.join(options.tmpRoot ?? tmpdir(), "hashi-live-vault-")));
	try {
		const config = path.join(vault, ".obsidian");
		await mkdir(config, { recursive: true });
		await writeFile(path.join(config, "community-plugins.json"), JSON.stringify([PLUGIN_ID]));
		const seededAppJson = entries.find(([file]) => file === APP_JSON)?.[1];
		await writeFile(path.join(config, "app.json"), appJson(seededAppJson));
		await installPlugin(vault, options.pluginDir);
		for (const [file, content] of entries) {
			if (file === APP_JSON) continue;
			const target = path.join(vault, ...file.split("/"));
			await mkdir(path.dirname(target), { recursive: true });
			await writeFile(target, content);
		}
		return vault;
	} catch (error) {
		await rm(vault, { recursive: true, force: true });
		throw error;
	}
}

/** A vault id as Obsidian generates them (16 hex chars). */
export function newVaultId(): string {
	return randomBytes(8).toString("hex");
}

export interface ProfileOptions {
	vaultPath: string;
	vaultId: string;
	now?: number;
	/** App asar to run instead of the installer's bundled app (file name `obsidian-<x.y.z>.asar`). */
	asarPath?: string | null;
}

/**
 * Writes the profile's vault registry (only this vault, open; app updates off, so Obsidian neither
 * downloads nor swaps the app during a run) and copies the app asar, if any, under its own name:
 * the loader looks for `obsidian-<x.y.z>.asar` in the user data dir.
 */
export async function writeProfile(profileDir: string, options: ProfileOptions): Promise<void> {
	if (options.asarPath) {
		asarVersionOf(options.asarPath);
		if (!(await exists(options.asarPath))) throw new Error(`OBSIDIAN_ASAR not found: ${options.asarPath}`);
		// A clone where the file system supports it (APFS), else a plain copy.
		await copyFile(options.asarPath, path.join(profileDir, path.basename(options.asarPath)), constants.COPYFILE_FICLONE);
	}
	const registry = {
		updateDisabled: true,
		vaults: { [options.vaultId]: { path: options.vaultPath, ts: options.now ?? Date.now(), open: true } },
	};
	await writeFile(path.join(profileDir, "obsidian.json"), JSON.stringify(registry));
}

/** File edits between launches (`LiveSession.restart(mutate)`), confined to one temp vault. */
export interface VaultWriter {
	write(rel: string, content: string | Uint8Array): Promise<void>;
	read(rel: string): Promise<string>;
	/** Removes a file or folder; a missing one is fine. A symlink is removed itself, never its target. */
	remove(rel: string): Promise<void>;
}

/** True when `target` lies strictly inside `root` (never `root` itself); `..foo` is a name, not a parent. */
export function strictlyInside(root: string, target: string): boolean {
	const rel = path.relative(root, target);
	return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** Real path of `file`, or of its nearest existing ancestor when it does not exist yet. */
async function realpathOfExisting(file: string): Promise<string> {
	try {
		return await realpath(file);
	} catch (error) {
		const parent = path.dirname(file);
		if ((error as NodeJS.ErrnoException).code !== "ENOENT" || parent === file) throw error;
		return realpathOfExisting(parent);
	}
}

/**
 * True when the real path of `target` (or of its nearest existing ancestor) is `root`'s real path or
 * lies inside it — i.e. no symlink on the way leads outside `root`.
 */
export async function realPathInside(root: string, target: string): Promise<boolean> {
	const realRoot = await realpath(root);
	const real = await realpathOfExisting(target);
	return real === realRoot || strictlyInside(realRoot, real);
}

/**
 * Confinement is checked twice: lexically (the joined path must lie strictly inside the vault — never
 * the vault itself, so `remove("./")` cannot wipe it) and by real path (a symlink inside the vault must
 * not lead outside it). write/read follow the leaf, so the leaf's real path is checked; remove deletes a
 * symlinked leaf itself, so only its parent folder's real path is checked.
 */
export function vaultWriter(vault: string): VaultWriter {
	const refuse = (rel: string, why: string): Error => new Error(`Path must be vault-relative inside the vault (${why}): ${JSON.stringify(rel)}`);
	const abs = async (rel: string, followLeaf: boolean): Promise<string> => {
		const target = path.join(vault, ...vaultRelative(rel).split("/"));
		if (!strictlyInside(vault, target)) throw refuse(rel, "not the vault itself or above it");
		// The real path may be the vault itself: the nearest existing ancestor of a new file, or a remove's parent.
		if (!(await realPathInside(vault, followLeaf ? target : path.dirname(target)))) throw refuse(rel, "a symlink leads outside the vault");
		return target;
	};
	return {
		async write(rel, content) {
			const target = await abs(rel, true);
			await mkdir(path.dirname(target), { recursive: true });
			await writeFile(target, content);
		},
		read: async (rel) => readFile(await abs(rel, true), "utf8"),
		remove: async (rel) => rm(await abs(rel, false), { recursive: true, force: true }),
	};
}
