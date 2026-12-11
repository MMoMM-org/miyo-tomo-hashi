// @vitest-environment jsdom
/**
 * In-page action locators of the Obsidian live harness (spec 008 T2.2,
 * pageActions.ts), run in jsdom against Hashi-like settings markup in both
 * settings modes (a modal in the main document, a window of its own): each
 * locator finds its target, says which document it is in (so the driver sends
 * Input.* to the right CDP target), tolerates a missing element, and embeds
 * every argument as data — hostile strings never run as code.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "obsidian";
import {
	detachLeavesSnippet,
	focusModalInputSnippet,
	focusRowInputSnippet,
	groupPointSnippet,
	html5DragSnippet,
	listAddPointSnippet,
	listEntryPointSnippet,
	markSettingsDocumentSnippet,
	menuStateSnippet,
	modalButtonPointSnippet,
	navItemPointSnippet,
	navItemProbeSnippet,
	openFileSnippet,
	pickerItemPointSnippet,
	readClipboardSnippet,
	readMarkSnippet,
	resetUiSnippet,
	rowInViewSnippet,
	rowPartPointSnippet,
	searchHitPointSnippet,
	selectOptionSnippet,
	selectorPointSnippet,
	setPluginSettingSnippet,
	suggestionCardButtonPointSnippet,
	suggestionsSubtabPointSnippet,
	TARGET_MARK,
	updateSettingTabSnippet,
	dragSettleSnippet,
	writeClipboardSnippet,
	type ActionPoint,
	type ClipboardRead,
	type MarkResult,
	type MenuState,
	type NavItemProbe,
	type ResetResult,
	type RowInView,
	type SearchHitPoint,
	type SelectResult,
} from "../../obsidian-live/pageActions";

type Global = typeof globalThis & { app?: unknown; __pwned?: unknown };
const g = globalThis as Global;

/** Indirect eval: the snippet sees only globals, as in the Obsidian window. */
const run = <T>(expression: string): T => JSON.parse(JSON.stringify((0, eval)(expression) ?? null)) as T;
const runAsync = async <T>(expression: string): Promise<T> => (await ((0, eval)(expression) as Promise<T>));

/** Obsidian's renderer has Node's `require`; the tests install a fake Electron one on the window. */
const fakeRequire = (fn: (id: string) => unknown) => Object.defineProperty(window, "require", { value: fn, configurable: true, writable: true });
const dropRequire = () => Reflect.deleteProperty(window, "require");
const fakeElectron = (box: { clip: string }) => fakeRequire((id) => (id === "electron" ? { clipboard: { readText: () => box.clip, writeText: (t: string) => (box.clip = t) } } : null));

const HOSTILE = `"); globalThis.__pwned = 1; ("\`\${globalThis.__pwned = 2}\`'</script>`;

function otherDocument(title: string): Document {
	const doc = document.implementation.createHTMLDocument(title);
	const view = { closed: false, innerWidth: 900, innerHeight: 700, getComputedStyle: (el: Element) => window.getComputedStyle(el), Event, DragEvent: undefined };
	Object.defineProperty(doc, "defaultView", { get: () => view });
	return doc;
}

const row = (name: string, control = "", cls = "") =>
	`<div class="setting-item${cls ? " " + cls : ""}"><div class="setting-item-info"><div class="setting-item-name">${name}</div><div class="setting-item-description"></div></div><div class="setting-item-control">${control}</div></div>`;
const group = (rows: string) => `<div class="setting-group"><div class="setting-items">${rows}</div></div>`;

function hashiTab(tags: string[]): string {
	return [
		`<div class="setting-item hashi-settings-header"></div>`,
		group(row("Connection", `<button>Connect</button>`) + row("Enable", `<div class="checkbox-container"><input type="checkbox"></div>`)),
		group(row("Port", `<input type="number" value="23027">`) + row("Auth token", `<button>Copy</button><button aria-label="Regenerate"></button>`)),
		group(row("Execution mode", `<select class="dropdown"><option value="confirm">Confirm</option><option value="silent">Silent</option></select>`)),
		group(row("Tag filters")),
		`<div class="setting-group mod-list"><div class="setting-group-header"><div class="clickable-icon" aria-label="Add tag filter"></div></div><div class="setting-items">${tags
			.map((t) => row(t, `<div class="clickable-icon" aria-label="Delete"></div><div class="setting-drag-handle"></div>`))
			.join("")}</div></div>`,
	].join("");
}

function shell(content: string, searchResults = ""): string {
	return `<div class="modal-container"><div class="modal mod-settings"><div class="vertical-tab-header">${searchResults}
		<div class="vertical-tab-nav-item">General</div><div class="vertical-tab-nav-item is-active">MiYo Tomo Hashi</div></div>
		<div class="vertical-tab-content-container"><div class="vertical-tab-content">${content}</div></div></div></div>`;
}

