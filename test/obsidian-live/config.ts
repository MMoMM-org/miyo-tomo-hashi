// Ported from MMoMM-org/obsidian-manabi test/live/config.ts (MIT). Changes: HASHI_OBSIDIAN_* variables,
// skip reason, 1280x900 default window, review-shots/keep flags, timestamped output folder, run banner
// (from MMoMM-org/obsidian-story-forge test/live/globalSetup.ts).
/**
 * Live harness configuration from the environment (spec 008, SDD LiveConfig, ADR-2).
 *
 * Why this file exists: every knob of the live Obsidian suite is an env var so no
 * personal path is committed, and the suite must skip cleanly (exit 0) wherever
 * Obsidian is not installed (container, CI). `resolveLiveConfig` is pure — env,
 * file probe and clock are injected — so it is unit-tested without Obsidian.
 *
 * Variables (see docs/live-testing.md):
 * - `OBSIDIAN_BIN`, `OBSIDIAN_ASAR`, `OBSIDIAN_EXPECT_VERSION` — shared, unprefixed across MiYo plugins
 * - `HASHI_OBSIDIAN_LIVE=0` — switch the live suite off
 * - `HASHI_OBSIDIAN_PLUGIN_DIR` — built plugin folder (default `build/`)
 * - `HASHI_OBSIDIAN_REVIEW_SHOTS=1`, `HASHI_OBSIDIAN_KEEP=1` — review screenshots, keep temp dirs
 * - `HASHI_OBSIDIAN_WINDOW=WIDTHxHEIGHT` — window size (default 1280x900)
 * - `HASHI_OBSIDIAN_RUN_STAMP` — internal: set by globalSetup so all workers share one output folder
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_OBSIDIAN_BIN = "/Applications/Obsidian.app/Contents/MacOS/Obsidian";

export interface WindowSize {
	width: number;
	height: number;
}

export const DEFAULT_WINDOW: WindowSize = { width: 1280, height: 900 };

const WINDOW_LIMITS = { min: { width: 640, height: 480 }, max: 16_000 } as const;

export interface LiveConfig {
	/** Obsidian executable (`OBSIDIAN_BIN`). */
	bin: string;
	/** Binary exists and `HASHI_OBSIDIAN_LIVE` is not "0"; otherwise live checks skip. */
	available: boolean;
	/** Why live checks skip; set exactly when `available` is false. */
	skipReason?: string;
	/** `OBSIDIAN_ASAR`: app asar placed in the temp profile so the installer runs that version. */
	asar?: string;
	/** `OBSIDIAN_EXPECT_VERSION`: the launch fails when Obsidian reports another version. */
	expectVersion?: string;
	/** Built plugin folder (`HASHI_OBSIDIAN_PLUGIN_DIR`, default `build/`). */
	pluginDir: string;
	/** `HASHI_OBSIDIAN_REVIEW_SHOTS=1`. */
	reviewShots: boolean;
	/** `HASHI_OBSIDIAN_KEEP=1`. */
	keep: boolean;
	/** `HASHI_OBSIDIAN_WINDOW` (default {@link DEFAULT_WINDOW}). */
	window: WindowSize;
	/** `test/obsidian-live/output/<stamp>` (gitignored). */
	outputDir: string;
}

export type Env = Readonly<Record<string, string | undefined>>;

export interface ConfigProbes {
	exists(file: string): boolean;
	now(): Date;
}

