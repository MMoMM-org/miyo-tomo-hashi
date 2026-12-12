// Ported from MMoMM-org/obsidian-manabi test/live/png.ts (MIT). Changes: local `Theme` type (manabi's
// mockups.ts is not ported), `cropPng` for region checks, row-stride validation of the crop.
/**
 * Dependency-free PNG reading for the live harness (spec 008, SDD component `png`, PRD F5 AC2).
 *
 * Why this file exists: a DOM theme probe can pass while the compositor still
 * paints the other theme, so a review shot is only kept once its pixels show
 * the requested theme. The PNG Chromium returns (`Page.captureScreenshot`:
 * 8-bit RGB/RGBA, not interlaced) is decoded with Node's zlib only, and its
 * mean brightness — of the whole image or of a cropped region — decides.
 */
import { inflateSync } from "node:zlib";
import type { Rect } from "./types";

export type Theme = "light" | "dark";

export interface DecodedPng {
	width: number;
	height: number;
	/** 3 (RGB) or 4 (RGBA). */
	channels: 3 | 4;
	/** Unfiltered rows, `channels` bytes per pixel. */
	pixels: Buffer;
}

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Mean brightness (0–255) a capture must stay under for dark and above for light. */
export const IMAGE_THEME = { darkBelow: 110, lightAbove: 140 } as const;

interface Header {
	width: number;
	height: number;
	channels: 3 | 4;
}

function readChunks(png: Buffer): { header: Header; data: Buffer } {
	if (png.length < 8 || !png.subarray(0, 8).equals(SIGNATURE)) throw new Error("Not a PNG (bad signature)");
	let header: Header | null = null;
	const data: Buffer[] = [];
	for (let p = 8; p + 8 <= png.length; ) {
		const length = png.readUInt32BE(p);
		const type = png.toString("ascii", p + 4, p + 8);
		const body = png.subarray(p + 8, p + 8 + length);
		if (type === "IHDR") header = readHeader(body);
		else if (type === "IDAT") data.push(body);
		else if (type === "IEND") break;
		p += 12 + length;
	}
	if (header === null) throw new Error("Not a PNG (no IHDR chunk)");
	return { header, data: Buffer.concat(data) };
}

/** IHDR's fixed body length (PNG spec 11.2.2). */
const IHDR_LENGTH = 13;

function readHeader(ihdr: Buffer): Header {
	if (ihdr.length !== IHDR_LENGTH) throw new Error(`Bad PNG IHDR length ${ihdr.length} (want ${IHDR_LENGTH})`);
	const [depth, colour, interlace] = [ihdr[8], ihdr[9], ihdr[12]];
	if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace !== 0) {
		throw new Error(`Unsupported PNG: bit depth ${String(depth)}, colour type ${String(colour)}, interlace ${String(interlace)} (want 8-bit RGB/RGBA, not interlaced)`);
	}
	return { width: ihdr.readUInt32BE(0), height: ihdr.readUInt32BE(4), channels: colour === 6 ? 4 : 3 };
}

const paeth = (a: number, b: number, c: number): number => {
	const p = a + b - c;
	const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Undoes one row's filter in place (`row` holds the filtered bytes, `prev` the previous unfiltered row). */
function unfilterRow(filter: number, row: Buffer, prev: Buffer, bpp: number): void {
	for (let x = 0; x < row.length; x++) {
		const a = x >= bpp ? (row[x - bpp] ?? 0) : 0;
		const b = prev[x] ?? 0;
		const c = x >= bpp ? (prev[x - bpp] ?? 0) : 0;
		const predictor = filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? paeth(a, b, c) : 0;
		row[x] = ((row[x] ?? 0) + predictor) & 255;
	}
}

export function decodePng(png: Buffer): DecodedPng {
	const { header, data } = readChunks(png);
	const { width, height, channels } = header;
	const raw = inflateSync(data);
	const stride = width * channels;
	const expected = height * (stride + 1);
	if (raw.length < expected) throw new Error(`Truncated PNG data: ${raw.length} of ${expected} bytes`);
	const pixels = Buffer.alloc(stride * height);
	let prev = Buffer.alloc(stride);
	for (let y = 0; y < height; y++) {
		const start = y * (stride + 1);
		const row = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
		const filter = raw[start] ?? 0;
		if (filter > 4) throw new Error(`Bad PNG filter ${filter} in row ${y}`);
		unfilterRow(filter, row, prev, channels);
		row.copy(pixels, y * stride);
		prev = row;
	}
	return { width, height, channels, pixels };
}

/**
 * The part of `img` inside `rect` (image pixels; CSS px times `scale` for a
 * high-DPI capture), clamped to the image. Throws when nothing of the rect lies
 * inside the image — a region check must never silently measure nothing.
 */
export function cropPng(img: DecodedPng, rect: Rect, scale = 1): DecodedPng {
	const x0 = Math.max(0, Math.floor(rect.x * scale));
	const y0 = Math.max(0, Math.floor(rect.y * scale));
	const x1 = Math.min(img.width, Math.ceil((rect.x + rect.width) * scale));
	const y1 = Math.min(img.height, Math.ceil((rect.y + rect.height) * scale));
	if (x1 <= x0 || y1 <= y0) {
		throw new Error(`Region ${JSON.stringify(rect)} (scale ${scale}) lies outside the ${img.width}x${img.height} image`);
	}
	const width = x1 - x0;
	const height = y1 - y0;
	const stride = img.width * img.channels;
	const outStride = width * img.channels;
	const pixels = Buffer.alloc(outStride * height);
	for (let y = 0; y < height; y++) {
		const from = (y0 + y) * stride + x0 * img.channels;
		img.pixels.copy(pixels, y * outStride, from, from + outStride);
	}
	return { width, height, channels: img.channels, pixels };
}

/**
 * Mean of (R + G + B) / 3 over a grid of about `samples` pixels, 0–255:
 * columns and rows spread evenly over the image and centred in their cells,
 * so a flat index step cannot alias with the width and sample a few columns only.
 */
export function meanBrightness(img: DecodedPng, samples = 20_000): number {
	const { width, height } = img;
	if (width === 0 || height === 0) return 0;
	const cols = Math.min(width, Math.max(1, Math.round(Math.sqrt((samples * width) / height))));
	const rows = Math.min(height, Math.max(1, Math.ceil(samples / cols)));
	let sum = 0;
	for (let j = 0; j < rows; j++) {
		const y = Math.floor(((j + 0.5) * height) / rows);
		for (let i = 0; i < cols; i++) {
			const at = (y * width + Math.floor(((i + 0.5) * width) / cols)) * img.channels;
			sum += ((img.pixels[at] ?? 0) + (img.pixels[at + 1] ?? 0) + (img.pixels[at + 2] ?? 0)) / 3;
		}
	}
	return sum / (rows * cols);
}

/** Why an image of mean brightness `mean` does not show `theme`, or null when it does. */
export function imageThemeMismatch(mean: number, theme: Theme): string | null {
	const shown = Math.round(mean);
	if (theme === "dark") return mean < IMAGE_THEME.darkBelow ? null : `mean brightness ${shown} is too light for dark (want < ${IMAGE_THEME.darkBelow})`;
	return mean > IMAGE_THEME.lightAbove ? null : `mean brightness ${shown} is too dark for light (want > ${IMAGE_THEME.lightAbove})`;
}