type Mode = "modal" | "window";

function mount(mode: Mode, markup: string): Document {
	const doc = mode === "modal" ? document : otherDocument("Settings");
	const holder = doc.createElement("div");
	holder.innerHTML = markup;
	doc.body.append(holder);
	g.app = { workspace: {}, setting: { containerEl: doc.querySelector(".modal-container"), close: () => undefined } };
	return doc;
}

const original = Element.prototype.getBoundingClientRect;
beforeEach(() => {
	// jsdom lays nothing out: every element gets a 100x<data-height or 20> box at 10,<data-top or 40>; [data-zero] gets no size.
	Element.prototype.getBoundingClientRect = function (this: Element) {
		const zero = this.hasAttribute("data-zero");
		const top = Number(this.getAttribute("data-top") ?? 40);
		const height = zero ? 0 : Number(this.getAttribute("data-height") ?? 20);
		return { x: 10, y: top, left: 10, top, width: zero ? 0 : 100, height, right: 110, bottom: top + height, toJSON: () => ({}) } as DOMRect;
	};
});

afterEach(() => {
	Element.prototype.getBoundingClientRect = original;
	document.head.innerHTML = "";
	document.body.innerHTML = "";
	document.documentElement.removeAttribute(TARGET_MARK);
	delete g.app;
	delete g.__pwned;
});

const POINT = { x: 60, y: 50, rect: { x: 10, y: 40, width: 100, height: 20 } };

