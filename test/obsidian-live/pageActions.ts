// Ported in part from MMoMM-org/obsidian-manabi test/live/page.ts (MIT): `centerOfSnippet`,
// `clickSettingRowSnippet` and the capture-mark snippets. Changes: Hashi locators (setting-row parts,
// list add/entry/drag handle, modal buttons and input, picker items, nav items, search hits), each
// result names the document it found the element in, clipboard and HTML5-drag fallbacks, UI reset.
/**
 * In-page ACTION locators of the Obsidian live harness (spec 008 T2.2, SDD components `page`/`driver`).
 *
 * Why this file exists: page.ts reads what a user sees; this module finds where
 * a user would click. Each builder returns one self-contained expression (all
 * arguments embedded with `lit`, never spliced as code) that scrolls the target
 * into view and yields its centre and rect in CSS px of ITS OWN window plus
 * `mainDocument` — whether it lives in the document of the target the snippet
 * ran in. driver.ts evaluates them in the main target (they reach the settings
 * window through page.ts's DOCUMENTS) and dispatches the real `Input.*` events
 * to the main target or, when `mainDocument` is false, to the settings
 * window's own target (CDP input to the main target never reaches another
 * window — SDD Implementation Gotchas). Missing elements yield null.
 *
 * Kept apart from page.ts (already ~700 lines) along the read/act seam; the
 * shared prelude comes from page.ts's `sync`. jsdom-tested in
 * test/unit/obsidian-live/pageActions.test.ts.
 */
import type { PluginSettings } from "../../src/types/index";
import { lit, SEARCH_HITS, SEARCH_INPUT, sync } from "./page";
import type { Rect } from "./types";
import { PLUGIN_ID } from "./vault";

/** Where to click: centre and rect in CSS px of the element's own window. */
export interface ActionPoint {
	x: number;
	y: number;
	rect: Rect;
	/** Whether the element is in the document of the target the snippet ran in (else: the settings window). */
	mainDocument: boolean;
	/** Which locator matched (ADR-11 fallbacks are named, e.g. a drag handle vs the entry itself). */
	via: string;
	/** Only when the snippet was asked for it (`hitTest: true`). */
	hit?: HitTest;
}

/** What a click at the point would reach (toggleActions: a click without effect explains itself). */
export interface HitTest {
	/** The centre lies inside the element's window. */
	inViewport: boolean;
	/** The element at the centre is the target or inside it; null where the document cannot hit-test. */
	hits: boolean | null;
	/** That element as "tag.firstClass" (null: none, or no hit test). */
	at: string | null;
	/** Inner size of the element's window, "WxH". */
	viewport: string | null;
	/** `document.visibilityState` and `document.hasFocus()` of the element's document. */
	visibility: string | null;
	focused: boolean | null;
}

/** How a point snippet measures: `scroll: false` reads the element where it is (no scrollIntoView); `hitTest` adds {@link HitTest}. */
export interface PointOptions {
	scroll?: boolean;
	hitTest?: boolean;
}

