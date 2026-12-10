// @vitest-environment node
/**
 * Real input of the live harness (spec 008 T2.2, input.ts) against a fake CDP
 * target: click/key/text events as Chromium expects them, a mouse drag with the
 * button held, and the bounded drag retry — stops after 3 attempts and reports
 * the way used (PRD Edge Cases: drag is timing-sensitive, retried a bounded
 * number of times, reported if flaky).
 */
import { describe, expect, it, vi, type Mock } from "vitest";
import { boundedDrag, clickAt, DRAG_ATTEMPTS, ENTER, insertText, MODIFIER, mouseDrag, pressKey, type DragWay } from "../../obsidian-live/input";
import { fakeCdp } from "./fakeCdp";

describe("click, keys and text", () => {
	it("clicks with move, press and release at the point", async () => {
		const cdp = fakeCdp("main");
		await clickAt(cdp, { x: 5, y: 7 });
		expect(cdp.commands("Input.dispatchMouseEvent")).toEqual([
			{ type: "mouseMoved", x: 5, y: 7, modifiers: 0, button: "none", buttons: 0, clickCount: 0 },
			{ type: "mousePressed", x: 5, y: 7, modifiers: 0, button: "left", buttons: 1, clickCount: 1 },
			{ type: "mouseReleased", x: 5, y: 7, modifiers: 0, button: "left", buttons: 0, clickCount: 1 },
		]);
	});

	it("sends a plain key with its text and a shortcut as rawKeyDown without text", async () => {
		const cdp = fakeCdp("main");
		await pressKey(cdp, ENTER);
		await pressKey(cdp, { key: "a", code: "KeyA", keyCode: 65, text: "a", modifiers: MODIFIER.meta });
		expect(cdp.commands("Input.dispatchKeyEvent").map((p) => (p as { type: string; text?: string }).type + ":" + String((p as { text?: string }).text))).toEqual([
			"keyDown:\r",
			"keyUp:undefined",
			"rawKeyDown:undefined",
			"keyUp:undefined",
		]);
	});

	it("inserts text through Input.insertText", async () => {
		const cdp = fakeCdp("settings");
		await insertText(cdp, "23999");
		expect(cdp.sent).toEqual([{ method: "Input.insertText", params: { text: "23999" } }]);
	});
});

describe("mouseDrag", () => {
	it("holds the button through every intermediate move", async () => {
		const cdp = fakeCdp("main");
		await mouseDrag(cdp, { x: 0, y: 0 }, { x: 0, y: 30 }, { steps: 3, holdMs: 0 });
		const events = cdp.commands("Input.dispatchMouseEvent") as { type: string; y: number; buttons: number }[];
		expect(events.map((e) => `${e.type}@${e.y}/${e.buttons}`)).toEqual(["mouseMoved@0/0", "mousePressed@0/1", "mouseMoved@10/1", "mouseMoved@20/1", "mouseMoved@30/1", "mouseReleased@30/0"]);
	});
});

describe("boundedDrag", () => {
	const way = (name: string, run: () => Promise<void> = async () => undefined): DragWay & { run: Mock<() => Promise<void>> } => ({ name, run: vi.fn(run) });

	it("reports the first way when it verifies", async () => {
		const a = way("mouse");
		const b = way("html5");
		await expect(boundedDrag([a, b], async () => true)).resolves.toEqual({ ok: true, via: "mouse", attempts: 1, tried: [] });
		expect(b.run).not.toHaveBeenCalled();
	});

	it("moves on to the next way and reports which one worked", async () => {
		let verifications = 0;
		const outcome = await boundedDrag([way("mouse"), way("mouse-slow"), way("html5")], async () => ++verifications === 2);
		expect(outcome).toEqual({ ok: true, via: "mouse-slow", attempts: 2, tried: ["mouse: order unchanged"] });
	});

	it("stops after 3 attempts and reports every failed one", async () => {
		const ways = [way("mouse"), way("mouse-slow", async () => Promise.reject(new Error("no handle"))), way("html5"), way("never")];
		const verify = vi.fn(async () => false);
		const outcome = await boundedDrag(ways, verify);
		expect(DRAG_ATTEMPTS).toBe(3);
		expect(outcome).toEqual({ ok: false, via: null, attempts: 3, tried: ["mouse: order unchanged", "mouse-slow: no handle", "html5: order unchanged"] });
		expect(ways[3]?.run).not.toHaveBeenCalled();
		expect(verify).toHaveBeenCalledTimes(2); // a throwing way is not verified
	});

	it("repeats the last way when there are fewer ways than attempts", async () => {
		const only = way("mouse");
		const outcome = await boundedDrag([only], async () => false);
		expect(only.run).toHaveBeenCalledTimes(3);
		expect(outcome.tried).toHaveLength(3);
	});

	it("drives the fake CDP target with real mouse events on every attempt", async () => {
		const cdp = fakeCdp("settings");
		const ways: DragWay[] = [{ name: "mouse", run: () => mouseDrag(cdp, { x: 1, y: 1 }, { x: 1, y: 9 }, { steps: 2, holdMs: 0 }) }];
		const outcome = await boundedDrag(ways, async () => false);
		expect(outcome.attempts).toBe(3);
		expect(cdp.commands("Input.dispatchMouseEvent").filter((e) => (e as { type: string }).type === "mousePressed")).toHaveLength(3);
	});

	it("refuses an empty list of ways", async () => {
		await expect(boundedDrag([], async () => true)).rejects.toThrow(/at least one/);
	});
});