describe.each<Mode>(["modal", "window"])("setting-row action points (%s)", (mode) => {
	const main = mode === "modal";

	it("locates a row's button by text or aria-label, toggle, input, dropdown and the row itself", () => {
		mount(mode, shell(hashiTab([])));
		expect(run<ActionPoint>(rowPartPointSnippet("Connection", { kind: "button", label: "Connect" }))).toEqual({ ...POINT, mainDocument: main, via: "button" });
		expect(run<ActionPoint>(rowPartPointSnippet("Auth token", { kind: "button", label: "Regenerate" }))?.via).toBe("button");
		expect(run<ActionPoint>(rowPartPointSnippet("Enable", { kind: "toggle" }))).toMatchObject({ via: "checkbox-container", mainDocument: main });
		expect(run<ActionPoint>(rowPartPointSnippet("Port", { kind: "input" }))).toMatchObject({ via: "input", mainDocument: main });
		expect(run<ActionPoint>(rowPartPointSnippet("Execution mode", { kind: "dropdown" }))?.via).toBe("select");
		expect(run<ActionPoint>(rowPartPointSnippet("Port", { kind: "row" }))?.via).toBe("row");
	});

	/*
	 * Second host run (4.4, 7.4, 7.9): a click on a toggle had no effect. The hit test says, before the
	 * click, whether the point is in the window's viewport and whether the element there is the target.
	 */
	it("hit-tests a row part without scrolling: in the viewport, the element at its centre, the document state", () => {
		const doc = mount(mode, shell(hashiTab([])));
		const toggle = doc.querySelector(".checkbox-container") as Element;
		const scrolled: Element[] = [];
		Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: function (this: Element) { scrolled.push(this); } });
		let atPoint: Element | null = toggle.querySelector("input");
		Object.defineProperty(doc, "elementFromPoint", { configurable: true, value: () => atPoint });
		try {
			const hit = run<ActionPoint>(rowPartPointSnippet("Enable", { kind: "toggle" }, { scroll: false, hitTest: true }))?.hit;
			expect(hit).toMatchObject({ inViewport: true, hits: true, at: "input" });
			expect(scrolled).toEqual([]);
			atPoint = doc.querySelector(".setting-item") as Element;
			expect(run<ActionPoint>(rowPartPointSnippet("Enable", { kind: "toggle" }, { scroll: false, hitTest: true }))?.hit).toMatchObject({ hits: false, at: "div.setting-item" });
			expect(run<ActionPoint>(rowPartPointSnippet("Enable", { kind: "toggle" }))?.hit, "no hit test unless asked").toBeUndefined();
			expect(scrolled).toEqual([toggle]);
		} finally {
			Reflect.deleteProperty(Element.prototype, "scrollIntoView");
			Reflect.deleteProperty(doc, "elementFromPoint");
		}
	});

	it("reports an unknown hit (null) where the document cannot hit-test, and a point outside the viewport", () => {
		const doc = mount(mode, shell(hashiTab([])));
		doc.querySelector(".checkbox-container")?.setAttribute("data-top", "5000");
		expect(run<ActionPoint>(rowPartPointSnippet("Enable", { kind: "toggle" }, { hitTest: true }))?.hit).toMatchObject({ inViewport: false, hits: null, at: null });
	});

	it("returns null for a missing row, part or a zero-size element", () => {
		const doc = mount(mode, shell(hashiTab([])));
		expect(run(rowPartPointSnippet("Nope", { kind: "row" }))).toBeNull();
		expect(run(rowPartPointSnippet("Connection", { kind: "toggle" }))).toBeNull();
		expect(run(rowPartPointSnippet("Connection", { kind: "button", label: "Disconnect" }))).toBeNull();
		doc.querySelector("button")?.setAttribute("data-zero", "");
		expect(run(rowPartPointSnippet("Connection", { kind: "button", label: "Connect" }))).toBeNull();
	});

	it("focuses and selects a row input, and chooses a dropdown option with a change event", () => {
		const doc = mount(mode, shell(hashiTab([])));
		expect(run(focusRowInputSnippet("Port"))).toEqual({ mainDocument: main, value: "23027" });
		const select = doc.querySelector("select") as HTMLSelectElement;
		const changes: string[] = [];
		select.addEventListener("change", () => changes.push(select.value));
		expect(run<SelectResult>(selectOptionSnippet("Execution mode", "silent"))).toEqual({ ok: true, options: ["confirm", "silent"], mainDocument: main });
		expect(changes).toEqual(["silent"]);
		expect(run<SelectResult>(selectOptionSnippet("Execution mode", "loud"))).toEqual({ ok: false, options: ["confirm", "silent"], mainDocument: main });
		expect(run(selectOptionSnippet("Port", "x"))).toBeNull();
	});

	it("locates the list +, an entry, its Delete button and its drag handle", () => {
		mount(mode, shell(hashiTab(["topic/", "area/"])));
		expect(run<ActionPoint>(listAddPointSnippet("Tag filters"))).toMatchObject({ via: "add:next-group", mainDocument: main });
		expect(run<ActionPoint>(listEntryPointSnippet("Tag filters", "area/", { kind: "entry" }))?.via).toBe("entry");
		expect(run<ActionPoint>(listEntryPointSnippet("Tag filters", "area/", { kind: "button", label: "Delete" }))?.via).toBe("button");
		expect(run<ActionPoint>(listEntryPointSnippet("Tag filters", "topic/", { kind: "handle" }))?.via).toBe("handle:setting-drag-handle");
		expect(run(listEntryPointSnippet("Tag filters", "gone/", { kind: "entry" }))).toBeNull();
	});

	it("scrolls an entry into view by default, and only measures it with { scroll: false } (drag points, 9.7)", () => {
		mount(mode, shell(hashiTab(["topic/", "area/"])));
		const scrolled: string[] = [];
		Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: function (this: Element) { scrolled.push(this.className); } });
		try {
			expect(run<ActionPoint>(listEntryPointSnippet("Tag filters", "topic/", { kind: "handle" }, { scroll: false }))?.via).toBe("handle:setting-drag-handle");
			expect(scrolled).toEqual([]);
			run(listEntryPointSnippet("Tag filters", "topic/", { kind: "handle" }));
			expect(scrolled).toEqual(["setting-drag-handle"]);
		} finally {
			Reflect.deleteProperty(Element.prototype, "scrollIntoView");
		}
	});

	it("falls back to the entry when no drag handle is rendered (ADR-11)", () => {
		const doc = mount(mode, shell(hashiTab(["topic/"])));
		doc.querySelector(".setting-drag-handle")?.remove();
		expect(run<ActionPoint>(listEntryPointSnippet("Tag filters", "topic/", { kind: "handle" }))?.via).toBe("entry");
	});

	it("fires the HTML5 drag sequence from one entry onto another", () => {
		const doc = mount(mode, shell(hashiTab(["topic/", "area/"])));
		const seen: string[] = [];
		for (const type of ["dragstart", "dragenter", "dragover", "drop", "dragend"]) doc.addEventListener(type, (e) => seen.push(`${e.type}:${((e.target as Element).closest(".setting-item")?.querySelector(".setting-item-name")?.textContent) ?? ""}`), true);
		expect(run<boolean>(html5DragSnippet("Tag filters", "topic/", "area/"))).toBe(true);
		expect(seen).toEqual(["dragstart:topic/", "dragenter:area/", "dragover:area/", "drop:area/", "dragend:topic/"]);
		expect(run<boolean>(html5DragSnippet("Tag filters", "topic/", "gone/"))).toBe(false);
	});

	it("locates the settings group under a heading for review shots (007 3.1), null for an unknown heading", () => {
		const headed = `<div class="setting-group"><div class="setting-item setting-item-heading"><div class="setting-item-info"><div class="setting-item-name">Tomo chat</div></div></div><div class="setting-items">${row("Connection")}</div></div>`;
		mount(mode, shell(hashiTab([]) + headed));
		expect(run<ActionPoint>(groupPointSnippet("Tomo chat"))).toEqual({ ...POINT, mainDocument: main, via: "setting-group" });
		expect(run(groupPointSnippet("Connection"))).toBeNull();
		expect(run(groupPointSnippet("Nope"))).toBeNull();
	});

	it("locates a nav item to switch tabs (007 1.5)", () => {
		mount(mode, shell(hashiTab([])));
		expect(run<ActionPoint>(navItemPointSnippet("General"))).toMatchObject({ via: "nav-item", mainDocument: main });
		expect(run(navItemPointSnippet("Hotkeys"))).toBeNull();
	});

	/*
	 * Obsidian 1.15.0 (first host run, 1.5/2.1/2.2/8.26): navItemsSnippet found "General" and "MiYo Tomo
	 * Hashi" by name (2.1's glyph and colour checks passed), yet navItemPointSnippet returned null — so the
	 * first match had no box. Which shape caused it is INFERRED, not observed: a hidden or zero-size copy
	 * matched first, or the item itself has no box (display: contents) while its icon and label do. The
	 * locator handles both; the sidebar discovery line names which held on the next host run.
	 */
	it("1.15 (inferred): skips a zero-size copy of the nav item and clicks the one with a box", () => {
		mount(mode, shell(hashiTab([])).replace('<div class="vertical-tab-header">', '<div class="vertical-tab-header"><div class="vertical-tab-nav-item" data-zero>General</div>'));
		expect(run<ActionPoint>(navItemPointSnippet("General"))).toEqual({ ...POINT, mainDocument: main, via: "nav-item" });
	});

	it("1.15 (inferred): a nav item without a box of its own is clicked on its icon and label", () => {
		const item = `<div class="vertical-tab-nav-item" data-zero><div class="vertical-tab-nav-item-icon" data-top="100"></div><div class="vertical-tab-nav-item-title" data-top="100">General</div></div>`;
		mount(mode, shell(hashiTab([])).replace('<div class="vertical-tab-nav-item">General</div>', item));
		expect(run<ActionPoint>(navItemPointSnippet("General"))).toEqual({ x: 60, y: 110, rect: { x: 10, y: 100, width: 100, height: 20 }, mainDocument: main, via: "nav-item:children" });
	});

	it("returns null when no copy of the nav item has a box", () => {
		mount(mode, shell(hashiTab([])).replace('<div class="vertical-tab-nav-item">General</div>', '<div class="vertical-tab-nav-item" data-zero><span data-zero>General</span></div>'));
		expect(run(navItemPointSnippet("General"))).toBeNull();
	});

	it("probes the sidebar entries named `name` for the discovery run (ADR-11)", () => {
		mount(mode, shell(hashiTab([])).replace('<div class="vertical-tab-header">', '<div class="vertical-tab-header"><div class="vertical-tab-nav-item" data-zero>General</div>'));
		const viewport = main ? `${window.innerWidth}x${window.innerHeight}` : "900x700";
		expect(run<NavItemProbe>(navItemProbeSnippet("General"))).toEqual({ matches: 2, sized: 1, inSettings: 2, mainDocument: main, via: "nav-item", query: null, viewport });
		expect(run<NavItemProbe>(navItemProbeSnippet("Nope"))).toEqual({ matches: 0, sized: 0, inSettings: 0, mainDocument: null, via: null, query: null, viewport });
	});

	/*
	 * Second host run (1.5, 2.1, 2.2, 8.26): the settings window kept the previous check's search query
	 * ("No settings found." in settings.png) and the sidebar entries had no box. The probe names the query
	 * so a miss explains itself.
	 */
	it("probes the settings search query that hides the sidebar entries", () => {
		const doc = mount(mode, shell(hashiTab([])).replace('<div class="vertical-tab-header">', '<div class="vertical-tab-header"><div class="search-input-container"><input type="search" value="quokka"></div>'));
		doc.querySelectorAll(".vertical-tab-nav-item").forEach((el) => el.setAttribute("data-zero", ""));
		expect(run<NavItemProbe>(navItemProbeSnippet("General"))).toMatchObject({ matches: 1, sized: 0, via: null, query: "quokka" });
	});

	it("locates the best search hit, Hashi's group first, and lists hits when none matches", () => {
		const results = `<div class="setting-search-result-group"><div class="setting-search-result-tab-label">General</div><div class="setting-search-result-item">Port</div></div>
			<div class="setting-search-result-group"><div class="setting-search-result-tab-label">MiYo Tomo Hashi</div><div class="setting-search-result-item">Port</div></div>`;
		const doc = mount(mode, shell(hashiTab([]), results));
		const hit = run<SearchHitPoint>(searchHitPointSnippet("port"));
		expect(hit.seen).toEqual(["MiYo Tomo Hashi › Port"]);
		expect(hit.point).toMatchObject({ via: "search-hit", mainDocument: main });
		expect(doc.querySelectorAll(".setting-search-result-item")).toHaveLength(2);
		expect(run<SearchHitPoint>(searchHitPointSnippet("zzz"))).toEqual({ point: null, seen: ["General › Port", "MiYo Tomo Hashi › Port"] });
	});

	it("ranks an exact search hit before a starts-with one, else takes the starts-with hit", () => {
		const results = `<div class="setting-search-result-group"><div class="setting-search-result-tab-label">MiYo Tomo Hashi</div>
			<div class="setting-search-result-item">Port range</div><div class="setting-search-result-item">Hooks directory</div><div class="setting-search-result-item">Port</div></div>`;
		mount(mode, shell(hashiTab([]), results));
		expect(run<SearchHitPoint>(searchHitPointSnippet("port")).seen).toEqual(["MiYo Tomo Hashi › Port"]);
		expect(run<SearchHitPoint>(searchHitPointSnippet("Hooks")).seen).toEqual(["MiYo Tomo Hashi › Hooks directory"]);
	});

	it("reports a Hashi row shown within the tab's visible area after choosing a search hit (007 8.26)", () => {
		const content = (rowAttrs: string) =>
			shell(hashiTab([]))
				.replace('class="vertical-tab-content"', 'class="vertical-tab-content" data-top="0" data-height="500"')
				.replace('<div class="setting-item"><div class="setting-item-info"><div class="setting-item-name">Port<', `<div class="setting-item"${rowAttrs}><div class="setting-item-info"><div class="setting-item-name">Port<`);
		mount(mode, content(' data-top="200"'));
		expect(run<RowInView>(rowInViewSnippet("Port"))).toEqual({ found: true, inView: true, highlight: null, mainDocument: main });
		document.body.innerHTML = "";
		mount(mode, content(' data-top="900"'));
		expect(run<RowInView>(rowInViewSnippet("Port"))).toMatchObject({ found: true, inView: false });
	});

	it("names a highlight class on the row or a wrapper (ADR-11: class unknown), and reports a missing row", () => {
		mount(mode, shell(hashiTab([])).replace('class="vertical-tab-content"', 'class="vertical-tab-content" data-top="0" data-height="500"').replace('<div class="setting-item"><div class="setting-item-info"><div class="setting-item-name">Port<', '<div class="setting-item is-highlighted"><div class="setting-item-info"><div class="setting-item-name">Port<'));
		expect(run<RowInView>(rowInViewSnippet("Port")).highlight).toBe("is-highlighted");
		expect(run<RowInView>(rowInViewSnippet("Status"))).toEqual({ found: false, inView: false, highlight: null, mainDocument: null });
	});

	it("marks the settings document for the target lookup and reads it back", () => {
		const doc = mount(mode, shell(hashiTab([])));
		document.documentElement.setAttribute(TARGET_MARK, "stale");
		expect(run<MarkResult>(markSettingsDocumentSnippet("tok-1"))).toEqual({ where: main ? "main" : "other", title: main ? "" : "Settings" });
		expect(doc.documentElement.getAttribute(TARGET_MARK)).toBe("tok-1");
		if (!main) expect(run(readMarkSnippet())).toBeNull();
		else expect(run(readMarkSnippet())).toBe("tok-1");
	});
});

