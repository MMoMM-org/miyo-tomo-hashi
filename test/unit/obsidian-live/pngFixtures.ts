/**
 * PNG fixture buffers for the live harness unit tests (spec 008 T2.2).
 *
 * Why this file exists: png.test.ts and theme.test.ts need real PNG bytes with
 * known pixels — every row filter type, RGB and RGBA — to test the decoder and
 * the brightness-based theme verdict without Chromium. Node built-ins only.
 */
import { deflateSync } from "node:zlib";

export type Pixel = readonly [number, number, number, number?];

export interface PngSpec {
	width: number;
	height: number;
	channels?: 3 | 4;
	pixel: (x: number, y: number) => Pixel;
	/** Row filter (0 None … 4 Paeth), per row or for all rows. Default 0. */
	filter?: number | ((y: number) => number);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});

function crc32(bytes: Buffer): number {
	let c = 0xffffffff;
	for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Buffer): Buffer {
	const head = Buffer.alloc(8);
	head.writeUInt32BE(body.length, 0);
	head.write(type, 4, "ascii");
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
	return Buffer.concat([head, body, crc]);
}

const paeth = (a: number, b: number, c: number): number => {
	const p = a + b - c;
	const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Encodes `spec` as a PNG, applying the requested row filters (so the decoder must undo them). */
export function encodePng(spec: PngSpec): Buffer {
	const channels = spec.channels ?? 3;
	const stride = spec.width * channels;
	const rows: Buffer[] = [];
	let prev = Buffer.alloc(stride);
	for (let y = 0; y < spec.height; y++) {
		const raw = Buffer.alloc(stride);
		for (let x = 0; x < spec.width; x++) {
			const [r, g, b, a = 255] = spec.pixel(x, y);
			raw.set(channels === 4 ? [r, g, b, a] : [r, g, b], x * channels);
		}
		const filter = typeof spec.filter === "function" ? spec.filter(y) : (spec.filter ?? 0);
		const out = Buffer.alloc(stride + 1);
		out[0] = filter;
		for (let i = 0; i < stride; i++) {
			const a = i >= channels ? (raw[i - channels] ?? 0) : 0;
			const b = prev[i] ?? 0;
			const c = i >= channels ? (prev[i - channels] ?? 0) : 0;
			const predictor = filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? paeth(a, b, c) : 0;
			out[i + 1] = ((raw[i] ?? 0) - predictor) & 255;
		}
		rows.push(out);
		prev = raw;
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(spec.width, 0);
	ihdr.writeUInt32BE(spec.height, 4);
	ihdr.set([8, channels === 4 ? 6 : 2, 0, 0, 0], 8);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk("IHDR", ihdr),
		chunk("IDAT", deflateSync(Buffer.concat(rows))),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

/** A flat image of one grey level. */
export function solidPng(level: number, width = 40, height = 30): Buffer {
	return encodePng({ width, height, pixel: () => [level, level, level] });
}

/** Obsidian-like captures: a dark (#1e1e1e) and a light (#ffffff) window. */
export const DARK_SHOT = solidPng(30);
export const LIGHT_SHOT = solidPng(255);
/** Mid grey: neither theme (a blank or half-painted capture). */
export const GREY_SHOT = solidPng(125);