/** Point helpers shared by every action snippet. */
const ACTIONS = String.raw`
	const __point = (el, via) => {
		if (!el || !__shown(el)) return null;
		if (__scroll && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center", inline: "nearest" });
		const r = el.getBoundingClientRect();
		if (!(r.width > 0 && r.height > 0)) return null;
		const out = { x: r.left + r.width / 2, y: r.top + r.height / 2, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, mainDocument: el.ownerDocument === document, via };
		if (__hitTest) {
			const doc = el.ownerDocument, w = __win(el);
			const vw = w.innerWidth || 0, vh = w.innerHeight || 0;
			const canHit = typeof doc.elementFromPoint === "function";
			const at = canHit ? doc.elementFromPoint(out.x, out.y) : null;
			const name = (e) => e.tagName.toLowerCase() + (__cls(e)[0] ? "." + __cls(e)[0] : "");
			out.hit = {
				inViewport: out.x >= 0 && out.y >= 0 && out.x < vw && out.y < vh,
				hits: canHit ? !!at && (at === el || el.contains(at)) : null,
				at: at ? name(at) : null,
				viewport: vw > 0 && vh > 0 ? vw + "x" + vh : null,
				visibility: doc.visibilityState || null,
				focused: typeof doc.hasFocus === "function" ? doc.hasFocus() : null,
			};
		}
		return out;
	};
	// A button by visible text or aria-label (icon buttons), shown only.
	const __button = (root, label) => root ? [...root.querySelectorAll("button, [role=button], .clickable-icon")].find((b) => __shown(b) && (__text(b) === label || b.getAttribute("aria-label") === label)) || null : null;
	// The list entry element: a named .setting-item in the list group, else a child whose text is the entry.
	const __listEntry = (introName, entry) => {
		const intro = __findRow(introName);
		const located = intro ? __listGroup(intro) : null;
		if (!located) return null;
		const rows = [...located.list.querySelectorAll(".setting-item")].filter((r) => r !== intro && !__isHeading(r));
		const named = rows.find((r) => __rowName(r) === entry);
		if (named) return named;
		const box = [...located.list.children].find((el) => el.classList.contains("setting-items")) || located.list;
		return [...box.children].find((el) => __shown(el) && (__text(el.querySelector(".setting-item-name")) || __visibleText(el)) === entry) || null;
	};
	// Open dialogs (settings excluded), topmost last; filtered by title when one is given.
	const __dialogs = (title) => __all(".modal-container .modal, .modal-container .prompt").filter((m) => !m.classList.contains("mod-settings") && __shown(m)).filter((m) => title === null || __text(m.querySelector(".modal-title")) === title || __text(m.querySelector(".modal-content h1, .modal-content h2, .modal-content h3")) === title);
	// Focuses an input in its own window and selects its text, so typed text replaces it.
	const __focusSelect = (input) => {
		if (!input || !__shown(input)) return null;
		input.focus();
		if (typeof input.select === "function") input.select();
		return { mainDocument: input.ownerDocument === document, value: input.value };
	};
`;

/** `scroll: false` measures the element where it is (no scrollIntoView) — for a second point read after a first one scrolled. */
function action(body: string, { scroll = true, hitTest = false }: PointOptions = {}): string {
	return sync(`const __scroll = ${scroll ? "true" : "false"};\nconst __hitTest = ${hitTest ? "true" : "false"};\n${ACTIONS}\n${body}`);
}

/** The part of a Hashi setting row to act on. */
export type RowPart =
	| { kind: "row" }
	| { kind: "toggle" }
	| { kind: "input" }
	| { kind: "dropdown" }
	/** A row button by visible text or aria-label (Connect, Copy, Regenerate). */
	| { kind: "button"; label: string };

/** Click point of a part of the visible Hashi setting row `name`, or null. */
export function rowPartPointSnippet(name: string, part: RowPart, options: PointOptions = {}): string {
	return action(`const row = __findRow(${lit(name)});
	if (!row) return null;
	const part = ${lit(part)};
	const ctl = row.querySelector(".setting-item-control") || row;
	if (part.kind === "row") return __point(row, "row");
	if (part.kind === "toggle") return __point(ctl.querySelector(".checkbox-container"), "checkbox-container");
	if (part.kind === "input") return __point(ctl.querySelector("input:not([type=checkbox]), textarea"), "input");
	if (part.kind === "dropdown") return __point(ctl.querySelector("select"), "select");
	if (part.kind === "button") return __point(__button(ctl, part.label) || __button(row, part.label), "button");
	return null;`, options);
}

/** Focuses the text/number input of row `name` and selects its text; null when the row has none. */
export function focusRowInputSnippet(name: string): string {
	return action(`const row = __findRow(${lit(name)});
	return row ? __focusSelect(row.querySelector(".setting-item-control input:not([type=checkbox]), .setting-item-control textarea")) : null;`);
}

export interface SelectResult {
	ok: boolean;
	/** The option values offered (for the failure message). */
	options: string[];
	mainDocument: boolean;
}

/**
 * Chooses option `value` of row `name`'s dropdown with a `change` event in the
 * select's own window (a native select popup cannot be driven by CDP input).
 */
