// Ported in part from MMoMM-org/obsidian-manabi test/live/driver.ts (MIT): the mouse/key helpers and
// modifier constants. Changes: free functions over one CDP target (the driver picks main vs settings
// window), insertText over `send`, drag ways with a bounded retry wrapper (new; ADR-11 drag mechanism).
/**
 * Real input for the live harness (spec 008 T2.2, SDD component `driver`).
 *
 * Why this file exists: checks act like a user — `Input.dispatchMouseEvent`,
 * `Input.dispatchKeyEvent`, `Input.insertText` — on ONE CDP target; which
 * target (main window or the settings window) is the driver's decision. The
 * list drag mechanism is unknown until the host discovery run (ADR-11) and
 * drag-and-drop is timing-sensitive (PRD Edge Cases), so `boundedDrag` tries
 * named drag ways, verifies after each, stops after 3 attempts and reports
 * which way worked (or every way tried). Only the `CdpClient` contract is used,
 * so all of it runs against a fake in the unit tests.
 */
import type { CdpClient } from "./types";
import { sleep } from "./wait";

export interface Point {
	x: number;
	y: number;
}

/** CDP modifier bits. */
export const MODIFIER = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;

/** Mod = Cmd on macOS, Ctrl elsewhere (Obsidian's `Mod`). */
export const MOD = process.platform === "darwin" ? MODIFIER.meta : MODIFIER.ctrl;

export interface Key {
	key: string;
	code: string;
	keyCode: number;
	text?: string;
	modifiers?: number;
}

export const ENTER: Key = { key: "Enter", code: "Enter", keyCode: 13, text: "\r" };
export const TAB: Key = { key: "Tab", code: "Tab", keyCode: 9 };
export const ESCAPE: Key = { key: "Escape", code: "Escape", keyCode: 27 };
export const BACKSPACE: Key = { key: "Backspace", code: "Backspace", keyCode: 8 };

type MouseType = "mouseMoved" | "mousePressed" | "mouseReleased";

export async function mouse(cdp: CdpClient, type: MouseType, at: Point, modifiers = 0, held = false): Promise<void> {
	await cdp.send("Input.dispatchMouseEvent", {
		type,
		x: at.x,
		y: at.y,
		modifiers,
		button: type === "mouseMoved" && !held ? "none" : "left",
		buttons: type === "mousePressed" || held ? 1 : 0,
		clickCount: type === "mouseMoved" ? 0 : 1,
	});
}

/** Move, press, release at `at` — a real click in that target's window. */
export async function clickAt(cdp: CdpClient, at: Point, modifiers = 0): Promise<void> {
	await mouse(cdp, "mouseMoved", at, modifiers);
	await mouse(cdp, "mousePressed", at, modifiers);
	await mouse(cdp, "mouseReleased", at, modifiers);
}

/** keyDown + keyUp; with Ctrl/Meta/Alt a shortcut (`rawKeyDown`, no text), as Chromium sends them. */
export async function pressKey(cdp: CdpClient, key: Key): Promise<void> {
	const base = { key: key.key, code: key.code, windowsVirtualKeyCode: key.keyCode };
	const modifiers = key.modifiers ?? 0;
	const shortcut = (modifiers & (MODIFIER.alt | MODIFIER.ctrl | MODIFIER.meta)) !== 0;
	const down = shortcut ? { type: "rawKeyDown" } : { type: "keyDown", ...(key.text === undefined ? {} : { text: key.text }) };
	await cdp.send("Input.dispatchKeyEvent", { ...down, ...base, modifiers });
	await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base, modifiers });
}

/** Commits text into the focused element of that target's page, as typed. */
export async function insertText(cdp: CdpClient, text: string): Promise<void> {
	await cdp.send("Input.insertText", { text });
}

export interface MouseDragOptions {
	/** Intermediate mouse moves between press and release. */
	steps: number;
	/** Pause after the press and before the release (some sortables start on a hold). */
	holdMs: number;
}

/** Press at `from`, move in `steps` to `to` with the button held, release there. */
export async function mouseDrag(cdp: CdpClient, from: Point, to: Point, options: MouseDragOptions): Promise<void> {
	await mouse(cdp, "mouseMoved", from);
	await mouse(cdp, "mousePressed", from);
	await sleep(options.holdMs);
	for (let i = 1; i <= options.steps; i++) {
		const t = i / options.steps;
		await mouse(cdp, "mouseMoved", { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }, 0, true);
	}
	await sleep(options.holdMs);
	await mouse(cdp, "mouseReleased", to);
}

/** One drag mechanism: locates its own points each time (the layout may change after a failed try). */
export interface DragWay {
	name: string;
	/** Runs the drag; may return a note (e.g. the points used) that a failed attempt's `tried` entry carries. */
	run(): Promise<void | string>;
}

export const DRAG_ATTEMPTS = 3;

export interface DragOutcome {
	ok: boolean;
	/** The way whose attempt verified, null when none did. */
	via: string | null;
	attempts: number;
	/** "<way>: <why>" per failed attempt — the flakiness report (PRD Edge Cases). */
	tried: string[];
}

/**
 * Runs drag ways in order — attempt n uses way n, the last way repeating when
 * there are fewer ways than attempts — and checks `verify` after each; stops at
 * the first verified attempt or after `maxAttempts` (default 3). Never throws
 * for a failed way: the caller decides what an unverified drag means.
 */
export async function boundedDrag(ways: readonly DragWay[], verify: () => Promise<boolean>, maxAttempts = DRAG_ATTEMPTS): Promise<DragOutcome> {
	if (ways.length === 0) throw new Error("boundedDrag needs at least one drag way");
	const tried: string[] = [];
	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		const way = ways[Math.min(attempt - 1, ways.length - 1)] as DragWay;
		try {
			const note = await way.run();
			if (await verify()) return { ok: true, via: way.name, attempts: attempt, tried };
			tried.push(`${way.name}: order unchanged${typeof note === "string" ? ` (${note})` : ""}`);
		} catch (err) {
			tried.push(`${way.name}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
	return { ok: false, via: null, attempts: maxAttempts, tried };
}
