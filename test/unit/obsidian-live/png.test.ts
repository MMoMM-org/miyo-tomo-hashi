// @vitest-environment node
/**
 * PNG reading of the live harness (spec 008 T2.2, SDD component `png`): decode
 * every row filter in RGB and RGBA, reject what Chromium never writes, crop a
 * region, and judge a capture's theme by its mean brightness.
 */
import { describe, expect, it } from "vitest";
import { cropPng, decodePng, IMAGE_THEME, imageThemeMismatch, meanBrightness } from "../../obsidian-live/png";
import { DARK_SHOT, encodePng, GREY_SHOT, LIGHT_SHOT, type Pixel } from "./pngFixtures";

/** A gradient that makes every filter's predictor matter. */
const gradient = (x: number, y: number): Pixel => [(x * 37 + y * 11) & 255, (x * 5 + y * 71) & 255, (x * y * 3) & 255, (x + y * 9) & 255];

describe("decodePng", () => {
	it.each([0, 1, 2, 3, 4])("undoes row filter %i (RGB)", (filter) => {
		const img = decodePng(encodePng({ width: 7, height: 5, pixel: gradient, filter }));
		expect(img).toMatchObject({ width: 7, height: 5, channels: 3 });
		for (const [x, y] of [[0, 0], [6, 4], [3, 2]] as const) {
			const at = (y * 7 + x) * 3;
			expect([...img.pixels.subarray(at, at + 3)]).toEqual(gradient(x, y).slice(0, 3));
		}
	});

	it("undoes mixed filters per row with an alpha channel (RGBA)", () => {
		const img = decodePng(encodePng({ width: 6, height: 5, channels: 4, pixel: gradient, filter: (y) => y % 5 }));
		expect(img.channels).toBe(4);
		const at = (4 * 6 + 5) * 4;
		expect([...img.pixels.subarray(at, at + 4)]).toEqual([...gradient(5, 4)]);
	});

	it("rejects a buffer that is not a PNG", () => {
		expect(() => decodePng(Buffer.from("not a png at all"))).toThrow(/bad signature/);
	});

	it("rejects a bad filter byte and truncated data", () => {
		const bad = encodePng({ width: 2, height: 2, pixel: () => [1, 2, 3], filter: 9 });
		expect(() => decodePng(bad)).toThrow(/Bad PNG filter 9/);
		const png = LIGHT_SHOT;
		// IHDR claims more rows than the data holds.
		const taller = Buffer.from(png);
		taller.writeUInt32BE(400, 8 + 8 + 4);
		expect(() => decodePng(taller)).toThrow(/Truncated PNG data/);
	});

	it("rejects interlaced input", () => {
		const png = Buffer.from(LIGHT_SHOT);
		png[8 + 8 + 12] = 1; // Adam7
		expect(() => decodePng(png)).toThrow(/Unsupported PNG: .*interlace 1/);
	});

	it("rejects 16-bit depth input", () => {
		const png = Buffer.from(LIGHT_SHOT);
		png[8 + 8 + 8] = 16;
		expect(() => decodePng(png)).toThrow(/Unsupported PNG: bit depth 16/);
	});

	it("rejects an IHDR chunk of the wrong length", () => {
		const png = Buffer.from(LIGHT_SHOT);
		png.writeUInt32BE(12, 8); // IHDR is always 13 bytes
		expect(() => decodePng(png)).toThrow(/Bad PNG IHDR length 12 \(want 13\)/);
	});

	it("rejects an unsupported colour type", () => {
		const png = Buffer.from(LIGHT_SHOT);
		png[8 + 8 + 9] = 3; // palette
		expect(() => decodePng(png)).toThrow(/colour type 3/);
	});
});

describe("cropPng", () => {
	const halves = decodePng(encodePng({ width: 20, height: 10, pixel: (x) => (x < 10 ? [0, 0, 0] : [255, 255, 255]) }));

	it("cuts the region's pixels out", () => {
		const right = cropPng(halves, { x: 10, y: 2, width: 10, height: 5 });
		expect(right).toMatchObject({ width: 10, height: 5, channels: 3 });
		expect(meanBrightness(right)).toBe(255);
		expect(meanBrightness(cropPng(halves, { x: 0, y: 0, width: 10, height: 10 }))).toBe(0);
	});

	it("scales CSS px to image px for a high-DPI capture", () => {
		const left = cropPng(halves, { x: 0, y: 0, width: 5, height: 5 }, 2);
		expect(left).toMatchObject({ width: 10, height: 10 });
		expect(meanBrightness(left)).toBe(0);
	});

	it("clamps a region that overhangs the image", () => {
		expect(cropPng(halves, { x: 15, y: 5, width: 50, height: 50 })).toMatchObject({ width: 5, height: 5 });
	});

	it("throws for a region outside the image instead of measuring nothing", () => {
		expect(() => cropPng(halves, { x: 30, y: 0, width: 5, height: 5 })).toThrow(/outside the 20x10 image/);
		expect(() => cropPng(halves, { x: 0, y: 0, width: 0, height: 5 })).toThrow(/outside/);
	});
});

describe("meanBrightness and imageThemeMismatch", () => {
	it("measures flat captures exactly", () => {
		expect(meanBrightness(decodePng(DARK_SHOT))).toBe(30);
		expect(meanBrightness(decodePng(LIGHT_SHOT))).toBe(255);
	});

	it("samples evenly across a striped image (no column aliasing)", () => {
		const stripes = decodePng(encodePng({ width: 200, height: 50, pixel: (x) => (x % 2 === 0 ? [0, 0, 0] : [254, 254, 254]) }));
		expect(meanBrightness(stripes)).toBeCloseTo(127, 0);
	});

	it("accepts a capture on the right side of the threshold", () => {
		expect(imageThemeMismatch(meanBrightness(decodePng(DARK_SHOT)), "dark")).toBeNull();
		expect(imageThemeMismatch(meanBrightness(decodePng(LIGHT_SHOT)), "light")).toBeNull();
	});

	it("names the measured value and the threshold for a wrong or blank capture", () => {
		expect(imageThemeMismatch(meanBrightness(decodePng(LIGHT_SHOT)), "dark")).toBe(`mean brightness 255 is too light for dark (want < ${IMAGE_THEME.darkBelow})`);
		const grey = meanBrightness(decodePng(GREY_SHOT));
		expect(imageThemeMismatch(grey, "dark")).toMatch(/too light/);
		expect(imageThemeMismatch(grey, "light")).toMatch(/too dark for light \(want > 140\)/);
	});
});