export function selectOptionSnippet(name: string, value: string): string {
	return action(`const row = __findRow(${lit(name)});
	const select = row ? row.querySelector(".setting-item-control select") : null;
	if (!select) return null;
	const options = [...select.options].map((o) => o.value);
	const main = select.ownerDocument === document;
	if (options.indexOf(${lit(value)}) === -1) return { ok: false, options, mainDocument: main };
	select.value = ${lit(value)};
	select.dispatchEvent(new (__win(select).Event || Event)("change", { bubbles: true }));
	return { ok: true, options, mainDocument: main };`);
}

/** The `+` of the list after intro row `introName` ("Add folder", "Add tag filter"), or null. */
export function listAddPointSnippet(introName: string): string {
	return action(`const intro = __findRow(${lit(introName)});
	const located = intro ? __listGroup(intro) : null;
	if (!located) return null;
	return __point([...located.list.querySelectorAll("[aria-label]")].find((el) => /^Add /.test(el.getAttribute("aria-label") || "")), "add:" + located.via);`);
}

/** The part of a list entry to act on. */
export type ListPart =
	| { kind: "entry" }
	/** The drag handle (ADR-11: markup unknown) — falls back to the entry itself. */
	| { kind: "handle" }
	/** An entry button by aria-label or text ("Delete", "Edit"). */
	| { kind: "button"; label: string };

/** Click point of a part of the list entry `entry` in the list after intro row `introName`, or null. */
export function listEntryPointSnippet(introName: string, entry: string, part: ListPart, options: PointOptions = {}): string {
	return action(`const el = __listEntry(${lit(introName)}, ${lit(entry)});
	if (!el) return null;
	const part = ${lit(part)};
	if (part.kind === "entry") return __point(el, "entry");
	if (part.kind === "button") return __point(__button(el, part.label), "button");
	const handle = [...el.querySelectorAll('.drag-handle, [class*="drag-handle"], [class*="drag"], [draggable="true"]')].find(__shown);
	if (handle) return __point(handle, "handle:" + (__cls(handle).join(".") || "draggable"));
	return __point(el, el.getAttribute("draggable") === "true" ? "entry:draggable" : "entry");`, options);
}

/**
 * How many drop ghosts (`.drag-reorder-ghost`) and still-hidden dropped items
 * (`.drag-ghost-hidden`) any document shows; 0 once a drop settled. Obsidian
 * 1.15 keeps the dropped item `visibility: hidden` while its ghost animates into
 * place (150–320 ms): a click on it then falls through (third host run, 9.18).
 */
export function dragSettleSnippet(): string {
	return sync(`return __all(".drag-reorder-ghost, .drag-ghost-hidden").length;`);
}

/**
 * HTML5 drag fallback (ADR-11 drag mechanism): dispatches dragstart → dragenter →
 * dragover → drop → dragend from entry `from` onto entry `to` in their own window.
 * False when either entry is missing.
 */
export function html5DragSnippet(introName: string, from: string, to: string): string {
	return action(`const src = __listEntry(${lit(introName)}, ${lit(from)});
	const dst = __listEntry(${lit(introName)}, ${lit(to)});
	if (!src || !dst) return false;
	const win = __win(src);
	const handle = [...src.querySelectorAll('.drag-handle, [class*="drag"], [draggable="true"]')].find(__shown) || src;
	let data = null;
	try { data = typeof win.DataTransfer === "function" ? new win.DataTransfer() : null; } catch (e) { data = null; }
	const r = dst.getBoundingClientRect();
	const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height * 0.75 };
	const fire = (el, type) => {
		const Ctor = typeof win.DragEvent === "function" ? win.DragEvent : win.Event || Event;
		const ev = new Ctor(type, { bubbles: true, cancelable: true, dataTransfer: data, ...at });
		if (!ev.dataTransfer && data) Object.defineProperty(ev, "dataTransfer", { value: data });
		el.dispatchEvent(ev);
	};
	fire(handle, "dragstart");
	fire(dst, "dragenter");
	fire(dst, "dragover");
	fire(dst, "drop");
	fire(handle, "dragend");
	return true;`);
}