describe("dialogs, pickers and reset", () => {
	const modal = (title: string, body: string) => `<div class="modal-container"><div class="modal"><div class="modal-close-button"></div><div class="modal-title">${title}</div><div class="modal-content">${body}</div></div></div>`;
	const prompt = (items: string[]) => `<div class="modal-container"><div class="prompt"><input placeholder="Pick a folder" value="Pro"><div class="prompt-results">${items.map((i, n) => `<div class="suggestion-item" data-top="${100 * (n + 1)}">${i}</div>`).join("")}</div></div></div>`;

	it("locates a button of the topmost dialog, optionally by title", () => {
		document.body.innerHTML = modal("Regenerate token?", "<button>Cancel</button><button>Regenerate</button>") + modal("Other", "<button>Regenerate</button>");
		expect(run<ActionPoint>(modalButtonPointSnippet("Regenerate"))).toMatchObject({ via: "modal-button", mainDocument: true });
		expect(run(modalButtonPointSnippet("Cancel"))).toBeNull(); // the topmost dialog has no Cancel
		expect(run<ActionPoint>(modalButtonPointSnippet("Cancel", "Regenerate token?"))?.via).toBe("modal-button");
		expect(run(modalButtonPointSnippet("Regenerate", "Missing"))).toBeNull();
	});

	it("ignores the settings modal as a dialog", () => {
		mount("modal", shell(hashiTab([])));
		expect(run(modalButtonPointSnippet("Connect"))).toBeNull();
	});

	it("focuses a prompt's input and picks an item by exact text, then by prefix", () => {
		document.body.innerHTML = prompt(["Projects/Archive", "Projects"]);
		expect(run(focusModalInputSnippet())).toEqual({ mainDocument: true, value: "Pro" });
		expect(document.activeElement?.tagName).toBe("INPUT");
		expect(run<ActionPoint>(pickerItemPointSnippet("Projects"))).toMatchObject({ via: "prompt", y: 210 }); // exact beats the earlier prefix match
		expect(run<ActionPoint>(pickerItemPointSnippet("Projects/Ar"))).toMatchObject({ via: "prompt", y: 110 });
		expect(run(pickerItemPointSnippet("Areas"))).toBeNull();
	});

	it("falls back to the inline suggest popup when no prompt is open", () => {
		document.body.innerHTML = `<div class="suggestion-container"><div class="suggestion-item">Inbox</div></div>`;
		expect(run<ActionPoint>(pickerItemPointSnippet("Inbox"))?.via).toBe("suggestion-container");
	});

	it("resets the UI: notices removed, dialogs closed, popups removed — the settings kept", () => {
		mount("modal", shell(hashiTab([])));
		const holder = document.createElement("div");
		holder.innerHTML = `<div class="notice-container"><div class="notice">IDE bridge token regenerated</div></div>` + modal("Regenerate token?", "") + `<div class="suggestion-container"><div class="suggestion-item">x</div></div>`;
		document.body.append(holder);
		let closed = 0;
		document.querySelector(".modal:not(.mod-settings) .modal-close-button")?.addEventListener("click", () => closed++);
		expect(run<ResetResult>(resetUiSnippet())).toEqual({ notices: 1, dialogs: 1, popups: 1 });
		expect(closed).toBe(1);
		expect(document.querySelector(".notice")).toBeNull();
		expect(document.querySelector(".mod-settings")).not.toBeNull();
		expect(run<ResetResult>(resetUiSnippet())).toEqual({ notices: 0, dialogs: 1, popups: 0 }); // jsdom: the click closes nothing
	});

	it("locates any selector's region and returns null past the matches", () => {
		document.body.innerHTML = `<div class="status-bar"><div class="hashi-status-bar-bridge">橋</div></div>`;
		expect(run<ActionPoint>(selectorPointSnippet(".hashi-status-bar-bridge"))).toMatchObject({ ...POINT, via: "selector" });
		expect(run(selectorPointSnippet(".hashi-status-bar-bridge", 1))).toBeNull();
	});
});

