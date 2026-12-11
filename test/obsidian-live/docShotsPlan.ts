// Ported from MMoMM-org/obsidian-manabi test/live/docShots.ts (MIT). Changes: the pure part only (the
// live stage is docShots.ts): Hashi's 12 shot names, regions measured by in-page snippets that also say
// which window holds them (Obsidian 1.15 settings window), "written" instead of "taken", per-shot relaunch
// settings (hooks "ask"), a frozen page clock around executor/run-log shots, report.json listing
// written/failed/skipped, failed shots' windows as failed/<name>-<window>.png, and a testable main.
/**
 * Docs screenshot runner logic (spec 008 T4.3, SDD ADR-9, PRD F6).
 *
 * Why this file exists: `npm run docs:screenshots` must write the 12 docs images to `assets/` only when
 * a shot really shows its state — light theme, fixed 1200 × 800 window, clean state, frozen clock — and
 * must never replace a good image with a broken one. The loop, the argument parsing, the atomic write,
 * the failure bookkeeping, the exit code and the frozen-clock snippets are here, behind a `ShotStage`,
 * so they are unit-tested without Obsidian (test/unit/obsidian-live/docShotsPlan*.test.ts). This file
 * must not import harness.ts or anything that imports `obsidian`.
 */
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginSettings } from "../../src/types/index";
import { runScenario, type CleanupStack } from "./cleanups";
import { decodePng } from "./png";
import { verifiedShot } from "./theme";
import type { Rect } from "./types";

/** Size of every docs shot's window (ADR-9). */
export const DOC_WINDOW = { width: 1200, height: 800 } as const;

/** The 12 images (PRD F6 AC1) — `assets/<name>.png`, the names the docs link. docScenes.ts registers them in this order. */
export const DOC_SHOT_NAMES = [
	"settings-tab-chat-context",
	"settings-tab-instruction-executor",
	"settings-suggestion-editor",
	"settings-connection",
	"status-bar-tomo",
	"status-bar-tomo-popover",
	"status-bar-bridge",
	"file-menu-execute",
	"executor-progress",
	"executor-summary",
	"run-log",
	"hook-disclosure",
] as const;

export type DocShotName = (typeof DOC_SHOT_NAMES)[number];

// ── Shots and regions ─────────────────────────────────────────────────

/** A located region: its rect in CSS px of the window that renders it, and which window that is. */
export interface RegionRect {
	rect: Rect;
	/** True: the main window; false: the settings window of its own. */
	mainDocument: boolean;
}

/** What a scene shows: an in-page expression (evaluated in the main target) answering a RegionRect or null. */
export interface Region {
	/** For error messages ("the execution modal"). */
	describe: string;
	snippet: string;
}

/** One docs shot (SDD Data Models, DocShot). `C` is the scene context (docScenes' DocContext). */
export interface DocShot<C> {
	name: string;
	/** Brings Obsidian into the pictured state and says which region to capture. */
	scene: (ctx: C) => Promise<Region>;
	/** Default true: the status bar is hidden in the shot (only the 友 popover shows it). */
	hideStatusBar?: boolean;
	/** ISO instant the page clock is frozen at during the scene and capture (executor + run-log shots). */
	frozenClock?: string;
	/** data.json overrides the shot needs at launch (hooksPolicy "ask" is read once at plugin load). */
	settings?: Partial<PluginSettings>;
}

/** A stable key of a shot's launch settings: a change between shots means a relaunch. */
export function settingsKey(shot: { settings?: Partial<PluginSettings> }): string {
	const entries = Object.entries(shot.settings ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	return JSON.stringify(Object.fromEntries(entries));
}

/** The settings of the first shot that will be taken (the first launch's data.json overrides). */
export function firstSettings(shots: readonly { name: string; settings?: Partial<PluginSettings> }[], only: readonly string[] | null): Partial<PluginSettings> {
	const first = shots.find((s) => only === null || only.includes(s.name));
	return { ...(first?.settings ?? {}) };
}

/** Throws when the region is missing, empty or not inside the 1200 × 800 window (a cut-off picture is a wrong one). */
export function checkClip(region: Region, found: RegionRect | null): RegionRect {
	if (found === null) throw new Error(`region not found: ${region.describe}`);
	const { x, y, width, height } = found.rect;
	if (!(width > 0 && height > 0)) throw new Error(`region ${region.describe} has no size (${width} × ${height})`);
	const inside = x >= 0 && y >= 0 && x + width <= DOC_WINDOW.width && y + height <= DOC_WINDOW.height;
	if (!inside) throw new Error(`region ${region.describe} is ${width} × ${height} at ${x}, ${y}: outside the ${DOC_WINDOW.width} × ${DOC_WINDOW.height} window`);
	return found;
}

// ── Arguments ─────────────────────────────────────────────────────────

/** `--only a,b` / `--only=a,b`: the shots to take (null: all). Unknown names or arguments throw, listing the valid names. */
export function parseShotArgs(argv: readonly string[], names: readonly string[]): { only: string[] | null } {
	let only: string[] | null = null;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i] ?? "";
		const inline = arg.startsWith("--only=") ? arg.slice("--only=".length) : null;
		if (arg !== "--only" && inline === null) throw new Error(`Unknown argument "${arg}". Usage: npm run docs:screenshots [-- --only <name>[,<name>…]]`);
		const value = inline ?? argv[++i] ?? "";
		const list = value.split(",").map((n) => n.trim()).filter((n) => n !== "");
		if (list.length === 0) throw new Error(`--only needs shot names, e.g. --only ${names[0] ?? "<name>"}`);
		for (const name of list) if (!names.includes(name)) throw new Error(`Unknown shot "${name}". Valid names: ${names.join(", ")}`);
		only = [...new Set([...(only ?? []), ...list])];
	}
	return { only };
}

