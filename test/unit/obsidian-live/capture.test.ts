// @vitest-environment node
/**
 * Capture side of the live harness (spec 008 T2.2, capture.ts) against fake CDP
 * targets: the settings window's target found by its mark (never the main or a
 * DevTools target), cached while it shows the fresh mark, re-found after a
 * reopen; window/region shots from the window that holds them; review shots
 * only when opted in and theme-verified (PRD F5 AC2, AC3).
 */
import { describe, expect, it, vi } from "vitest";
import type { CdpTarget } from "../../obsidian-live/cdp";
import {
	captureCandidates,
	evidenceShots,
	padRect,
	reviewShotFile,
	ReviewShots,
	SettingsWindowLookup,
	shootRegion,
	shootWindow,
	type TargetLookup,
} from "../../obsidian-live/capture";
import { readMarkSnippet, TARGET_MARK } from "../../obsidian-live/pageActions";
import type { CdpClient } from "../../obsidian-live/types";
import { fakeCdp, type FakeCdp } from "./fakeCdp";
import { DARK_SHOT, LIGHT_SHOT } from "./pngFixtures";

const target = (id: string, extra: Partial<CdpTarget> = {}): CdpTarget => ({ id, type: "page", title: id, url: `app://obsidian.md/${id}`, webSocketDebuggerUrl: `ws://x/${id}`, ...extra });

/** A main target whose settings sit "main" / "other" / "none", recording the mark token it sets. */
function mainTarget(where: () => "main" | "other" | "none") {
	const state = { token: "" };
	const main = fakeCdp("main", {
		evaluate: (expr) => {
			if (expr.includes(TARGET_MARK) && expr.includes("setAttribute")) {
				const m = /setAttribute\("data-hashi-target-mark", "([^"]+)"\)/.exec(expr);
				state.token = m?.[1] ?? "";
				return { where: where(), title: "Settings" };
			}
			return null;
		},
	});
	return { main, state };
}

/** A candidate target whose document carries `mark()`. */
const windowTarget = (label: string, mark: () => string | null) => fakeCdp(label, { evaluate: (expr) => (expr === readMarkSnippet() ? mark() : null) });

describe("captureCandidates", () => {
	it("keeps debuggable page targets, never DevTools, workers or the main target", () => {
		const targets = [target("main"), target("settings"), target("dev", { url: "devtools://devtools/x" }), target("w", { type: "service_worker" }), target("nows", { webSocketDebuggerUrl: undefined })];
		expect(captureCandidates(targets, ["main"]).map((t) => t.id)).toEqual(["settings"]);
	});
});

describe("SettingsWindowLookup", () => {
	it("answers null without probing targets when the settings are closed or a modal in main", async () => {
		let where: "main" | "none" = "none";
		const { main } = mainTarget(() => where);
		const listTargets = vi.fn(async () => [] as CdpTarget[]);
		const lookup = new SettingsWindowLookup(main, { listTargets, connect: async () => fakeCdp("x") });
		expect(await lookup.settings()).toBeNull();
		where = "main";
		expect(await lookup.settings()).toBeNull();
		expect(listTargets).not.toHaveBeenCalled();
	});

	it("finds the target that shows the fresh mark and closes the others it opened", async () => {
		const { main, state } = mainTarget(() => "other");
		const popout = windowTarget("popout", () => null);
		const settings = windowTarget("settings", () => state.token);
		const clients: Record<string, FakeCdp> = { popout, settings };
		const connect = vi.fn(async (t: CdpTarget) => clients[t.id] as CdpClient);
		const lookup = new SettingsWindowLookup(main, { listTargets: async () => [target("main"), target("popout"), target("settings")], connect, excludeIds: ["main"] });
		expect(await lookup.settings()).toBe(settings);
		expect(connect.mock.calls.map(([t]) => t.id)).toEqual(["popout", "settings"]);
		expect(popout.closed).toBe(true);
		expect(settings.closed).toBe(false);
	});

	it("reuses the cached client while it shows the new mark, re-finds it after a reopen", async () => {
		const { main, state } = mainTarget(() => "other");
		let reopened = false;
		const first = windowTarget("first", () => (reopened ? null : state.token));
		const second = windowTarget("second", () => state.token);
		const connect = vi.fn(async (t: CdpTarget) => (t.id === "first" ? first : second) as CdpClient);
		const lookup = new SettingsWindowLookup(main, { listTargets: async () => [target(reopened ? "second" : "first")], connect });
		expect(await lookup.settings()).toBe(first);
		expect(await lookup.settings()).toBe(first);
		expect(connect).toHaveBeenCalledTimes(1);
		reopened = true;
		expect(await lookup.settings()).toBe(second);
		expect(first.closed).toBe(true);
	});

	it("releases the cached client once the settings are back in main or closed", async () => {
		let where: "other" | "none" = "other";
		const { main, state } = mainTarget(() => where);
		const settings = windowTarget("settings", () => state.token);
		const lookup = new SettingsWindowLookup(main, { listTargets: async () => [target("settings")], connect: async () => settings });
		await lookup.settings();
		where = "none";
		expect(await lookup.settings()).toBeNull();
		expect(settings.closed).toBe(true);
	});

	it("throws naming the targets when no target holds the settings window", async () => {
		const { main } = mainTarget(() => "other");
		const lookup = new SettingsWindowLookup(main, {
			listTargets: async () => [target("a"), target("b")],
			connect: async (t) => (t.id === "a" ? Promise.reject(new Error("refused")) : windowTarget("b", () => "old-token")),
		});
		await expect(lookup.settings()).rejects.toThrow(/another window \("Settings"\), but no CDP page target holds it\. Targets: page "a"/);
	});
});