/** `WIDTHxHEIGHT` (x, X or ×; spaces allowed); throws naming `HASHI_OBSIDIAN_WINDOW` otherwise. */
export function parseWindowSize(value: string): WindowSize {
	const m = /^\s*(\d+)\s*[xX×]\s*(\d+)\s*$/.exec(value);
	if (m === null) {
		throw new Error(`HASHI_OBSIDIAN_WINDOW must be WIDTHxHEIGHT in CSS px, e.g. 1280x900; got ${JSON.stringify(value)}`);
	}
	const size = { width: Number(m[1]), height: Number(m[2]) };
	const { min, max } = WINDOW_LIMITS;
	if (size.width < min.width || size.height < min.height || size.width > max || size.height > max) {
		throw new Error(`HASHI_OBSIDIAN_WINDOW must be between ${min.width}x${min.height} and ${max}x${max}; got ${value.trim()}`);
	}
	return size;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** Local time as `YYYYMMDD-HHMMSS` — the run's output folder name. */
export function runStamp(date: Date): string {
	return (
		`${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
		`${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
	);
}

const nonEmpty = (value: string | undefined): string | undefined => (value === undefined || value === "" ? undefined : value);

const flag = (value: string | undefined): boolean => value === "1";

function skipReasonOf(env: Env, bin: string, exists: (file: string) => boolean): string | undefined {
	if (env["HASHI_OBSIDIAN_LIVE"] === "0") return "Live Obsidian checks are switched off (HASHI_OBSIDIAN_LIVE=0).";
	if (!exists(bin)) {
		return `Obsidian not found at ${bin} (set OBSIDIAN_BIN). Live checks skip; this is expected in the container and CI.`;
	}
	return undefined;
}

export function resolveLiveConfig(env: Env, probes: ConfigProbes, repoRoot: string): LiveConfig {
	const bin = nonEmpty(env["OBSIDIAN_BIN"]) ?? DEFAULT_OBSIDIAN_BIN;
	const skipReason = skipReasonOf(env, bin, probes.exists);
		const stamp = nonEmpty(env["HASHI_OBSIDIAN_RUN_STAMP"]) ?? runStamp(probes.now());
	const config: LiveConfig = {
		bin,
		available: skipReason === undefined,
		pluginDir: path.resolve(repoRoot, nonEmpty(env["HASHI_OBSIDIAN_PLUGIN_DIR"]) ?? "build"),
		reviewShots: flag(env["HASHI_OBSIDIAN_REVIEW_SHOTS"]),
		keep: flag(env["HASHI_OBSIDIAN_KEEP"]),
		window: DEFAULT_WINDOW,
		outputDir: path.join(repoRoot, "test", "obsidian-live", "output", stamp),
	};
	// Parsed only when live checks can run: an invalid value must not turn a container/CI skip into a crash.
	const windowRaw = nonEmpty(env["HASHI_OBSIDIAN_WINDOW"]);
	if (skipReason === undefined && windowRaw !== undefined) config.window = parseWindowSize(windowRaw);
	const asar = nonEmpty(env["OBSIDIAN_ASAR"]);
	const expectVersion = nonEmpty(env["OBSIDIAN_EXPECT_VERSION"]);
	if (skipReason !== undefined) config.skipReason = skipReason;
	if (asar !== undefined) config.asar = asar;
	if (expectVersion !== undefined) config.expectVersion = expectVersion;
	return config;
}

/** The run preamble printed by globalSetup: why everything skips, or where the output goes. */
export function liveBanner(cfg: LiveConfig): string {
	if (!cfg.available) {
		return `\n[obsidian-live] ${cfg.skipReason ?? "Live checks skip."}\n[obsidian-live] Nothing ran; all live checks skip (exit 0). See docs/live-testing.md.\n\n`;
	}
	return (
		`\n[obsidian-live] Obsidian: ${cfg.bin}\n` +
		`[obsidian-live] plugin build: ${cfg.pluginDir}\n` +
		`[obsidian-live] output: ${cfg.outputDir}\n` +
		`[obsidian-live] review shots ${cfg.reviewShots ? "on" : "off (HASHI_OBSIDIAN_REVIEW_SHOTS=1)"}\n\n`
	);
}

/** Repo root, from this file's location (test/obsidian-live/config.ts). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The configuration of this process: real env, real file system, real clock. */
export function loadLiveConfig(env: Env = process.env): LiveConfig {
	return resolveLiveConfig(env, { exists: existsSync, now: () => new Date() }, REPO_ROOT);
}