describe("menuStateSnippet (docs scenes: a menu wait that times out explains itself)", () => {
	const MENU = `<div class="menu"><div class="menu-item"><div class="menu-item-title"> Open chat window </div></div><div class="menu-item"><div class="menu-item-title">Settings</div></div></div>`;
	const vaultWith = (getConfig: (key: string) => unknown) => ({ vault: { getConfig } });

	it("lists the DOM menu's item titles and the nativeMenus config in effect", () => {
		document.body.innerHTML = MENU;
		const asked: string[] = [];
		g.app = vaultWith((key) => (asked.push(key), false));
		expect(run<MenuState>(menuStateSnippet())).toEqual({ titles: ["Open chat window", "Settings"], nativeMenus: false });
		expect(asked).toEqual(["nativeMenus"]);
	});

	it("names Obsidian's default when nativeMenus is unset (null: native menus on macOS, never in the DOM)", () => {
		g.app = vaultWith(() => null);
		expect(run<MenuState>(menuStateSnippet())).toEqual({ titles: [], nativeMenus: "null (Obsidian default: native on macOS)" });
	});

	it("still reports the titles when the config cannot be read", () => {
		document.body.innerHTML = MENU;
		expect(run<MenuState>(menuStateSnippet()).nativeMenus).toBe("unavailable");
		g.app = vaultWith(() => {
			throw new Error("boom");
		});
		expect(run<MenuState>(menuStateSnippet())).toEqual({ titles: ["Open chat window", "Settings"], nativeMenus: "error: boom" });
	});
});