/** A button of the topmost open dialog (titled `title` when given), by text or aria-label, or null. */
export function modalButtonPointSnippet(label: string, title: string | null = null): string {
	return action(`const dialogs = __dialogs(${lit(title)});
	const top = dialogs[dialogs.length - 1];
	return top ? __point(__button(top, ${lit(label)}), "modal-button") : null;`);
}

/** Focuses the topmost dialog's input (a prompt's search field) and selects its text, or null. */
export function focusModalInputSnippet(title: string | null = null): string {
	return action(`const dialogs = __dialogs(${lit(title)});
	const top = dialogs[dialogs.length - 1];
	return top ? __focusSelect(top.querySelector("input")) : null;`);
}

/**
 * An item of the topmost suggest prompt (folder/instance pickers), else of the
 * inline suggest popup: exact text first, then starts-with. Null when absent.
 */
export function pickerItemPointSnippet(text: string): string {
	return action(`const wanted = ${lit(text)};
	const pick = (items, via) => {
		const hit = items.find((el) => __text(el) === wanted) || items.find((el) => __text(el).startsWith(wanted));
		return hit ? __point(hit, via) : null;
	};
	const prompts = __dialogs(null).filter((m) => m.classList.contains("prompt"));
	const prompt = prompts[prompts.length - 1];
	if (prompt) {
		const hit = pick([...prompt.querySelectorAll(".prompt-results .suggestion-item")].filter(__shown), "prompt");
		if (hit) return hit;
	}
	const popups = __all(".suggestion-container").filter((c) => !c.closest(".modal-container") && __shown(c));
	const popup = popups[popups.length - 1];
	return popup ? pick([...popup.querySelectorAll(".suggestion-item")].filter(__shown), "suggestion-container") : null;`);
}

/**
 * Sidebar entries labelled `name` (search results excluded), those inside the settings root
 * first, and a click point for one of them. Obsidian 1.15.0 (first host run) matched an entry
 * by name that had no box of its own; inferred causes, both handled: a zero-size copy matched
 * first (the next copy is tried) or the item has no box while its icon and label do (their
 * union is used, via "nav-item:children").
 */
const NAV_ITEMS = String.raw`
	const __navMatches = (name) => {
		const found = __settings();
		const all = __all(".vertical-tab-nav-item").filter((el) => !el.closest('[class*="search-result"]') && __text(el) === name);
		const inside = (el) => !!found && found.root.contains(el);
		return [...all.filter(inside), ...all.filter((el) => !inside(el))];
	};
	const __sized = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
	const __navPoint = (el) => {
		const own = __point(el, "nav-item");
		if (own || !__shown(el)) return own;
		const parts = [...el.children].filter((c) => __shown(c) && __sized(c));
		if (parts.length === 0) return null;
		if (typeof parts[0].scrollIntoView === "function") parts[0].scrollIntoView({ block: "center", inline: "nearest" });
		const rs = parts.map((c) => c.getBoundingClientRect());
		const x0 = Math.min(...rs.map((r) => r.left)), y0 = Math.min(...rs.map((r) => r.top));
		const x1 = Math.max(...rs.map((r) => r.left + r.width)), y1 = Math.max(...rs.map((r) => r.top + r.height));
		return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, rect: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, mainDocument: el.ownerDocument === document, via: "nav-item:children" };
	};
`;

/** The settings sidebar entry labelled `name` (search results excluded), to switch tabs (007 1.5) and for review shots (2.1/2.2). */
export function navItemPointSnippet(name: string): string {
	return action(`${NAV_ITEMS}
	for (const item of __navMatches(${lit(name)})) { const p = __navPoint(item); if (p) return p; }
	return null;`);
}

/** ADR-11 discovery: how the sidebar entries labelled `name` look to the locator. */
export interface NavItemProbe {
	/** Entries with that label (search results excluded), in every document. */
	matches: number;
	/** Of those, entries with a box of their own. */
	sized: number;
	/** Of those, entries inside the settings root. */
	inSettings: number;
	/** Document of the entry the locator clicks (null: none). */
	mainDocument: boolean | null;
	/** "nav-item", "nav-item:children" or null (no clickable entry). */
	via: string | null;
	/** The settings search query shown (null: no search input) — a non-empty one replaces the sidebar entries with results. */
	query: string | null;
	/** Inner size of the settings' window as "WxH" (null: unknown). */
	viewport: string | null;
}