// ── Results ───────────────────────────────────────────────────────────

export type ShotStatus = "written" | "failed" | "skipped";

export interface ShotResult {
	name: string;
	file: string;
	status: ShotStatus;
	reason?: string;
	bytes?: number;
	width?: number;
	height?: number;
	brightness?: number;
	cleanupErrors: string[];
}

/** The result of a run: what report.json holds, the summary line and the exit signal. */
export class DocRun {
	constructor(
		readonly obsidian: string,
		readonly shots: readonly ShotResult[],
	) {}

	private named(status: ShotStatus): string[] {
		return this.shots.filter((s) => s.status === status).map((s) => s.name);
	}

	/**
	 * "written n · failed m: <names>" (plus "· skipped k" with --only, and "· cleanup errors e: <names>"
	 * when undo steps failed — such a shot is written, but the next shots may have started on a changed
	 * vault or window, so the summary must say so even with exit 0).
	 */
	summary(): string {
		const failed = this.named("failed");
		const skipped = this.named("skipped").length;
		const untidy = this.shots.filter((s) => s.cleanupErrors.length > 0);
		const cleanupErrors = untidy.reduce((n, s) => n + s.cleanupErrors.length, 0);
		return [
			`written ${this.named("written").length}`,
			`failed ${failed.length}${failed.length > 0 ? `: ${failed.join(", ")}` : ""}`,
			...(skipped > 0 ? [`skipped ${skipped}`] : []),
			...(cleanupErrors > 0 ? [`cleanup errors ${cleanupErrors}: ${untidy.map((s) => s.name).join(", ")}`] : []),
		].join(" · ");
	}

	failed(): boolean {
		return this.shots.some((s) => s.status === "failed");
	}

	toJSON(): unknown {
		return {
			obsidian: this.obsidian,
			window: { width: DOC_WINDOW.width, height: DOC_WINDOW.height },
			written: this.named("written"),
			failed: this.shots.filter((s) => s.status === "failed").map((s) => ({ name: s.name, reason: s.reason ?? "" })),
			skipped: this.named("skipped"),
			shots: this.shots,
		};
	}
}

// ── The loop ──────────────────────────────────────────────────────────

export interface FrameOptions {
	hideStatusBar: boolean;
}

/** The windows in the shot state: viewport pinned, light theme, clean state applied. */
export interface ShotFrame {
	/** Evaluates the region's snippet (after the frame is set up, so the layout is final). */
	measure(region: Region): Promise<RegionRect | null>;
	/** PNG of `at` from the window that renders it. */
	shoot(at: RegionRect): Promise<Buffer>;
	/** Before each attempt: mouse away, theme checked again, a painted frame. */
	settle(): Promise<void>;
	/** Clean state undone, the settings window's viewport released. */
	close(): Promise<void>;
}

/** What the loop needs from Obsidian (docShots.ts `liveStage` for the real run). */
export interface ShotStage<C> {
	/** Passed to each scene. */
	ctx: C;
	/** The scenes' undo steps, drained after each shot. */
	cleanups: CleanupStack;
	/** Before a taken shot: relaunch when its settings differ from the running launch's. */
	prepare(shot: DocShot<C>): Promise<void>;
	/** Dialogs, menus, settings and leftovers of the previous shot closed. */
	reset(): Promise<void>;
	freezeClock(iso: string): Promise<void>;
	restoreClock(): Promise<void>;
	openFrame(options: FrameOptions): Promise<ShotFrame>;
	/** Whole-window captures for a failed shot (main, settings when it has a window). */
	windows(): Record<string, () => Promise<Buffer>>;
	/** The window state for a failed shot's diagnosis. */
	diagnose(): Promise<unknown>;
}

