// @vitest-environment node
/**
 * Docs screenshot runner logic (spec 008 T4.3, SDD ADR-9, PRD F6 AC1–AC4): `--only` parsing, the
 * per-shot loop over a fake stage (scene, region, theme-verified capture, atomic write), what a failed
 * shot keeps (the old image) and leaves for diagnosis (`failed/`), the frozen clock around a shot,
 * the relaunch settings, `report.json`, and the exit code — 1 on any failure, 0 with the skip reason
 * when Obsidian is unavailable. Obsidian is a fake stage here; the live stage is docShots.ts on the Mac.
 */
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CleanupStack } from "../../obsidian-live/cleanups";
import {
	DOC_SHOT_NAMES,
	DOC_WINDOW,
	DocRun,
	checkClip,
	docShotsMain,
	firstSettings,
	parseShotArgs,
	runDocShots,
	settingsKey,
	writeAtomic,
	type DocShot,
	type FrameOptions,
	type Region,
	type RegionRect,
	type ShotFrame,
	type ShotStage,
} from "../../obsidian-live/docShotsPlan";
import { DARK_SHOT, LIGHT_SHOT, solidPng } from "./pngFixtures";

const WHOLE = solidPng(200, 6, 5);
const MODAL: RegionRect = { rect: { x: 100, y: 80, width: 40, height: 30 }, mainDocument: true };

interface SceneCtx {
	onCleanup(fn: () => void): void;
}

interface FakeOptions {
	/** Rect per region description; missing ⇒ the region is not found. */
	rects?: Record<string, RegionRect>;
	/** Image a clipped shot returns, per shot name (default LIGHT_SHOT). */
	images?: Record<string, Buffer>;
	resetFails?: string;
}

type FakeStage = ShotStage<SceneCtx> & { calls: string[]; frames: FrameOptions[]; current: { name: string } };

function fakeStage(opts: FakeOptions = {}): FakeStage {
	const calls: string[] = [];
	const frames: FrameOptions[] = [];
	const current = { name: "" };
	const cleanups = new CleanupStack();
	return {
		calls,
		frames,
		current,
		ctx: { onCleanup: (fn) => cleanups.add(fn) },
		cleanups,
		prepare: (shot) => {
			calls.push(`prepare:${shot.name}`);
			current.name = shot.name;
			return Promise.resolve();
		},
		reset: () => {
			calls.push("reset");
			return opts.resetFails === undefined ? Promise.resolve() : Promise.reject(new Error(opts.resetFails));
		},
		freezeClock: (iso) => {
			calls.push(`freeze:${iso}`);
			return Promise.resolve();
		},
		restoreClock: () => {
			calls.push("restore-clock");
			return Promise.resolve();
		},
		diagnose: () => Promise.resolve({ modals: ["Hashi"] }),
		windows: () => ({ main: () => Promise.resolve(WHOLE), settings: () => Promise.reject(new Error("no settings window")) }),
		openFrame: (options): Promise<ShotFrame> => {
			calls.push("open");
			frames.push(options);
			return Promise.resolve({
				measure: (region: Region) => Promise.resolve(opts.rects?.[region.describe] ?? null),
				shoot: () => {
					calls.push("shoot");
					return Promise.resolve(opts.images?.[current.name] ?? LIGHT_SHOT);
				},
				settle: () => Promise.resolve(),
				close: () => {
					calls.push("close");
					return Promise.resolve();
				},
			});
		},
	};
}

const region = (describe = "the execution modal"): Region => ({ describe, snippet: "null" });
const shot = (name: string, extra: Partial<DocShot<SceneCtx>> = {}): DocShot<SceneCtx> => ({ name, scene: () => Promise.resolve(region()), ...extra });
const okStage = (opts: FakeOptions = {}) => fakeStage({ rects: { "the execution modal": MODAL }, ...opts });

let dir: string;
let images: string;
let report: string;