export function navItemProbeSnippet(name: string): string {
	return action(`${NAV_ITEMS}
	const items = __navMatches(${lit(name)});
	const found = __settings();
	let point = null;
	for (const item of items) { point = __navPoint(item); if (point) break; }
	const input = ${SEARCH_INPUT};
	const w = found ? __win(found.root) : window;
	return {
		matches: items.length,
		sized: items.filter(__sized).length,
		inSettings: items.filter((el) => !!found && found.root.contains(el)).length,
		mainDocument: point ? point.mainDocument : null,
		via: point ? point.via : null,
		query: input ? input.value : null,
		viewport: w && w.innerWidth > 0 && w.innerHeight > 0 ? w.innerWidth + "x" + w.innerHeight : null,
	};`);
}

/** The settings group under heading `heading` (its `.setting-group`), for review shots of a group (007 3.1); null when none. */
export function groupPointSnippet(heading: string): string {
	return action(`const h = __all(".setting-item-heading").find((el) => __rowName(el) === ${lit(heading)});
	return __point(h ? h.closest(".setting-group") : null, "setting-group");`);
}

export interface SearchHitPoint {
	point: ActionPoint | null;
	/** Every hit seen ("<tab> › <text>") when none matched, else the chosen one. */
	seen: string[];
}

/** Click point of the settings search hit for `name` (page.ts ranking: exact, starts-with, Hashi first). */
export function searchHitPointSnippet(name: string): string {
	return action(`${SEARCH_HITS}
	const { hits, best } = __bestHit(${lit(name)});
	if (!best) return { point: null, seen: hits.map((h) => h.tab + " › " + h.text) };
	return { point: __point(best.item, "search-hit"), seen: [best.tab + " › " + best.text] };`);
}

export interface RowInView {
	/** Whether Hashi's tab is shown and has a visible row named `name`. */
	found: boolean;
	/** Whether the row's centre lies within the tab content's box and its window's height (the row is on screen). */
	inView: boolean;
	/** ADR-11 (class unknown): the first class of the row or a wrapper up to the tab content naming a highlight/flash, else null. */
	highlight: string | null;
	mainDocument: boolean | null;
}

/** Where Hashi's row `name` is after choosing a search hit (007 8.26: "the Hashi tab opens at that setting"); never scrolls. */
export function rowInViewSnippet(name: string): string {
	return sync(`const row = __findRow(${lit(name)});
	if (!row) return { found: false, inView: false, highlight: null, mainDocument: null };
	const content = row.closest(".vertical-tab-content") || row.ownerDocument.documentElement;
	const r = row.getBoundingClientRect();
	const c = content.getBoundingClientRect();
	const W = __win(row);
	const bottom = Math.min(c.bottom, W && W.innerHeight ? W.innerHeight : Infinity);
	const centre = r.top + r.height / 2;
	const inView = r.height > 0 && centre >= Math.max(c.top, 0) && centre <= bottom;
	let highlight = null;
	for (let el = row; el && el !== content && highlight === null; el = el.parentElement) highlight = __cls(el).find((cls) => /highlight|flash/i.test(cls)) || null;
	return { found: true, inView, highlight, mainDocument: row.ownerDocument === document };`);
}

/** Centre and rect of the `index`-th shown match of a CSS selector in any document (regions for shots), or null. */
export function selectorPointSnippet(selector: string, index = 0): string {
	return action(`return __point(__all(${lit(selector)}).filter(__shown)[${lit(index)}], "selector");`);
}

export interface ResetResult {
	notices: number;
	dialogs: number;
	popups: number;
}

/**
 * Between checks: removes every notice (a stale 007 7.8 notice must not satisfy
 * the next check), clicks the close button of every open dialog except the
 * settings, and removes inline suggest popups — in every reachable document.
 */
export function resetUiSnippet(): string {
	return action(`const notices = __all(".notice");
	notices.forEach((n) => n.remove());
	const dialogs = __dialogs(null);
	dialogs.forEach((m) => { const close = m.querySelector(".modal-close-button"); if (close) close.click(); else { const c = m.closest(".modal-container"); if (c) c.remove(); } });
	const popups = __all(".suggestion-container").filter((c) => !c.closest(".modal-container"));
	popups.forEach((p) => p.remove());
	return { notices: notices.length, dialogs: dialogs.length, popups: popups.length };`);
}