export interface DocShotsOutput {
	/** Where written shots go: assets/. */
	images: string;
	/** Where report.json and failed/ go: <run output>/docs-shots. */
	report: string;
	obsidian: string;
	/** Per-shot progress lines. */
	log: (line: string) => void;
	/** Names to take; the others are reported as skipped. */
	only?: readonly string[] | null | undefined;
}

const firstLine = (text: string): string => text.split("\n", 1)[0] ?? text;
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Writes `data` next to `target` and renames it over it, so a half-written file never replaces a good one; on failure the temp file is removed. */
export async function writeAtomic(target: string, data: Buffer): Promise<void> {
	const temp = path.join(path.dirname(target), `.${path.basename(target)}.tmp`);
	try {
		await writeFile(temp, data);
		await rename(temp, target);
	} catch (e) {
		await rm(temp, { force: true, recursive: true });
		throw e;
	}
}

function writtenLine(result: ShotResult): string {
	const errors = result.cleanupErrors;
	if (errors.length === 0) return `${result.name}: written`;
	return `${result.name}: written — ${errors.length} cleanup error${errors.length === 1 ? "" : "s"}: ${firstLine(errors[0] ?? "")}`;
}

/**
 * Takes `shots` in order (only those in `out.only` when given), one after the other whatever failed
 * before; writes report.json after each shot and at the end.
 */
export async function runDocShots<C>(stage: ShotStage<C>, shots: readonly DocShot<C>[], out: DocShotsOutput): Promise<DocRun> {
	const failedDir = path.join(out.report, "failed");
	await mkdir(out.images, { recursive: true });
	await mkdir(failedDir, { recursive: true });
	const results: ShotResult[] = shots.map((s) => ({ name: s.name, file: `${s.name}.png`, status: "skipped", cleanupErrors: [] }));
	const run = new DocRun(out.obsidian, results);
	const writeReport = () => writeFile(path.join(out.report, "report.json"), `${JSON.stringify(run, null, "\t")}\n`);
	for (const [i, shot] of shots.entries()) {
		if (out.only !== undefined && out.only !== null && !out.only.includes(shot.name)) continue;
		const result = await takeShot(stage, shot, out.images, failedDir);
		results[i] = result;
		out.log(result.status === "written" ? writtenLine(result) : `${shot.name}: failed — ${firstLine(result.reason ?? "")}`);
		await writeReport();
	}
	await writeReport();
	return run;
}

async function clearDiagnosis(failedDir: string, name: string): Promise<void> {
	for (const file of await readdir(failedDir)) {
		if (file === `${name}.json` || (file.startsWith(`${name}-`) && file.endsWith(".png"))) await rm(path.join(failedDir, file), { force: true });
	}
}

async function takeShot<C>(stage: ShotStage<C>, shot: DocShot<C>, images: string, failedDir: string): Promise<ShotResult> {
	await clearDiagnosis(failedDir, shot.name);
	const result: ShotResult = { name: shot.name, file: `${shot.name}.png`, status: "written", cleanupErrors: [] };
	let sceneError: string | null = null;
	let region: Region | null = null;
	/** The window state when the shot failed, taken before the undo steps change it. */
	let diagnosis: unknown = null;

	const scene = async (): Promise<void> => {
		try {
			await stage.prepare(shot);
			await stage.reset();
			if (shot.frozenClock !== undefined) {
				await stage.freezeClock(shot.frozenClock);
				stage.cleanups.add(() => stage.restoreClock());
			}
			region = await shot.scene(stage.ctx);
		} catch (e) {
			sceneError = message(e);
			throw e;
		}
	};
	const capture = async (): Promise<string[]> => {
		let frame: ShotFrame | null = null;
		try {
			if (sceneError !== null) throw new Error(sceneError);
			const shown: Region = region ?? { describe: "(no region)", snippet: "null" };
			frame = await stage.openFrame({ hideStatusBar: shot.hideStatusBar ?? true });
			const open = frame;
			const at = checkClip(shown, await open.measure(shown));
			const taken = await verifiedShot("light", { prepare: () => open.settle(), take: () => open.shoot(at), retry: () => Promise.resolve() });
			if (!taken.ok) throw new Error(`no light capture after ${taken.attempts} takes: ${taken.reasons.join("; ")}`);
			const { width, height } = decodePng(taken.png);
			await writeAtomic(path.join(images, result.file), taken.png);
			Object.assign(result, { bytes: taken.png.length, width, height, brightness: Math.round(taken.brightness) });
			return [result.file];
		} catch (e) {
			for (const [label, take] of Object.entries(stage.windows())) {
				const png = await take().catch(() => null);
				if (png !== null) await writeFile(path.join(failedDir, `${shot.name}-${label}.png`), png).catch(() => undefined);
			}
			diagnosis = await stage.diagnose().catch((x: unknown) => `(no window state: ${message(x)})`);
			throw e;
		} finally {
			await frame?.close().catch(() => undefined);
		}
	};

	const outcome = await runScenario(scene, capture, stage.cleanups);
	result.cleanupErrors = outcome.cleanupErrors;
	if (outcome.error === null) return result;
	const reason = sceneError ?? outcome.error.replace(/^capture failed: /, "");
	const shownRegion = region as Region | null;
	await writeFile(
		path.join(failedDir, `${shot.name}.json`),
		`${JSON.stringify({ name: shot.name, reason, region: shownRegion?.describe ?? null, cleanupErrors: outcome.cleanupErrors, window: diagnosis }, null, "\t")}\n`,
	);
	return { name: shot.name, file: result.file, status: "failed", reason, cleanupErrors: outcome.cleanupErrors };
}

