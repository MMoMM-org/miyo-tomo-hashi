// Ported from MMoMM-org/obsidian-manabi test/live/window.ts (MIT). Changes: HASHI_OBSIDIAN_WINDOW size
// (config.ts), the `CdpClient` contract (no per-call timeouts), `setViewport` for fixed-size captures,
// result returned for the run log instead of printed only.
/**
 * Window sizing of the live harness (spec 008, SDD component `window`).
 *
 * Why this file exists: checks and screenshots need the same window size on
 * every run (`HASHI_OBSIDIAN_WINDOW`, default 1280×900; docs shots 1200×800),
 * placed at the top left of the screen's work area so growing it does not push
 * it off screen. Three ways, tried in order until the page reports the size:
 * Electron's `BrowserWindow.setBounds` through `@electron/remote`, CDP
 * `Browser.setWindowBounds`, `window.moveTo` + `resizeTo`. Captures can pin
 * the viewport with a device-metrics override, so a window the screen clamps
 * does not change the image size.
 */
import type { WindowSize } from "./config";
import type { CdpClient } from "./types";
import { lit } from "./page";
import { sleep } from "./wait";

export interface ResizeWay {
	name: string;
	run(): Promise<void>;
}

export interface Bounds {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** A title bar's worth of height may go to the frame or the menu bar. */
const FRAME_SLACK_PX = 40;

/** True when the page's inner size is the wanted one (the height short by a title bar at most). */
export function innerMatches(inner: WindowSize, want: WindowSize): boolean {
	return inner.width === want.width && inner.height <= want.height && inner.height >= want.height - FRAME_SLACK_PX;
}

const nonNegative = (n: number): number => (Number.isFinite(n) && n > 0 ? n : 0);

/**
 * Outer bounds for a window whose content should be `want`: the frame added,
 * at the work area's top left, no larger than the work area; at 0,0 unclamped
 * when the screen is unknown.
 */
export function placeWindow({ want, frame, workArea }: { want: WindowSize; frame: WindowSize; workArea: Bounds | null }): Bounds {
	const width = want.width + nonNegative(frame.width);
	const height = want.height + nonNegative(frame.height);
	if (workArea === null) return { x: 0, y: 0, width, height };
	return { x: workArea.x, y: workArea.y, width: Math.min(width, workArea.width), height: Math.min(height, workArea.height) };
}

export const sizeText = (s: WindowSize): string => `${s.width}x${s.height}`;

export interface ResizeResult {
	/** The way that worked, null when none did. */
	via: string | null;
	inner: WindowSize;
	/** What each failed attempt saw. */
	tried: string[];
}

/**
 * Runs the ways in order until `measure` matches `want`: always at least the
 * first, since it also places the window. When a way fails on a window whose
 * size already matches, it stops there (only the placement failed).
 */
export async function firstWorkingResize(ways: readonly ResizeWay[], measure: () => Promise<WindowSize>, want: WindowSize): Promise<ResizeResult> {
	const tried: string[] = [];
	let inner = await measure();
	for (const way of ways) {
		try {
			await way.run();
			inner = await measure();
			if (innerMatches(inner, want)) return { via: way.name, inner, tried };
			tried.push(`${way.name}: size stayed ${sizeText(inner)}`);
		} catch (e) {
			const why = `${way.name}: ${e instanceof Error ? e.message : String(e)}`;
			inner = await measure();
			if (innerMatches(inner, want)) return { via: `size ok, placement failed (${why})`, inner, tried };
			tried.push(why);
		}
	}
	return { via: null, inner, tried };
}

const settle = () => sleep(300);

/** Leaves fullscreen and maximized, so the bounds can be set. */
const ELECTRON_NORMAL = `(() => {
	const remote = window.require("@electron/remote");
	const w = remote.getCurrentWindow();
	if (w.isFullScreen()) w.setFullScreen(false);
	if (w.isMaximized()) w.unmaximize();
	return true;
})()`;

/** The Electron window's frame (outer minus content) and its screen's work area. */
const ELECTRON_BOUNDS = `(() => {
	const remote = window.require("@electron/remote");
	const w = remote.getCurrentWindow();
	const outer = w.getBounds();
	const content = w.getContentBounds();
	let workArea = null;
	try { workArea = remote.screen.getDisplayMatching(outer).workArea; } catch (e) { workArea = null; }
	return { frame: { width: outer.width - content.width, height: outer.height - content.height }, workArea };
})()`;

/** The three ways for the window behind `cdp`, the one that works on 1.15 first. */
function resizeWays(cdp: CdpClient, want: WindowSize): ResizeWay[] {
	return [
		{
			name: "BrowserWindow.setBounds",
			run: async () => {
				await cdp.evaluate(ELECTRON_NORMAL);
				await settle();
				const state = await cdp.evaluate<{ frame: WindowSize; workArea: Bounds | null }>(ELECTRON_BOUNDS);
				const bounds = placeWindow({ want, ...state });
				await cdp.evaluate(`(() => { const w = window.require("@electron/remote").getCurrentWindow(); w.setBounds(${lit(bounds)}); return true; })()`);
				await settle();
			},
		},
		{
			name: "Browser.setWindowBounds",
			run: async () => {
				const { windowId } = (await cdp.send("Browser.getWindowForTarget", {})) as { windowId: number };
				const area = await cdp.evaluate<Bounds>(`({ x: screen.availLeft || 0, y: screen.availTop || 0, width: screen.availWidth, height: screen.availHeight })`);
				await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
				await cdp.send("Browser.setWindowBounds", { windowId, bounds: placeWindow({ want, frame: { width: 0, height: 0 }, workArea: area }) });
				await settle();
			},
		},
		{
			name: "window.moveTo + resizeTo",
			run: async () => {
				await cdp.evaluate(`(() => { window.moveTo(screen.availLeft || 0, screen.availTop || 0); window.resizeTo(Math.min(${want.width}, screen.availWidth), Math.min(${want.height}, screen.availHeight)); return true; })()`);
				await settle();
			},
		},
	];
}

/** Sizes and places the window behind `cdp`; returns how (for run.log) — a failed sizing is reported, not thrown. */
export async function sizeWindow(cdp: CdpClient, want: WindowSize): Promise<ResizeResult> {
	const measure = () => cdp.evaluate<WindowSize>(`({ width: window.innerWidth, height: window.innerHeight })`);
	const result = await firstWorkingResize(resizeWays(cdp, want), measure, want);
	const tried = result.tried.length > 0 ? `; tried ${result.tried.join(" | ")}` : "";
	// A failed sizing is a run.log line, not a failure (ADR-11 discovery); eslint covers src/ only, so no disable is needed.
	if (result.via === null) console.warn(`[obsidian-live] window: could not size it to ${sizeText(want)}, it is ${sizeText(result.inner)}${tried}`);
	else console.log(`[obsidian-live] window ${sizeText(want)} via ${result.via} (inner ${sizeText(result.inner)})${tried}`);
	return result;
}

/** Pins the viewport of `cdp`'s window to `size` for byte-stable captures (docs shots); `clearViewport` undoes it. */
export async function setViewport(cdp: CdpClient, size: WindowSize): Promise<void> {
	await cdp.send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false });
}

export async function clearViewport(cdp: CdpClient): Promise<void> {
	await cdp.send("Emulation.clearDeviceMetricsOverride", {});
}