describe("dragSettleSnippet (Obsidian's drop animation, 007 9.7/9.18)", () => {
	/*
	 * Third host run, 9.18: the delete click on the entry just dropped did nothing. Obsidian 1.15 (app.js Up/Nae)
	 * keeps the dropped item `.drag-ghost-hidden` (visibility: hidden — clicks fall through it) while a
	 * `.drag-reorder-ghost` clone animates to its place (150–320 ms), in the settings window's document.
	 */
	it("counts the drop ghosts and hidden dropped items in every document; 0 once the drop settled", () => {
		const doc = mount("window", shell(hashiTab(["c/", "a/"])));
		expect(run<number>(dragSettleSnippet())).toBe(0);
		const dropped = doc.querySelector(".mod-list .setting-item");
		dropped?.classList.add("drag-ghost-hidden");
		const ghost = doc.createElement("div");
		ghost.className = "drag-reorder-ghost is-settling";
		doc.body.append(ghost);
		expect(run<number>(dragSettleSnippet())).toBe(2);
		ghost.remove();
		dropped?.classList.remove("drag-ghost-hidden");
		expect(run<number>(dragSettleSnippet())).toBe(0);
	});
});

describe("Suggestions editor card buttons (007 9.20)", () => {
	const card = (id: string) =>
		`<div class="hashi-se-card" data-suggestion-id="${id}"><div class="hashi-se-meta">` +
		`<div class="hashi-se-field"><label>Template</label><button class="hashi-se-mini-pick">t_note.md</button></div>` +
		`<div class="hashi-se-field"><label>Location</label><button class="hashi-se-mini-pick">Atlas/</button></div></div>` +
		`<div class="hashi-se-tags"><span>Tags</span><button class="hashi-se-tag hashi-se-add">＋ tag</button></div></div>`;

	it("finds a field's button by its label and a button by its text, in the named card only", () => {
		document.body.innerHTML = card("S01") + card("S07");
		const location = run<ActionPoint>(suggestionCardButtonPointSnippet("S07", "Location"));
		expect(location).toMatchObject({ via: "field:Location", mainDocument: true });
		expect(run<ActionPoint>(suggestionCardButtonPointSnippet("S07", "＋ tag"))).toMatchObject({ via: "button" });
		const picked = document.querySelectorAll('[data-suggestion-id="S07"] button');
		picked[1]?.setAttribute("data-top", "300");
		expect(run<ActionPoint>(suggestionCardButtonPointSnippet("S07", "Location"))?.y).toBe(310);
		expect(run(suggestionCardButtonPointSnippet("S99", "Location"))).toBeNull();
		expect(run(suggestionCardButtonPointSnippet("S07", "Missing"))).toBeNull();
	});

	/** SuggestionsEditorView.renderSubtabs: one button per tab, "<label> · <count>", the shown one `is-active`. */
	const subtabs = (active: string) =>
		`<div class="hashi-se-subtabs">${["Daily · 2", "Suggestions · 7", "Proposed MOCs · 0"].map((t) => `<button class="hashi-se-subtab${t.startsWith(active) ? " is-active" : ""}" type="button">${t}</button>`).join("")}</div>`;

	it("locates an editor sub-tab by its label, says whether it is shown, null when absent (007 9.20)", () => {
		document.body.innerHTML = subtabs("Daily");
		expect(run<ActionPoint>(suggestionsSubtabPointSnippet("Suggestions"))).toMatchObject({ via: "subtab", mainDocument: true });
		expect(run<ActionPoint>(suggestionsSubtabPointSnippet("Daily"))).toMatchObject({ via: "subtab:active" });
		expect(run(suggestionsSubtabPointSnippet("Sugg"))).toBeNull();
		expect(run(suggestionsSubtabPointSnippet("Tag-Handler"))).toBeNull();
	});
});