// ── Target marks (find the settings window's CDP target) ──────────────

/** Attribute on `<html>` that identifies a document across CDP targets. */
export const TARGET_MARK = "data-hashi-target-mark";

export interface MarkResult {
	/** "main": the settings are in this target's document; "other": another window; "none": settings closed. */
	where: "main" | "other" | "none";
	title: string;
}

/** Marks the settings' document with `token` (removing older marks) and says where it is. */
export function markSettingsDocumentSnippet(token: string): string {
	return action(`__all("[" + ${lit(TARGET_MARK)} + "]").forEach((el) => el.removeAttribute(${lit(TARGET_MARK)}));
	const found = __settings();
	if (!found) return { where: "none", title: "" };
	const doc = found.root.ownerDocument;
	doc.documentElement.setAttribute(${lit(TARGET_MARK)}, ${lit(token)});
	return { where: doc === document ? "main" : "other", title: doc.title || "" };`);
}

/** The mark of the document this snippet runs in (evaluated in each candidate target), or null. */
export function readMarkSnippet(): string {
	return `document.documentElement.getAttribute(${lit(TARGET_MARK)})`;
}

// ── Suggestions editor (007 9.20) ─────────────────────────────────────

/**
 * A button of the Suggestions editor's card `suggestionId` (`data-suggestion-id`):
 * the button of the field labelled `label` ("Location", via "field:<label>"), else
 * the button whose text or aria-label is `label` ("＋ tag", via "button"); null when absent.
 */
export function suggestionCardButtonPointSnippet(suggestionId: string, label: string): string {
	return action(`const card = __all(".hashi-se-card").find((c) => c.getAttribute("data-suggestion-id") === ${lit(suggestionId)});
	if (!card) return null;
	const field = [...card.querySelectorAll(".hashi-se-field")].find((f) => __text(f.querySelector("label")) === ${lit(label)});
	const fieldButton = field ? field.querySelector("button") : null;
	if (fieldButton) return __point(fieldButton, "field:" + ${lit(label)});
	return __point(__button(card, ${lit(label)}), "button");`);
}

/**
 * The Suggestions editor's sub-tab `label` ("Suggestions" of "Suggestions · 7"; SuggestionsEditorView
 * renderSubtabs), via "subtab:active" when it is the one shown, else "subtab"; null when absent. The
 * editor opens on its first sub-tab (Daily), so a card of another sub-tab is not rendered until it is
 * clicked (007 9.20, first host run).
 */
export function suggestionsSubtabPointSnippet(label: string): string {
	return action(`const tab = __all(".hashi-se-subtab").find((b) => { const t = __text(b); return t === ${lit(label)} || t.indexOf(${lit(label + " · ")}) === 0; });
	return tab ? __point(tab, tab.classList.contains("is-active") ? "subtab:active" : "subtab") : null;`);
}

// ── Check setup: Hashi settings and workspace leaves ──────────────────

/**
 * Sets Hashi's setting `key` to `value` in the loaded plugin and saves it to
 * data.json (async expression; CDP awaits it) — how a check puts a list into the
 * state it starts from (or restores it), never the action a 007 row tests. False
 * when Hashi is not loaded. Settings tabs already open keep showing the old value.
 * `key` is typed to Hashi's settings, so a typo (or `__proto__`) fails to compile.
 */
export function setPluginSettingSnippet<K extends keyof PluginSettings>(key: K, value: PluginSettings[K]): string {
	return `(async () => {
		const p = app.plugins.plugins[${lit(PLUGIN_ID)}];
		if (!p || !p.settings) return false;
		p.settings[${lit(key)}] = ${lit(value)};
		await p.saveSettings();
		return true;
	})()`;
}

