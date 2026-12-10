/**
 * In-page snippets that compose the docs' status-bar strips (spec 008 T4.3, SDD ADR-9).
 *
 * Why this file exists: the 友 and 橋 strip shots show clones of Hashi's status-bar items side by
 * side with captions, in a box of their own while the real status bar is hidden (docs shots default
 * to `hideStatusBar`, page.ts HIDE_STATUS_BAR_CSS). The box therefore must not carry the
 * `.status-bar` class — it takes the real bar's look from its computed style instead. Pure strings,
 * so the unit tests run them in jsdom (docScenes.ts imports the driver and stays type-check only).
 */
import { lit } from "./page";

/** Id and class of the composed strip; neither matches page.ts HIDDEN_STATUS_BAR_SELECTOR. */
export const STRIP_ID = "hashi-doc-strip";
export const STRIP_CLASS = "hashi-doc-strip";
const STRIP_GLOBAL = "__hashiDocStrip";

/** Status-bar look copied from the real (hidden) `.status-bar`; computed values exist under display:none. */
const STATUS_BAR_LOOK = ["background-color", "color", "font-family", "font-size", "font-weight", "line-height"] as const;

/** Fallback look from Obsidian's variables, for a window without a status bar. */
const STRIP_STYLE =
	"position: fixed; left: 40px; top: 40px; right: auto; bottom: auto; display: flex; gap: 28px; align-items: center; " +
	"padding: 8px 16px; border: 1px solid var(--background-modifier-border); border-radius: 6px; z-index: 1000; " +
	"background-color: var(--status-bar-background); color: var(--status-bar-text-color); font-size: var(--status-bar-font-size);";

/**
 * Clones the status-bar item `selector` into the strip's list with `caption`. `stage` swaps the clone's
 * state class (staged 友 states); without it the clone shows the item's real state. Returns its class list.
 */
export function snapshotSnippet(selector: string, caption: string, stage?: { states: readonly string[]; set: string }): string {
	return `(() => {
		const el = document.querySelector(${lit(selector)});
		if (!el) return null;
		const clone = el.cloneNode(true);
		clone.removeAttribute("id");
		${stage === undefined ? "" : `for (const c of ${lit(stage.states)}) clone.classList.remove(c); clone.classList.add(${lit(stage.set)});`}
		(window.${STRIP_GLOBAL} = window.${STRIP_GLOBAL} || []).push({ clone, caption: ${lit(caption)} });
		return [...clone.classList];
	})()`;
}

/** Shows the collected clones side by side with their captions in one strip (status-bar look, top left). */
export function showStripSnippet(): string {
	return `(() => {
		const items = window.${STRIP_GLOBAL} || [];
		document.getElementById(${lit(STRIP_ID)})?.remove();
		const strip = document.createElement("div");
		strip.id = ${lit(STRIP_ID)};
		strip.className = ${lit(STRIP_CLASS)};
		strip.setAttribute("style", ${lit(STRIP_STYLE)});
		const bar = document.querySelector(".status-bar");
		if (bar) {
			const look = getComputedStyle(bar);
			for (const prop of ${lit(STATUS_BAR_LOOK)}) {
				const value = look.getPropertyValue(prop);
				if (value) strip.style.setProperty(prop, value);
			}
		}
		for (const { clone, caption } of items) {
			const cell = document.createElement("div");
			cell.setAttribute("style", "display: flex; gap: 8px; align-items: center;");
			const label = document.createElement("span");
			label.textContent = caption;
			cell.append(clone, label);
			strip.append(cell);
		}
		document.body.append(strip);
		return items.length;
	})()`;
}

export function removeStripSnippet(): string {
	return `(() => { document.getElementById(${lit(STRIP_ID)})?.remove(); delete window.${STRIP_GLOBAL}; return true; })()`;
}