// ── Main (exit code) ──────────────────────────────────────────────────

export interface MainDeps {
	names: readonly string[];
	/** LiveConfig.available / skipReason. */
	available: boolean;
	skipReason?: string;
	/** Launches Obsidian and takes the shots. */
	run(only: readonly string[] | null): Promise<DocRun>;
	log(line: string): void;
}

/** Exit code of `npm run docs:screenshots`: 1 for a bad argument, a failed launch or any failed shot; 0 with the skip reason when Obsidian is unavailable. */
export async function docShotsMain(argv: readonly string[], deps: MainDeps): Promise<number> {
	try {
		const { only } = parseShotArgs(argv, deps.names);
		if (!deps.available) {
			deps.log(`[docs:screenshots] ${deps.skipReason ?? "Live Obsidian is unavailable."}`);
			deps.log("[docs:screenshots] Nothing ran; assets/ unchanged (exit 0).");
			return 0;
		}
		const run = await deps.run(only);
		deps.log(`[docs:screenshots] ${run.summary()}`);
		return run.failed() ? 1 : 0;
	} catch (error) {
		deps.log(`[docs:screenshots] ${message(error)}`);
		return 1;
	}
}

// ── Frozen clock (in-page) ────────────────────────────────────────────

/** Window property holding the frozen clock's restore state. */
export const CLOCK_GLOBAL = "__hashiDocClock";

/**
 * Freezes the page clock at `iso`: `Date.now()`, `new Date()`, `Date()` and `performance.now()` return
 * fixed values; dated constructors and Date's statics keep working (`instanceof Date` holds, subclasses
 * of Date construct their own instances via `Reflect.construct`). A second install first restores the
 * first. Evaluated in the main window (the executor's `clock.now()` is `new Date()`, discovery-verified).
 * Returns true.
 *
 * Why `performance.now()` too: SDD ADR-9 specifies a "page-side Date/performance shim" (owner decision,
 * spec README 2026-12-09) so that durations in the summary and run log are byte-stable whichever of the
 * two clocks a duration is measured with — Hashi's src/ uses only `Date` today, but a duration moved to
 * `performance.now()` would otherwise silently make the images differ run to run. The freeze is
 * window-wide but short-lived: only the frozen-clock shots install it, and the shot loop registers
 * `restoreClockSnippet()` as the first undo step (LIFO: it runs last), which puts back the original
 * `Date` and `performance.now` (an inherited `now` is restored by deleting the own property).
 */
export function freezeClockSnippet(iso: string): string {
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) throw new Error(`frozen clock must be an ISO instant, got ${JSON.stringify(iso)}`);
	return `(() => {
		const g = globalThis;
		if (g[${JSON.stringify(CLOCK_GLOBAL)}]) g[${JSON.stringify(CLOCK_GLOBAL)}].restore();
		const RealDate = g.Date;
		const perf = g.performance;
		const ownNow = Object.prototype.hasOwnProperty.call(perf, "now");
		const realNow = perf.now;
		const FROZEN = ${ms};
		const perfAt = realNow.call(perf);
		function FrozenDate(...args) {
			if (!new.target) return new RealDate(FROZEN).toString();
			return Reflect.construct(RealDate, args.length === 0 ? [FROZEN] : args, new.target);
		}
		FrozenDate.prototype = RealDate.prototype;
		FrozenDate.now = () => FROZEN;
		FrozenDate.parse = RealDate.parse;
		FrozenDate.UTC = RealDate.UTC;
		g.Date = FrozenDate;
		perf.now = () => perfAt;
		g[${JSON.stringify(CLOCK_GLOBAL)}] = {
			restore: () => {
				g.Date = RealDate;
				if (ownNow) perf.now = realNow; else delete perf.now;
				delete g[${JSON.stringify(CLOCK_GLOBAL)}];
			},
		};
		return true;
	})()`;
}

/** Puts the real clock back; false when none was frozen. */
export function restoreClockSnippet(): string {
	return `(() => {
		const state = globalThis[${JSON.stringify(CLOCK_GLOBAL)}];
		if (!state) return false;
		state.restore();
		return true;
	})()`;
}