/**
 * Re-runs Hashi's settings tab definitions (`SettingTab.update()`), so a value
 * written into `plugin.settings` from outside the tab shows when the tab is
 * (re)displayed: Obsidian renders a declarative tab from the stored
 * `settingItems`, which only `update()` refreshes (second host run: seeded
 * lists never showed). Returns the registry the tab was found in, null when
 * Hashi has no settings tab there.
 */
export function updateSettingTabSnippet(): string {
	return `(() => {
		const s = typeof app !== "undefined" && app ? app.setting : null;
		if (!s) return null;
		for (const via of ["pluginTabs", "settingTabs"]) {
			const tab = (Array.isArray(s[via]) ? s[via] : []).find((t) => t && t.id === ${lit(PLUGIN_ID)} && typeof t.update === "function");
			if (tab) { tab.update(); return via; }
		}
		return null;
	})()`;
}

/** Opens the vault file at `path` in the workspace (making it the active file); false when there is no such file. */
export function openFileSnippet(path: string): string {
	return `(async () => {
		const file = app.vault.getAbstractFileByPath(${lit(path)});
		if (!file) return false;
		await app.workspace.getLeaf(false).openFile(file);
		return true;
	})()`;
}

/** Closes every workspace leaf of view type `viewType`; returns how many there were. */
export function detachLeavesSnippet(viewType: string): string {
	return `(() => { const leaves = app.workspace.getLeavesOfType(${lit(viewType)}); leaves.forEach((l) => l.detach()); return leaves.length; })()`;
}

// ── Clipboard (007 7.6) ───────────────────────────────────────────────

export interface ClipboardRead {
	/** "electron": `require("electron").clipboard` (no focus needed); "navigator": `navigator.clipboard`; null: unavailable. */
	via: "electron" | "navigator" | null;
	text: string | null;
	error?: string;
}

const CLIPBOARD = String.raw`
	const __electronClipboard = () => {
		try { const req = typeof window.require === "function" ? window.require : null; const c = req ? req("electron").clipboard : null; return c && typeof c.readText === "function" ? c : null; } catch (e) { return null; }
	};
`;

/** Reads the system clipboard's text (async expression; CDP awaits it). */
export function readClipboardSnippet(): string {
	return `(async () => {${CLIPBOARD}
		const ec = __electronClipboard();
		if (ec) return { via: "electron", text: ec.readText() };
		if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
			try { return { via: "navigator", text: await navigator.clipboard.readText() }; } catch (e) { return { via: null, text: null, error: String(e && e.message || e) }; }
		}
		return { via: null, text: null, error: "no clipboard API" };
	})()`;
}

/** Writes `text` to the system clipboard; resolves the API used, or null. */
export function writeClipboardSnippet(text: string): string {
	return `(async () => {${CLIPBOARD}
		const ec = __electronClipboard();
		if (ec && typeof ec.writeText === "function") { ec.writeText(${lit(text)}); return "electron"; }
		if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
			try { await navigator.clipboard.writeText(${lit(text)}); return "navigator"; } catch (e) { return null; }
		}
		return null;
	})()`;
}

// ── Menus (docs scenes) ───────────────────────────────────────────────

/**
 * Item titles of the DOM menu(s) in the main document, plus the `nativeMenus` vault config in effect.
 * On macOS an unset (null) `nativeMenus` means Electron menus, which never reach the DOM — so a menu
 * wait that times out shows in its "Last seen" why no title appeared (T5.2 host run).
 */
export interface MenuState {
	titles: string[];
	/** The config value, or what Obsidian does with null, "unavailable" or "error: …". */
	nativeMenus: unknown;
}

export function menuStateSnippet(): string {
	return `(() => {
	const titles = [...document.querySelectorAll(".menu .menu-item-title")].map((t) => t.textContent.trim());
	let nativeMenus;
	try {
		const vault = typeof app === "undefined" ? undefined : app.vault;
		if (!vault || typeof vault.getConfig !== "function") nativeMenus = "unavailable";
		else {
			nativeMenus = vault.getConfig("nativeMenus");
			if (nativeMenus === null || nativeMenus === undefined) nativeMenus = "null (Obsidian default: native on macOS)";
		}
	} catch (e) {
		nativeMenus = "error: " + (e && e.message ? e.message : String(e));
	}
	return { titles, nativeMenus };
})()`;
}
