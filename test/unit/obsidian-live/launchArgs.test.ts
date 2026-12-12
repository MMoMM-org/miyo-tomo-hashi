// @vitest-environment node
/**
 * Pure launch pieces of the live harness (spec 008 T2.3, launchArgs.ts): the
 * isolated Obsidian command line (temp profile, CDP on a free loopback port),
 * the asar hand-over through the profile (never the command line), and which
 * CDP targets are the main window and which windows the console tap still has
 * to attach or detach.
 */
import { describe, expect, it } from "vitest";
import type { CdpTarget } from "../../obsidian-live/cdp";
import { buildLaunchArgs, CDP_ADDRESS, launchPlan, mainTarget, planWindowTargets, windowLabel } from "../../obsidian-live/launchArgs";

describe("buildLaunchArgs", () => {
	it("isolates the profile and binds CDP to the loopback port", () => {
		expect(buildLaunchArgs({ profileDir: "/tmp/hashi-live-profile-x", port: 41234 })).toEqual([
			"--user-data-dir=/tmp/hashi-live-profile-x",
			"--remote-debugging-port=41234",
			"--remote-debugging-address=127.0.0.1",
		]);
		expect(CDP_ADDRESS).toBe("127.0.0.1");
	});

	it("appends extra arguments after the isolation flags", () => {
		expect(buildLaunchArgs({ profileDir: "/p", port: 40000, extra: ["--disable-gpu"] }).at(-1)).toBe("--disable-gpu");
	});

	it.each([0, 80, 1023, 65536, 41234.5, Number.NaN])("rejects the unusable CDP port %s", (port) => {
		expect(() => buildLaunchArgs({ profileDir: "/p", port })).toThrow(/CDP port/);
	});

	it.each([23026, 23027])("never uses the reserved port %s (Kado / bridge default)", (port) => {
		expect(() => buildLaunchArgs({ profileDir: "/p", port })).toThrow(/reserved/);
	});

	it("rejects an empty profile dir (would run on the owner's profile)", () => {
		expect(() => buildLaunchArgs({ profileDir: "  ", port: 40000 })).toThrow(/profileDir/);
	});
});

describe("launchPlan (asar handling)", () => {
	const cfg = { bin: "/Applications/Obsidian.app/Contents/MacOS/Obsidian" };

	it("without OBSIDIAN_ASAR: the installer's app, nothing to copy", () => {
		const plan = launchPlan(cfg, { profileDir: "/p", port: 40000 });
		expect(plan).toEqual({ bin: cfg.bin, args: buildLaunchArgs({ profileDir: "/p", port: 40000 }), asarPath: null, asarVersion: null });
	});

	it("with OBSIDIAN_ASAR: the asar goes into the profile (by writeProfile), not onto the command line", () => {
		const asar = "/cache/obsidian-1.15.2.asar";
		const plan = launchPlan({ ...cfg, asar }, { profileDir: "/p", port: 40000 });
		expect(plan.asarPath).toBe(asar);
		expect(plan.asarVersion).toBe("1.15.2");
		expect(plan.args.join(" ")).not.toContain("asar");
		expect(plan.args).toEqual(buildLaunchArgs({ profileDir: "/p", port: 40000 }));
	});

	it("fails before spawning when the asar name is not obsidian-<x.y.z>.asar (the loader would ignore it)", () => {
		expect(() => launchPlan({ ...cfg, asar: "/cache/app.asar" }, { profileDir: "/p", port: 40000 })).toThrow(/obsidian-<x\.y\.z>\.asar/);
	});
});

/** A `/json/list` sample of Obsidian with the settings open in their own window. */
const target = (id: string, url: string, extra: Partial<CdpTarget> = {}): CdpTarget => ({
	id,
	type: "page",
	title: id,
	url,
	webSocketDebuggerUrl: `ws://127.0.0.1:41234/devtools/page/${id}`,
	...extra,
});
const MAIN = target("MAIN", "app://obsidian.md/index.html");
const SETTINGS = target("SETTINGS", "about:blank", { title: "Settings" });
const DEVTOOLS = target("DEVTOOLS", "devtools://devtools/bundled/inspector.html");
const WORKER = target("WORKER", "app://obsidian.md/worker.js", { type: "service_worker" });
const ATTACHED_ELSEWHERE = target("BUSY", "about:blank", { webSocketDebuggerUrl: undefined });
const SAMPLE: CdpTarget[] = [DEVTOOLS, SETTINGS, MAIN, WORKER, ATTACHED_ELSEWHERE];

describe("mainTarget", () => {
	it("picks the vault window, not the settings window, devtools or workers", () => {
		expect(mainTarget(SAMPLE)?.id).toBe("MAIN");
	});

	it("prefers the known main id", () => {
		const other = target("MAIN2", "app://obsidian.md/index.html");
		expect(mainTarget([other, MAIN], "MAIN")?.id).toBe("MAIN");
	});

	it("is null while only the vault chooser is shown", () => {
		expect(mainTarget([target("START", "app://obsidian.md/starter.html")])).toBeNull();
	});
});

describe("planWindowTargets", () => {
	it("reports the new settings page target to attach", () => {
		const plan = planWindowTargets(SAMPLE, { mainId: "MAIN", attachedIds: [] });
		expect(plan.added.map((t) => t.id)).toEqual(["SETTINGS"]);
		expect(plan.gone).toEqual([]);
	});

	it("ignores targets that are already attached", () => {
		expect(planWindowTargets(SAMPLE, { mainId: "MAIN", attachedIds: ["SETTINGS"] }).added).toEqual([]);
	});

	it("reports attached windows that vanished from /json/list (closed) — and only those", () => {
		const plan = planWindowTargets([MAIN], { mainId: "MAIN", attachedIds: ["SETTINGS", "MAIN"] });
		expect(plan.gone).toEqual(["SETTINGS"]);
		expect(plan.added).toEqual([]);
	});

	it("never offers the main window, devtools, non-pages or targets without a debugger URL", () => {
		expect(planWindowTargets([MAIN, DEVTOOLS, WORKER, ATTACHED_ELSEWHERE], { mainId: "MAIN", attachedIds: [] }).added).toEqual([]);
	});
});

describe("windowLabel", () => {
	it("labels the first extra window settings and numbers later ones", () => {
		expect(windowLabel([])).toBe("settings");
		expect(windowLabel(["settings"])).toBe("settings-2");
		expect(windowLabel(["settings", "settings-2"])).toBe("settings-3");
	});
});