describe("window and region shots", () => {
	const lookupOf = (client: CdpClient | null): TargetLookup => ({ settings: async () => client, release: () => undefined });

	it("shoots the settings window over its own client, main when asked for main", async () => {
		const main = fakeCdp("main");
		const settings = fakeCdp("settings");
		expect((await shootWindow(main, lookupOf(settings), "settings")).toString()).toBe("settings");
		expect((await shootWindow(main, lookupOf(settings), "main")).toString()).toBe("main");
	});

	it("throws for an explicit settings shot without a settings window instead of shooting main", async () => {
		const main = fakeCdp("main");
		await expect(shootWindow(main, lookupOf(null), "settings")).rejects.toThrow(/no settings window target/);
		expect(main.shots).toEqual([]);
	});

	it("throws for a region located in the settings window when no settings target is found (no main shot at settings coordinates)", async () => {
		const main = fakeCdp("main");
		const rect = { x: 4, y: 20, width: 100, height: 30 };
		await expect(shootRegion(main, lookupOf(null), { x: 0, y: 0, rect, mainDocument: false, via: "row" })).rejects.toThrow(/outside the main document, but no settings window target was found/);
		expect(main.shots).toEqual([]);
	});

	it("shoots a region from the window that holds it, padded and clamped at 0", async () => {
		const main = fakeCdp("main");
		const settings = fakeCdp("settings");
		const rect = { x: 4, y: 20, width: 100, height: 30 };
		await shootRegion(main, lookupOf(settings), { x: 0, y: 0, rect, mainDocument: false, via: "row" }, 8);
		expect(settings.shots).toEqual([{ x: 0, y: 12, width: 112, height: 46 }]);
		await shootRegion(main, lookupOf(settings), { x: 0, y: 0, rect, mainDocument: true, via: "row" });
		expect(main.shots).toEqual([rect]);
		expect(padRect(rect, 0)).toEqual(rect);
	});

	it("evidence captures both windows; the settings one fails clearly without a window of its own", async () => {
		const main = fakeCdp("main");
		const shots = evidenceShots(main, lookupOf(null));
		expect(Object.keys(shots)).toEqual(["main", "settings"]);
		expect((await shots["main"]?.())?.toString()).toBe("main");
		await expect(shots["settings"]?.()).rejects.toThrow(/no settings window of its own/);
	});
});

describe("review shots (PRD F5)", () => {
	const steps = (png: Buffer) => ({ prepare: vi.fn(async () => undefined), take: vi.fn(async () => png), retry: vi.fn(async () => undefined) });

	it("are named after their 007 row, name and theme", () => {
		expect(reviewShotFile("2.1", "Sidebar icon", "light")).toBe("2.1-sidebar-icon-light.png");
		expect(reviewShotFile("9.2", "Tag-filter prompt!", "dark")).toBe("9.2-tag-filter-prompt-dark.png");
		expect(() => reviewShotFile("../x", "a", "dark")).toThrow(/007 row id/);
	});

	it("take nothing and write nothing unless opted in (F5 AC3)", async () => {
		const write = vi.fn(async () => undefined);
		const s = steps(DARK_SHOT);
		const shots = new ReviewShots({ enabled: false, dir: "/out/review", write });
		expect(shots.enabled).toBe(false);
		await expect(shots.take("2.2", "Sidebar icon", "dark", s)).resolves.toEqual({ status: "off" });
		expect(s.prepare).not.toHaveBeenCalled();
		expect(s.take).not.toHaveBeenCalled();
		expect(write).not.toHaveBeenCalled();
	});

	it("write a theme-verified capture (F5 AC1, AC2)", async () => {
		const write = vi.fn(async (_file: string, _png: Buffer) => undefined);
		const shots = new ReviewShots({ enabled: true, dir: "/out/review", write });
		await expect(shots.take("2.2", "Sidebar icon", "dark", steps(DARK_SHOT))).resolves.toEqual({ status: "saved", file: "2.2-sidebar-icon-dark.png", attempt: 1, brightness: 30 });
		expect(write).toHaveBeenCalledWith("/out/review/2.2-sidebar-icon-dark.png", DARK_SHOT);
	});

	it("report a capture that stays on the wrong theme and write nothing (F5 AC2)", async () => {
		const write = vi.fn(async () => undefined);
		const warn = vi.fn();
		const s = steps(LIGHT_SHOT);
		const shots = new ReviewShots({ enabled: true, dir: "/out/review", write, warn });
		const result = await shots.take("2.2", "Sidebar icon", "dark", s);
		expect(result).toMatchObject({ status: "rejected", file: "2.2-sidebar-icon-dark.png" });
		expect(s.take).toHaveBeenCalledTimes(4);
		expect(write).not.toHaveBeenCalled();
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(/2\.2-sidebar-icon-dark\.png not saved: wrong dark capture after 4 takes/));
	});

	it("reject an unknown theme (empty DOM probe) without taking or writing a capture", async () => {
		const write = vi.fn(async () => undefined);
		const warn = vi.fn();
		const s = steps(DARK_SHOT);
		const shots = new ReviewShots({ enabled: true, dir: "/out/review", write, warn });
		const result = await shots.take("2.2", "Sidebar icon", "unknown", s);
		expect(result).toEqual({ status: "rejected", file: "2.2-sidebar-icon-unknown.png", reasons: [expect.stringMatching(/theme unknown/)] });
		expect(s.take).not.toHaveBeenCalled();
		expect(write).not.toHaveBeenCalled();
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(/2\.2-sidebar-icon-unknown\.png not saved/));
	});
});
