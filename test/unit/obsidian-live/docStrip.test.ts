// @vitest-environment jsdom
/**
 * The composed status-bar strips of the docs shots (spec 008 T4.3, docStrip.ts), run in jsdom.
 *
 * Guard: the 友/橋 strip shots run with the real status bar hidden (`hideStatusBar` defaults to
 * true, page.ts HIDE_STATUS_BAR_CSS). The strip must not match that rule, or it measures 0×0 and
 * the shot fails on every live run.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
	STRIP_CLASS,
	STRIP_ID,
	removeStripSnippet,
	showStripSnippet,
	snapshotSnippet,
} from "../../obsidian-live/docStrip";
import { HIDDEN_STATUS_BAR_SELECTOR, HIDE_STATUS_BAR_CSS } from "../../obsidian-live/page";

/** Indirect eval: the snippet sees only globals, as in the Obsidian window. */
const run = <T>(expression: string): T => (0, eval)(expression) as T;

function mountStatusBar(): HTMLElement {
	const bar = document.createElement("div");
	bar.className = "status-bar";
	bar.setAttribute("style", "background-color: rgb(10, 20, 30); color: rgb(200, 210, 220); font-size: 12px;");
	const item = document.createElement("div");
	item.className = "status-bar-item hashi-status-bar-bridge is-idle";
	item.id = "real-item";
	item.textContent = "橋";
	bar.append(item);
	document.body.append(bar);
	const style = document.createElement("style");
	style.textContent = HIDE_STATUS_BAR_CSS;
	document.head.append(style);
	return bar;
}

afterEach(() => {
	run(removeStripSnippet());
	document.head.innerHTML = "";
	document.body.innerHTML = "";
});

describe("composed status strip", () => {
	it("is not hidden by the hide-status-bar rule while the real status bar is", () => {
		const bar = mountStatusBar();
		run(snapshotSnippet(".hashi-status-bar-bridge", "Idle"));
		expect(run<number>(showStripSnippet())).toBe(1);

		const strip = document.getElementById(STRIP_ID);
		expect(strip).not.toBeNull();
		expect(strip?.classList.contains(STRIP_CLASS)).toBe(true);
		expect(strip?.matches(HIDDEN_STATUS_BAR_SELECTOR)).toBe(false);
		expect(strip?.closest(HIDDEN_STATUS_BAR_SELECTOR)).toBeNull();
		expect(getComputedStyle(strip as HTMLElement).display).not.toBe("none");
		expect(getComputedStyle(bar).display).toBe("none");
	});

	it("takes the real status bar's look and shows each clone with its caption", () => {
		mountStatusBar();
		run(snapshotSnippet(".hashi-status-bar-bridge", "Running", { states: ["is-idle"], set: "is-running" }));
		run(showStripSnippet());

		const strip = document.getElementById(STRIP_ID) as HTMLElement;
		expect(strip.style.backgroundColor).toBe("rgb(10, 20, 30)");
		expect(strip.style.color).toBe("rgb(200, 210, 220)");
		expect(strip.style.fontSize).toBe("12px");
		const clone = strip.querySelector(".hashi-status-bar-bridge");
		expect(clone?.id).toBe("");
		expect(clone?.classList.contains("is-running")).toBe(true);
		expect(clone?.classList.contains("is-idle")).toBe(false);
		expect(strip.textContent).toContain("Running");
	});

	it("removes the strip and the collected clones", () => {
		mountStatusBar();
		run(snapshotSnippet(".hashi-status-bar-bridge", "Idle"));
		run(showStripSnippet());
		run(removeStripSnippet());
		expect(document.getElementById(STRIP_ID)).toBeNull();
		expect(run<number>(showStripSnippet())).toBe(0);
	});
});