beforeEach(async () => {
	dir = await mkdtemp(path.join(tmpdir(), "hashi-doc-shots-"));
	images = path.join(dir, "assets");
	report = path.join(dir, "docs-shots");
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

const run = (stage: ShotStage<SceneCtx>, shots: readonly DocShot<SceneCtx>[], only?: readonly string[], log: string[] = []) =>
	runDocShots(stage, shots, { images, report, obsidian: "1.15.2", log: (l) => log.push(l), only });

async function mkdirp(p: string): Promise<string> {
	await mkdir(p, { recursive: true });
	return p;
}

describe("DOC_SHOT_NAMES", () => {
	it("are the 12 docs images (PRD F6 AC1), unique, kebab-case, matching the names the docs link", () => {
		expect([...DOC_SHOT_NAMES].sort()).toEqual(
			[
				"settings-tab-chat-context",
				"settings-tab-instruction-executor",
				"settings-suggestion-editor",
				"settings-connection",
				"status-bar-tomo",
				"status-bar-tomo-popover",
				"status-bar-bridge",
				"hook-disclosure",
				"file-menu-execute",
				"executor-progress",
				"executor-summary",
				"run-log",
			].sort(),
		);
		expect(new Set(DOC_SHOT_NAMES).size).toBe(12);
		for (const name of DOC_SHOT_NAMES) expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
	});
});

describe("parseShotArgs (PRD F6 AC3)", () => {
	const names = ["run-log", "executor-summary", "status-bar-bridge"];

	it("takes every shot without --only", () => {
		expect(parseShotArgs([], names)).toEqual({ only: null });
	});

	it("selects exactly the --only names (also --only=…), trimmed, without duplicates", () => {
		expect(parseShotArgs(["--only", "executor-summary, run-log,run-log"], names)).toEqual({ only: ["executor-summary", "run-log"] });
		expect(parseShotArgs(["--only=status-bar-bridge"], names)).toEqual({ only: ["status-bar-bridge"] });
	});

	it("rejects an unknown name, listing the valid ones", () => {
		expect(() => parseShotArgs(["--only", "run-log,run-lg"], names)).toThrow(/Unknown shot "run-lg"[^]*run-log, executor-summary, status-bar-bridge/);
	});

	it("rejects an empty --only and unknown arguments", () => {
		expect(() => parseShotArgs(["--only"], names)).toThrow(/--only needs/);
		expect(() => parseShotArgs(["--only", " , "], names)).toThrow(/--only needs/);
		expect(() => parseShotArgs(["--fast"], names)).toThrow(/Unknown argument "--fast"/);
	});
});

describe("writeAtomic", () => {
	it("writes through a temp file next to the target and leaves only the target", async () => {
		const target = path.join(await mkdirp(images), "run-log.png");
		await writeFile(target, "old");
		await writeAtomic(target, LIGHT_SHOT);
		expect(await readFile(target)).toEqual(LIGHT_SHOT);
		expect(await readdir(images)).toEqual(["run-log.png"]);
	});

	it("a failed rename removes the temp file and keeps the old target", async () => {
		const target = path.join(images, "run-log.png");
		await mkdirp(target); // a directory: rename over it fails
		await writeFile(path.join(target, "keep"), "old");
		await expect(writeAtomic(target, LIGHT_SHOT)).rejects.toThrow();
		expect(await readdir(images)).toEqual(["run-log.png"]);
		expect(await readFile(path.join(target, "keep"), "utf8")).toBe("old");
	});
});

describe("checkClip", () => {
	it("passes a region inside the 1200 × 800 window and rejects a missing or cut-off one", () => {
		expect(checkClip(region(), MODAL)).toBe(MODAL);
		expect(() => checkClip(region("the 橋 strip"), null)).toThrow(/region not found: the 橋 strip/);
		const tall = { rect: { x: 10, y: 20, width: 300, height: 900 }, mainDocument: true };
		expect(() => checkClip(region(), tall)).toThrow(/is 300 × 900 at 10, 20: outside the 1200 × 800 window/);
		expect(() => checkClip(region(), { rect: { x: 0, y: 0, width: 0, height: 5 }, mainDocument: true })).toThrow(/has no size/);
	});
});

describe("runDocShots", () => {
	it("writes a written shot as <images>/<name>.png, theme-checked, nothing else left there (F6 AC1)", async () => {
		const stage = okStage();
		const result = await run(stage, [shot("executor-summary")]);
		expect(await readFile(path.join(images, "executor-summary.png"))).toEqual(LIGHT_SHOT);
		expect(await readdir(images)).toEqual(["executor-summary.png"]);
		expect(result.shots[0]).toMatchObject({ name: "executor-summary", file: "executor-summary.png", status: "written", bytes: LIGHT_SHOT.length, cleanupErrors: [] });
		expect(stage.calls).toEqual(["prepare:executor-summary", "reset", "open", "shoot", "close"]);
	});

	it("opens the frame with the status bar hidden unless the shot keeps it (F6 AC2)", async () => {
		const stage = okStage();
		await run(stage, [shot("run-log"), shot("status-bar-tomo-popover", { hideStatusBar: false })]);
		expect(stage.frames).toEqual([{ hideStatusBar: true }, { hideStatusBar: false }]);
	});

	it("freezes the clock before the scene and restores it after the capture (F6 AC2)", async () => {
		const stage = okStage();
		const scene: DocShot<SceneCtx>["scene"] = () => {
			stage.calls.push("scene");
			return Promise.resolve(region());
		};
		await run(stage, [shot("executor-progress", { frozenClock: "2026-03-14T09:30:00.000Z", scene }), shot("settings-connection")]);
		expect(stage.calls).toEqual([
			"prepare:executor-progress",
			"reset",
			"freeze:2026-03-14T09:30:00.000Z",
			"scene",
			"open",
			"shoot",
			"close",
			"restore-clock",
			"prepare:settings-connection",
			"reset",
			"open",
			"shoot",
			"close",
		]);
	});

	it("restores the frozen clock also when the scene fails", async () => {
		const stage = okStage();
		await run(stage, [shot("executor-progress", { frozenClock: "2026-03-14T09:30:00.000Z", scene: () => Promise.reject(new Error("gate never reached")) })]);
		expect(stage.calls).toContain("restore-clock");
	});

	it("a failed scene keeps the old image byte-identical and leaves the windows and a reason in failed/ (F6 AC4)", async () => {
		const stage = okStage();
		await writeFile(path.join(await mkdirp(images), "executor-progress.png"), "old image");
		const result = await run(stage, [shot("executor-progress", { scene: () => Promise.reject(new Error("the run never reached the gate")) })]);
		expect(await readFile(path.join(images, "executor-progress.png"), "utf8")).toBe("old image");
		expect(result.shots[0]).toMatchObject({ status: "failed", reason: "the run never reached the gate" });
		expect(await readFile(path.join(report, "failed", "executor-progress-main.png"))).toEqual(WHOLE);
		expect(existsSync(path.join(report, "failed", "executor-progress-settings.png"))).toBe(false);
		const state = JSON.parse(await readFile(path.join(report, "failed", "executor-progress.json"), "utf8")) as Record<string, unknown>;
		expect(state).toMatchObject({ name: "executor-progress", reason: "the run never reached the gate", window: { modals: ["Hashi"] } });
	});

	it("a missing region fails the shot naming it, writing nothing to the images", async () => {
		const stage = okStage();
		const result = await run(stage, [shot("run-log", { scene: () => Promise.resolve(region("the run log view")) })]);
		expect(result.shots[0]?.reason).toMatch(/region not found: the run log view/);
		expect(existsSync(path.join(images, "run-log.png"))).toBe(false);
		expect(existsSync(path.join(report, "failed", "run-log.json"))).toBe(true);
	});

	it("a dark capture fails the shot after the retakes and keeps the old image (F6 AC2/AC4)", async () => {
		const stage = okStage({ images: { "run-log": DARK_SHOT } });
		await writeFile(path.join(await mkdirp(images), "run-log.png"), "old");
		const result = await run(stage, [shot("run-log")]);
		expect(result.shots[0]?.status).toBe("failed");
		expect(result.shots[0]?.reason).toMatch(/light/);
		expect(await readFile(path.join(images, "run-log.png"), "utf8")).toBe("old");
		expect(stage.calls.filter((c) => c === "shoot").length).toBeGreaterThan(1);
	});

	it("goes on after a failure; a failed reset fails only that shot", async () => {
		const result = await run(okStage(), [shot("run-log", { scene: () => Promise.resolve(region("gone")) }), shot("executor-summary")]);
		expect(result.shots.map((s) => s.status)).toEqual(["failed", "written"]);
		const blocked = await run(okStage({ resetFails: "a dialog would not close" }), [shot("hook-disclosure")]);
		expect(blocked.shots[0]).toMatchObject({ status: "failed", reason: expect.stringContaining("a dialog would not close") as unknown });
	});

	it("records failed undo steps and drains the stack after each shot", async () => {
		const stage = okStage();
		const scene: DocShot<SceneCtx>["scene"] = (ctx) => {
			ctx.onCleanup(() => {
				throw new Error("vault not restored");
			});
			return Promise.resolve(region());
		};
		const log: string[] = [];
		const result = await run(stage, [shot("executor-summary", { scene })], undefined, log);
		expect(result.shots[0]).toMatchObject({ status: "written", cleanupErrors: ["vault not restored"] });
		expect(stage.cleanups.size).toBe(0);
		expect(log).toEqual(["executor-summary: written — 1 cleanup error: vault not restored"]);
		expect(result.summary()).toBe("written 1 · failed 0 · cleanup errors 1: executor-summary");
	});

	it("summary counts every cleanup error and names the shots that had one; report.json keeps them per shot", async () => {
		const failingUndo = (n: number): DocShot<SceneCtx>["scene"] => (ctx) => {
			for (let i = 0; i < n; i++) ctx.onCleanup(() => Promise.reject(new Error(`undo ${i}`)));
			return Promise.resolve(region());
		};
		const result = await run(okStage(), [shot("run-log", { scene: failingUndo(2) }), shot("executor-summary"), shot("status-bar-bridge", { scene: failingUndo(1) })]);
		expect(result.summary()).toBe("written 3 · failed 0 · cleanup errors 3: run-log, status-bar-bridge");
		const json = JSON.parse(JSON.stringify(result)) as { shots: Array<{ name: string; cleanupErrors: string[] }> };
		expect(json.shots.map((s) => s.cleanupErrors.length)).toEqual([2, 0, 1]);
	});

	it("runs only the --only shots; the others are skipped and never prepared (F6 AC3)", async () => {
		const stage = okStage();
		const result = await run(stage, [shot("run-log"), shot("executor-summary"), shot("status-bar-bridge")], ["executor-summary"]);
		expect(result.shots.map((s) => [s.name, s.status])).toEqual([
			["run-log", "skipped"],
			["executor-summary", "written"],
			["status-bar-bridge", "skipped"],
		]);
		expect(stage.calls.filter((c) => c.startsWith("prepare:"))).toEqual(["prepare:executor-summary"]);
		expect(result.summary()).toBe("written 1 · failed 0 · skipped 2");
	});

	it("writes report.json listing written, failed (with reason) and skipped shots", async () => {
		await run(okStage(), [shot("run-log"), shot("executor-summary", { scene: () => Promise.resolve(region("gone")) }), shot("hook-disclosure")], ["run-log", "executor-summary"]);
		const json = JSON.parse(await readFile(path.join(report, "report.json"), "utf8")) as Record<string, unknown>;
		expect(json).toMatchObject({
			obsidian: "1.15.2",
			window: { width: DOC_WINDOW.width, height: DOC_WINDOW.height },
			written: ["run-log"],
			failed: [{ name: "executor-summary", reason: expect.stringContaining("region not found") as unknown }],
			skipped: ["hook-disclosure"],
		});
		expect((json["shots"] as unknown[]).length).toBe(3);
	});

	it("prints each shot's result (first line of a long reason) and failed() drives the exit code", async () => {
		const log: string[] = [];
		const result = await run(okStage(), [shot("run-log"), shot("executor-summary", { scene: () => Promise.reject(new Error("timed out\nPage: {…}")) })], undefined, log);
		expect(log).toEqual(["run-log: written", "executor-summary: failed — timed out"]);
		expect(result.shots[1]?.reason).toBe("timed out\nPage: {…}");
		expect(result.summary()).toBe("written 1 · failed 1: executor-summary");
		expect(result.failed()).toBe(true);
	});

	it("removes a shot's old diagnosis once it is written", async () => {
		const failed = await mkdirp(path.join(report, "failed"));
		await writeFile(path.join(failed, "run-log-main.png"), "stale");
		await writeFile(path.join(failed, "run-log.json"), "{}");
		await run(okStage(), [shot("run-log")]);
		expect(await readdir(failed)).toEqual([]);
	});
});

describe("relaunch settings", () => {
	const ask = { hooksPolicy: "ask" as const };

	it("settingsKey is stable over key order and empty for none", () => {
		expect(settingsKey(shot("run-log"))).toBe("{}");
		expect(settingsKey(shot("a", { settings: { hooksPolicy: "ask", executionMode: "confirm" } }))).toBe(settingsKey(shot("b", { settings: { executionMode: "confirm", hooksPolicy: "ask" } })));
	});

	it("firstSettings is the first shot to take's settings, honouring --only", () => {
		const shots = [shot("run-log"), shot("hook-disclosure", { settings: ask })];
		expect(firstSettings(shots, null)).toEqual({});
		expect(firstSettings(shots, ["hook-disclosure"])).toEqual(ask);
	});
});

describe("docShotsMain (exit code)", () => {
	const names = ["run-log", "executor-summary"];
	const runResult = (statuses: Array<"written" | "failed">) =>
		new DocRun("1.15.2", statuses.map((status, i) => ({ name: names[i] ?? "x", file: "x.png", status, cleanupErrors: [] })));

	function deps(overrides: Partial<Parameters<typeof docShotsMain>[1]> = {}) {
		const lines: string[] = [];
		const ran: Array<readonly string[] | null> = [];
		return {
			lines,
			ran,
			deps: {
				names,
				available: true,
				run: (only: readonly string[] | null) => {
					ran.push(only);
					return Promise.resolve(runResult(["written"]));
				},
				log: (l: string) => lines.push(l),
				...overrides,
			},
		};
	}

	it("is 0 with the skip reason when Obsidian is unavailable, launching nothing", async () => {
		const d = deps({ available: false, skipReason: "Obsidian not found at /x (set OBSIDIAN_BIN)." });
		expect(await docShotsMain([], d.deps)).toBe(0);
		expect(d.ran).toEqual([]);
		expect(d.lines.join("\n")).toMatch(/Obsidian not found at \/x/);
	});

	it("is 1 when any shot failed, 0 when all were written", async () => {
		expect(await docShotsMain([], deps({ run: () => Promise.resolve(runResult(["written", "failed"])) }).deps)).toBe(1);
		const ok = deps();
		expect(await docShotsMain(["--only", "run-log"], ok.deps)).toBe(0);
		expect(ok.ran).toEqual([["run-log"]]);
	});

	it("is 1 for an unknown --only name, before any launch", async () => {
		const d = deps();
		expect(await docShotsMain(["--only", "nope"], d.deps)).toBe(1);
		expect(d.ran).toEqual([]);
		expect(d.lines.join("\n")).toMatch(/Unknown shot "nope"/);
	});

	it("is 1 when the run itself throws (launch failed)", async () => {
		const d = deps({ run: () => Promise.reject(new Error("Obsidian exited during start")) });
		expect(await docShotsMain([], d.deps)).toBe(1);
		expect(d.lines.join("\n")).toMatch(/Obsidian exited during start/);
	});
});
