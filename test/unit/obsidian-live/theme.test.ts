// @vitest-environment node
// Ported in part from MMoMM-org/obsidian-manabi test/live-unit/theme.test.ts (MIT). Changes: DOM probe is
// the per-document theme list of page.ts, verifiedShot reports instead of throwing, fixture PNG buffers.
/**
 * Theme switching and verification of the live harness (spec 008 T2.2, SDD
 * component `theme`, PRD F5 AC2): the DOM verdict over every reachable
 * document, the settle/re-apply steps, and the pixel verdict of a capture
 * with up to 3 retakes before it is reported instead of saved.
 */
import { describe, expect, it, vi } from "vitest";
import {
	applyThemeSnippet,
	domThemeMismatch,
	nextThemeStep,
	SHOT_RETAKES,
	THEME_WAIT,
	verifiedShot,
	type ThemeWait,
} from "../../obsidian-live/theme";
import { DARK_SHOT, GREY_SHOT, LIGHT_SHOT } from "./pngFixtures";

describe("applyThemeSnippet", () => {
	type Global = typeof globalThis & { app?: unknown };
	const g = globalThis as Global;

	it("switches through app.changeTheme with Obsidian's theme ids", () => {
		const calls: string[] = [];
		g.app = { changeTheme: (id: string) => calls.push(id) };
		try {
			expect((0, eval)(applyThemeSnippet("dark"))).toBe("app.changeTheme");
			expect((0, eval)(applyThemeSnippet("light"))).toBe("app.changeTheme");
			expect(calls).toEqual(["obsidian", "moonstone"]);
		} finally {
			delete g.app;
		}
	});

	it("reports null when no theme API is there", () => {
		expect((0, eval)(applyThemeSnippet("dark"))).toBeNull();
	});
});

describe("domThemeMismatch", () => {
	it("accepts when every reachable document shows the theme", () => {
		expect(domThemeMismatch([{ mainDocument: true, theme: "dark" }, { mainDocument: false, theme: "dark" }], "dark")).toBeNull();
	});

	it("names the document that lags (the settings window keeps its own body class)", () => {
		expect(domThemeMismatch([{ mainDocument: true, theme: "dark" }, { mainDocument: false, theme: "light" }], "dark")).toBe("settings/other window shows light, want dark");
		expect(domThemeMismatch([{ mainDocument: true, theme: "" }], "light")).toBe("main window shows no theme class, want light");
	});

	it("rejects an empty probe (no document reached)", () => {
		expect(domThemeMismatch([], "light")).toMatch(/no document/);
	});
});

describe("nextThemeStep", () => {
	const start: ThemeWait = { streak: 0, matchedOnce: false, reapplied: false };

	it("is done after two matching probes in a row", () => {
		const one = nextThemeStep(start, true, 100);
		expect(one.action).toBe("wait");
		expect(nextThemeStep(one.state, true, 250).action).toBe("done");
	});

	it("re-applies once when the theme flips back after matching", () => {
		const matched = nextThemeStep(start, true, 100).state;
		const flipped = nextThemeStep(matched, false, 250);
		expect(flipped).toEqual({ action: "reapply", state: { streak: 0, matchedOnce: true, reapplied: true } });
		expect(nextThemeStep(flipped.state, false, 400).action).toBe("wait");
	});

	it("re-applies once when it never matched by half the budget", () => {
		expect(nextThemeStep(start, false, 100).action).toBe("wait");
		expect(nextThemeStep(start, false, THEME_WAIT.timeoutMs / 2).action).toBe("reapply");
	});

	it("gives up when the budget is spent", () => {
		expect(nextThemeStep({ ...start, reapplied: true }, false, THEME_WAIT.timeoutMs).action).toBe("fail");
		expect(nextThemeStep({ streak: 1, matchedOnce: true, reapplied: true }, true, THEME_WAIT.timeoutMs).action).toBe("done");
	});
});

describe("verifiedShot (brightness verdict, up to 3 retakes)", () => {
	const steps = (shots: Buffer[]) => {
		let i = 0;
		return {
			prepare: vi.fn(async () => undefined),
			take: vi.fn(async () => shots[Math.min(i++, shots.length - 1)] ?? GREY_SHOT),
			retry: vi.fn(async () => undefined),
		};
	};

	it("keeps a first capture that shows the theme", async () => {
		const s = steps([DARK_SHOT]);
		const shot = await verifiedShot("dark", s);
		expect(shot).toMatchObject({ ok: true, attempt: 1, brightness: 30 });
		expect(shot.ok && shot.png).toBe(DARK_SHOT);
		expect(s.retry).not.toHaveBeenCalled();
	});

	it("retakes a wrong-theme capture and keeps the first right one", async () => {
		const s = steps([LIGHT_SHOT, GREY_SHOT, DARK_SHOT]);
		await expect(verifiedShot("dark", s)).resolves.toMatchObject({ ok: true, attempt: 3 });
		expect(s.retry).toHaveBeenCalledTimes(2);
		expect(s.prepare).toHaveBeenCalledTimes(3);
	});

	it("reports after the first take plus 3 retakes instead of saving a wrong image", async () => {
		const s = steps([LIGHT_SHOT]);
		const shot = await verifiedShot("dark", s);
		expect(SHOT_RETAKES).toBe(3);
		expect(s.take).toHaveBeenCalledTimes(1 + SHOT_RETAKES);
		expect(shot).toEqual({ ok: false, attempts: 4, reasons: Array(4).fill("mean brightness 255 is too light for dark (want < 110)") });
	});

	it("counts an undecodable or failed capture as a wrong attempt", async () => {
		let n = 0;
		const s = {
			prepare: async () => undefined,
			retry: async () => undefined,
			take: async () => {
				n++;
				if (n === 1) return Buffer.from("blank");
				if (n === 2) throw new Error("target closed");
				return LIGHT_SHOT;
			},
		};
		const shot = await verifiedShot("light", s);
		expect(shot).toMatchObject({ ok: true, attempt: 3 });
	});

	it("reports a light request on a dark capture", async () => {
		const shot = await verifiedShot("light", steps([DARK_SHOT]), 0);
		expect(shot).toEqual({ ok: false, attempts: 1, reasons: ["mean brightness 30 is too dark for light (want > 140)"] });
	});

	it("rejects an unknown theme without taking a capture (nothing to verify against)", async () => {
		const s = steps([DARK_SHOT]);
		const shot = await verifiedShot("unknown", s);
		expect(shot).toEqual({ ok: false, attempts: 0, reasons: ["theme unknown: the DOM theme probe found no main document theme"] });
		expect(s.prepare).not.toHaveBeenCalled();
		expect(s.take).not.toHaveBeenCalled();
	});
});
