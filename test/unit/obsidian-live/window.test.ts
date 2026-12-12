// @vitest-environment node
/**
 * Window sizing of the live harness (spec 008 T2.2, window.ts): the size check,
 * the placement inside the work area, the resize-way fallback order, and the
 * viewport pin for fixed-size captures.
 */
import { describe, expect, it, vi } from "vitest";
import { firstWorkingResize, innerMatches, placeWindow, setViewport, type ResizeWay } from "../../obsidian-live/window";
import { fakeCdp } from "./fakeCdp";

const want = { width: 1280, height: 900 };

describe("innerMatches / placeWindow", () => {
	it("accepts the exact width and a height short by a title bar at most", () => {
		expect(innerMatches({ width: 1280, height: 900 }, want)).toBe(true);
		expect(innerMatches({ width: 1280, height: 872 }, want)).toBe(true);
		expect(innerMatches({ width: 1280, height: 850 }, want)).toBe(false);
		expect(innerMatches({ width: 1279, height: 900 }, want)).toBe(false);
	});

	it("adds the frame, places at the work area's corner and clamps to it", () => {
		expect(placeWindow({ want, frame: { width: 0, height: 28 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } })).toEqual({ x: 0, y: 25, width: 1280, height: 875 });
		expect(placeWindow({ want, frame: { width: -5, height: Number.NaN }, workArea: null })).toEqual({ x: 0, y: 0, width: 1280, height: 900 });
	});
});

describe("firstWorkingResize", () => {
	it("stops at the first way after which the size matches", async () => {
		let inner = { width: 800, height: 600 };
		const ways: ResizeWay[] = [
			{ name: "a", run: async () => undefined },
			{ name: "b", run: async () => void (inner = want) },
			{ name: "c", run: vi.fn(async () => undefined) },
		];
		const result = await firstWorkingResize(ways, async () => inner, want);
		expect(result).toEqual({ via: "b", inner: want, tried: ["a: size stayed 800x600"] });
		expect(ways[2]?.run).not.toHaveBeenCalled();
	});

	it("keeps a good size when only the placement failed", async () => {
		const result = await firstWorkingResize([{ name: "a", run: async () => Promise.reject(new Error("no remote")) }], async () => want, want);
		expect(result.via).toBe("size ok, placement failed (a: no remote)");
	});

	it("reports every failed way when none works", async () => {
		const result = await firstWorkingResize([{ name: "a", run: async () => Promise.reject(new Error("x")) }, { name: "b", run: async () => undefined }], async () => ({ width: 1, height: 1 }), want);
		expect(result).toEqual({ via: null, inner: { width: 1, height: 1 }, tried: ["a: x", "b: size stayed 1x1"] });
	});
});

describe("setViewport", () => {
	it("pins the device metrics at scale 1", async () => {
		const cdp = fakeCdp("main");
		await setViewport(cdp, { width: 1200, height: 800 });
		expect(cdp.sent).toEqual([{ method: "Emulation.setDeviceMetricsOverride", params: { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false } }]);
	});
});