describe("plugin settings and workspace setup snippets", () => {
	it("writes one Hashi setting in memory and saves it; false when Hashi is not loaded", async () => {
		let saved = 0;
		const settings: Record<string, unknown> = { suggestionsTagFilters: ["a/"] };
		g.app = { plugins: { plugins: { "miyo-tomo-hashi": { settings, saveSettings: async () => void saved++ } } } };
		expect(await runAsync<boolean>(setPluginSettingSnippet("suggestionsTagFilters", ["b/", "c/"]))).toBe(true);
		expect(settings["suggestionsTagFilters"]).toEqual(["b/", "c/"]);
		expect(saved).toBe(1);
		g.app = { plugins: { plugins: {} } };
		expect(await runAsync<boolean>(setPluginSettingSnippet("suggestionsTagFilters", []))).toBe(false);
	});

	/*
	 * Second host run (9.2, 9.8–9.11, 9.16, 9.18): a list written into plugin.settings did not show in the
	 * reopened tab — Obsidian renders a declarative tab from `settingItems`, which only `update()` refreshes
	 * (obsidian.d.ts SettingTab.update), so the seed must re-run Hashi's getSettingDefinitions.
	 */
	it("re-runs Hashi's settings tab definitions (update), found among the plugin tabs; null when there is no such tab", () => {
		const updated: string[] = [];
		const tab = (id: string) => ({ id, update: () => void updated.push(id) });
		g.app = { setting: { pluginTabs: [tab("other"), tab("miyo-tomo-hashi")], settingTabs: [] } };
		expect(run(updateSettingTabSnippet())).toBe("pluginTabs");
		expect(updated).toEqual(["miyo-tomo-hashi"]);
		g.app = { setting: { settingTabs: [tab("miyo-tomo-hashi")] } };
		expect(run(updateSettingTabSnippet())).toBe("settingTabs");
		expect(updated).toEqual(["miyo-tomo-hashi", "miyo-tomo-hashi"]);
		g.app = { setting: { pluginTabs: [tab("other")], settingTabs: [] } };
		expect(run(updateSettingTabSnippet())).toBeNull();
		g.app = {};
		expect(run(updateSettingTabSnippet())).toBeNull();
	});

	it("opens a vault file in a leaf; false when the file is missing", async () => {
		const opened: unknown[] = [];
		const file = { path: "Inbox/run_suggestions.md" };
		g.app = {
			vault: { getAbstractFileByPath: (p: string) => (p === file.path ? file : null) },
			workspace: { getLeaf: () => ({ openFile: async (f: unknown) => void opened.push(f) }) },
		};
		expect(await runAsync<boolean>(openFileSnippet(file.path))).toBe(true);
		expect(opened).toEqual([file]);
		expect(await runAsync<boolean>(openFileSnippet("Inbox/missing.md"))).toBe(false);
	});

	it("detaches the leaves of a view type and returns how many there were", () => {
		const detached: string[] = [];
		g.app = { workspace: { getLeavesOfType: (t: string) => (t === "miyo-suggestions-editor" ? [{ detach: () => detached.push("a") }, { detach: () => detached.push("b") }] : []) } };
		expect(run<number>(detachLeavesSnippet("miyo-suggestions-editor"))).toBe(2);
		expect(detached).toEqual(["a", "b"]);
		expect(run<number>(detachLeavesSnippet("other"))).toBe(0);
	});
});

