// Ported from MMoMM-org/obsidian-story-forge test/live/launchArgs.ts (MIT). Changes: reserved MiYo ports
// rejected, asar hand-over plan (OBSIDIAN_ASAR goes into the temp profile), window-target planning for the
// console tap (spec 008 ADR-7); binary lookup, vault ids, profile JSON and version parsing live elsewhere
// (config.ts, vault.ts, version.ts, lifecycle.ts).
/**
 * Pure launch decisions of the live harness (spec 008 T2.3, SDD component `launchArgs`).
 *
 * Why this file exists: harness.ts reads env and the file system at module scope,
 * so unit tests never import it. Every decision it makes about the command line and
 * about CDP targets lives here instead, where it is unit-tested without Obsidian:
 * a temp `--user-data-dir` (own single-instance lock, the owner's profile is never
 * used), CDP on a free port bound to 127.0.0.1 only, and which `/json/list`
 * targets are the main window and which windows the console tap must attach or
 * detach after a settings open.
 */
import { pickWorkspaceTarget, type CdpTarget } from "./cdp";
import { captureCandidates } from "./capture";
import { RESERVED_PORTS } from "./standins";
import { asarVersionOf } from "./version";

/** CDP listens on loopback only (SDD Security). */
export const CDP_ADDRESS = "127.0.0.1";

export interface LaunchArgsOptions {
	/** The temp Electron profile (`--user-data-dir`). */
	profileDir: string;
	/** Free remote-debugging port (standins.freePort). */
	port: number;
	extra?: readonly string[];
}

/** The command line of one isolated Obsidian. */
export function buildLaunchArgs(opts: LaunchArgsOptions): string[] {
	if (!Number.isInteger(opts.port) || opts.port < 1024 || opts.port > 65535) {
		throw new Error(`CDP port must be an integer in 1024–65535, got ${opts.port}`);
	}
	if (RESERVED_PORTS.includes(opts.port)) throw new Error(`CDP port ${opts.port} is reserved (23026 Kado, 23027 Hashi bridge default) — use freePort().`);
	if (opts.profileDir.trim() === "") throw new Error("profileDir is empty: Obsidian would run on the owner's profile");
	return [`--user-data-dir=${opts.profileDir}`, `--remote-debugging-port=${opts.port}`, `--remote-debugging-address=${CDP_ADDRESS}`, ...(opts.extra ?? [])];
}

export interface LaunchPlan {
	bin: string;
	args: string[];
	/** OBSIDIAN_ASAR to copy into the profile (writeProfile) — the loader finds it there, not on the command line. */
	asarPath: string | null;
	/** Version in the asar file name; the version gate expects it when OBSIDIAN_EXPECT_VERSION is unset. */
	asarVersion: string | null;
}

/** Binary, arguments and asar hand-over; throws before any spawn when the asar name would be ignored. */
export function launchPlan(cfg: { bin: string; asar?: string }, opts: LaunchArgsOptions): LaunchPlan {
	const asarVersion = cfg.asar === undefined ? null : asarVersionOf(cfg.asar);
	return { bin: cfg.bin, args: buildLaunchArgs(opts), asarPath: cfg.asar ?? null, asarVersion };
}

/** The vault window's target: the known main id when given and listed, else the workspace page. */
export function mainTarget(targets: readonly CdpTarget[], mainId?: string): CdpTarget | null {
	const known = mainId === undefined ? undefined : targets.find((t) => t.id === mainId);
	return known ?? pickWorkspaceTarget([...targets]);
}

export interface WindowPlan {
	/** Page targets that appeared (settings window): attach the console tap once. */
	added: CdpTarget[];
	/** Attached ids no longer listed: the window closed — detach (only these). */
	gone: string[];
}

/** What the console tap must attach and detach, given `/json/list` after a settings open. */
export function planWindowTargets(targets: readonly CdpTarget[], state: { mainId: string; attachedIds: readonly string[] }): WindowPlan {
	const listed = new Set(targets.map((t) => t.id));
	return {
		added: captureCandidates(targets, [state.mainId, ...state.attachedIds]),
		gone: state.attachedIds.filter((id) => id !== state.mainId && !listed.has(id)),
	};
}

/** Console label of a newly attached window: `settings`, then `settings-2`, … */
export function windowLabel(taken: readonly string[]): string {
	if (!taken.includes("settings")) return "settings";
	let n = 2;
	while (taken.includes(`settings-${n}`)) n++;
	return `settings-${n}`;
}