describe("clipboard snippets", () => {
	afterEach(() => {
		dropRequire();
	});

	it("prefer Electron's clipboard (no focus needed)", async () => {
		fakeElectron({ clip: "before" });
		expect(await runAsync<string>(writeClipboardSnippet("new"))).toBe("electron");
		expect(await runAsync<ClipboardRead>(readClipboardSnippet())).toEqual({ via: "electron", text: "new" });
	});

	it("report an unavailable clipboard instead of throwing", async () => {
		const read = await runAsync<ClipboardRead>(readClipboardSnippet());
		expect(read.via === null || read.via === "navigator").toBe(true);
		if (read.via === null) expect(read.error).toBeTruthy();
	});
});

describe("hostile arguments are data, never code", () => {
	it("every builder embeds its strings as JSON literals", async () => {
		mount("modal", shell(hashiTab([])));
		const box = { clip: "" };
		fakeElectron(box);
		const snippets = [
			rowPartPointSnippet(HOSTILE, { kind: "button", label: HOSTILE }),
			focusRowInputSnippet(HOSTILE),
			selectOptionSnippet("Execution mode", HOSTILE),
			listAddPointSnippet(HOSTILE),
			listEntryPointSnippet("Tag filters", HOSTILE, { kind: "button", label: HOSTILE }),
			html5DragSnippet(HOSTILE, HOSTILE, HOSTILE),
			modalButtonPointSnippet(HOSTILE, HOSTILE),
			focusModalInputSnippet(HOSTILE),
			pickerItemPointSnippet(HOSTILE),
			navItemPointSnippet(HOSTILE),
			navItemProbeSnippet(HOSTILE),
			suggestionsSubtabPointSnippet(HOSTILE),
			groupPointSnippet(HOSTILE),
			searchHitPointSnippet(HOSTILE),
			rowInViewSnippet(HOSTILE),
			selectorPointSnippet(`[data-x=${JSON.stringify(HOSTILE)}]`),
			markSettingsDocumentSnippet(HOSTILE),
			suggestionCardButtonPointSnippet(HOSTILE, HOSTILE),
		];
		for (const s of snippets) expect(() => run(s)).not.toThrow();
		expect(await runAsync<string>(writeClipboardSnippet(HOSTILE))).toBe("electron");
		expect(box.clip).toBe(HOSTILE);
		expect(document.documentElement.getAttribute(TARGET_MARK)).toBe(HOSTILE);
		const settings: Record<string, unknown> = {};
		g.app = { plugins: { plugins: { "miyo-tomo-hashi": { settings, saveSettings: async () => undefined } } }, vault: { getAbstractFileByPath: () => null }, workspace: { getLeavesOfType: () => [] } };
		// @ts-expect-error -- not a PluginSettings key: a typo'd key fails to compile (npm run build gates this)
		expect(await runAsync<boolean>(setPluginSettingSnippet(HOSTILE, [HOSTILE]))).toBe(true);
		expect(settings[HOSTILE]).toEqual([HOSTILE]);
		expect(await runAsync<boolean>(openFileSnippet(HOSTILE))).toBe(false);
		expect(run<number>(detachLeavesSnippet(HOSTILE))).toBe(0);
		expect(g.__pwned).toBeUndefined();
		dropRequire();
	});
});
