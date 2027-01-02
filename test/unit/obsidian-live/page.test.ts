// @vitest-environment jsdom
/**
 * In-page snippets of the Obsidian live harness (spec 008 T2.1, SDD component
 * `page`), run in jsdom against markup mirrored from Hashi's settings code
 * (definitions.ts, rows.ts, HeaderSection.ts, statusBar.ts, StatusBarIcon.ts)
 * wrapped in Obsidian's core settings markup, with a fake `app`. Each settings
 * case runs in both modes: a modal in the main document and a window of its own.
 *
 * 007 row → snippet map (T2.1 self-audit, rows 1.1–10.2): every surface a row's
 * Expected column names maps to a snippet tested here. "driver" = T2.2: Input.*
 * click/type/toggle/select (its targets need a locator T2.2 adds), openTabById,
 * plugin disable, theme, drag, clipboard, disk reads. Standins, consoleTap and
 * fixtures/restart are Phase 1 / T2.3.
 *   1.1  header (identity, links, tagline, hankoAlt, first) + outline[0] = header
 *   1.2  header.count, .nameRepeated      1.3  header.border
 *   1.4  setSearchQuery + searchHits (no header text among the hits)
 *   1.5  header.count + settingsState.activeTab per cycle; consoleTap; driver: tab switch
 *   2.1  navItem (hashiGlyph, iconColor = a core entry's) + themeProbe light   2.2  same, dark
 *   2.3  navItem → null, navItem(core).iconClasses; driver: disable Hashi
 *   3.1  outline headings   3.2  heading names   3.3  outline rows / settingRow.group
 *   3.4  settingRow.desc + list (via next-group)   3.5  settingRow.desc   3.6  control.options
 *   4.1  settingRow control.value ×11 + token, list.entries ×2   4.5  same after restart
 *   4.2  settingRow control (value, label)   4.3  settingRow empty values + list.empty
 *   4.4  settingRow value, buttons (no save button); driver: type/toggle/select, disk read
 *   5.1–5.7  settingRow.error (in the row, else below it) + .invalid; driver: type, disk read
 *   5.8, 5.9  settingRow.error null; disk read   5.10–5.12  suggestions (items, selected)
 *   6.1  settingRow("Connection") desc + buttons   6.2  modals (picker open); driver: Connect
 *   6.3–6.5  manual (same settingRow reads)
 *   7.1–7.5  settingRow: Status desc, Enable value, Port disabled/value, token; standins;
 *            consoleTap (7.5 error once)
 *   7.6  settingRow.buttons ("Copied!" → "Copy"), notices (copy failure); driver: clipboard
 *   7.7  modals ("Regenerate token?" buttons) + token   7.8  notices + token; standins
 *   7.9  settingRow("Status").desc per cycle; consoleTap
 *   8.1–8.25  setSearchQuery + searchHits (tab, text)
 *   8.26  searchHits + pageActions searchHitPoint + settingsState.hashiTab + settingRow (row shown)
 *   9.1, 9.10, 9.18  list.empty   9.2  list.addLabel   9.3, 9.20  modals prompt items
 *   9.4–9.6, 9.8, 9.9, 9.14, 9.16, 9.18, 9.19  list.entries (+ disk read)
 *   9.7, 9.11  driver drag + list.entries   9.12, 9.13, 9.15, 9.17  modals (title, input,
 *            buttons, hints) + list.entries   9.20  driver: open a suggestions doc, its pickers
 *   10.1  disk read (manifest)   10.2  manual, not tested
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import "obsidian";
import {
	cleanStateSnippet,
	CLEAN_STATE_MARK,
	closeSettingsSnippet,
	HASHI_ICON_PATH_PREFIX,
	HASHI_TAB_ID,
	HASHI_TAB_NAME,
	headerSnippet,
	listSnippet,
	lit,
	modalsSnippet,
	navItemSnippet,
	navItemsSnippet,
	noticesSnippet,
	openSettingsSnippet,
	pageStateSnippet,
	searchHitsSnippet,
	setSearchQuerySnippet,
	settingRowSnippet,
	settingsOutlineSnippet,
	settingsStateSnippet,
	statusBarSnippet,
	suggestionsSnippet,
	themeProbeSnippet,
	undoCleanStateSnippet,
	type HeaderState,
	type ListState,
	type ModalState,
	type NavItemState,
	type NoticesState,
	type OutlineItem,
	type SearchHits,
	type SettingRow,
	type SettingsState,
	type StatusBarState,
	type SuggestionsState,
} from "../../obsidian-live/page";
import { HASHI_ICON_SVG } from "../../../src/settings/hashiIcon";

type Global = typeof globalThis & { app?: unknown };
const g = globalThis as Global;

/** Indirect eval: the snippet sees only globals, as in the Obsidian window. */
const run = <T>(expression: string): T => (0, eval)(expression) as T;

/** JSON round trip: what CDP `returnByValue` hands back. */
const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

interface FakeView {
	closed: boolean;
	close?: () => void;
	getComputedStyle?: (el: Element) => CSSStyleDeclaration;
}

/** The document of another window (settings, popout); jsdom gives a created document no window. */
/**
 * A popout window's own `getComputedStyle`, faked for a document that has no
 * window. jsdom 31 no longer computes styles for an element of another document
 * (every property reads ""), so the main window's result is only the fallback
 * and the element's inline style wins, which is what a real popout reports for
 * the inline values these tests set.
 */
function popoutComputedStyle(el: Element): CSSStyleDeclaration {
	const computed = window.getComputedStyle(el);
	const inline = (el as HTMLElement).style;
	return new Proxy(computed, {
		get(target, prop) {
			const own = typeof prop === "string" ? (inline as unknown as Record<string, unknown>)[prop] : undefined;
			if (typeof own === "string" && own !== "") return own;
			const value: unknown = Reflect.get(target, prop, target);
			return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
		},
	});
}

function otherDocument(title: string, view: FakeView = { closed: false }): Document {
	const doc = document.implementation.createHTMLDocument(title);
	Object.defineProperty(doc, "defaultView", { get: () => view });
	return doc;
}

// ── Markup mirrored from Hashi's settings code ────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** One Setting row: Obsidian's `.setting-item` with info + control. */
function row(name: string, opts: { desc?: string; control?: string; cls?: string; extra?: string } = {}): string {
	return `<div class="setting-item${opts.cls ? " " + opts.cls : ""}"><div class="setting-item-info"><div class="setting-item-name">${esc(name)}</div><div class="setting-item-description">${esc(opts.desc ?? "")}</div></div><div class="setting-item-control">${opts.control ?? ""}</div>${opts.extra ?? ""}</div>`;
}
const heading = (name: string) => `<div class="setting-item setting-item-heading"><div class="setting-item-info"><div class="setting-item-name">${esc(name)}</div><div class="setting-item-description"></div></div><div class="setting-item-control"></div></div>`;
const group = (head: string | null, rows: string) => `<div class="setting-group">${head === null ? "" : heading(head)}<div class="setting-items">${rows}</div></div>`;
const text = (value: string, placeholder = "") => `<input type="text" placeholder="${esc(placeholder)}" value="${esc(value)}">`;
/** Obsidian 1.16's folder field: a combobox button whose label holds the path in parts (none: empty). */
function folderCombobox(path: string): string {
	const parts = path === "" ? [] : path.split("/");
	const spans = parts.map((part, index) =>
		index === parts.length - 1
			? `<span class="file-combobox-name">${esc(part)}</span>`
			: `<span class="file-combobox-dir${index === 0 ? " mod-first" : ""}">${esc(part)}</span><span class="file-combobox-sep">/</span>`,
	);
	return `<div class="combobox-button mod-folder mod-clearable" tabindex="0"><div class="combobox-button-label" placeholder="No folder selected">${spans.join("")}</div></div>`;
}
const toggle = (on: boolean) => `<div class="checkbox-container${on ? " is-enabled" : ""}"><input type="checkbox"${on ? " checked" : ""}></div>`;
const dropdown = (options: Record<string, string>, value: string) =>
	`<select class="dropdown">${Object.entries(options).map(([v, l]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
const button = (label: string, cls = "") => `<button${cls ? ` class="${cls}"` : ""}>${esc(label)}</button>`;

/** HeaderSection.render into the header row (rows.ts hides the infoEl). */
const HEADER = `<div class="setting-item hashi-settings-header"><div class="setting-item-info" hidden><div class="setting-item-name">MiYo Tomo Hashi</div><div class="setting-item-description"></div></div><div class="setting-item-control"></div>
	<div class="hashi-header-text"><div class="hashi-header-identity"><span class="hashi-plugin-name">MiYo Tomo Hashi</span><span> v0.33.4</span><span class="hashi-header-sep"> · </span><a href="https://www.mmomm.org">Marcus Breiden</a><span class="hashi-header-sep"> · </span><a href="https://github.com/MMoMM-org/miyo-tomo-hashi">Documentation</a></div>
	<p class="hashi-tagline">Bridge to your Tomo session — chat, review, run.</p></div><img class="hashi-header-hanko" alt="MiYo Tomo Hashi hanko"></div>`;

interface TabOptions {
	portDisabled?: boolean;
	enabled?: boolean;
	portError?: string;
	tags?: string[];
}

/** The Hashi tab as definitions.ts lays it out. */
function hashiTab(o: TabOptions = {}): string {
	const tags = o.tags ?? [];
	const portError = o.portError ? `<div class="setting-item-error-hint mod-error">${esc(o.portError)}</div>` : "";
	return [
		HEADER,
		group("Tomo chat", row("Container component", { desc: "Docker label value matched as miyo.component=<value>.", control: text("tomo", "tomo") }) + row("Connection", { desc: "Disconnected", control: button("Connect") })),
		group(
			"Tomo context",
			row("Status", { desc: "Stopped" }) +
				row("Enable", { desc: "Run the bridge server.", control: toggle(o.enabled ?? false) }) +
				row("Port", { desc: "1024–65535, not 23026 (Kado). Locked while the bridge is running.", control: `<input type="number" value="23027"${o.portDisabled ? " disabled" : ""}${o.portError ? ' aria-invalid="true"' : ""}>${portError}` }) +
				row("Auth token", { cls: "hashi-ide-bridge-token-row", control: button("Copy") + button("Regenerate"), extra: `<span class="hashi-ide-bridge-token">tok-123</span>` }),
		),
		group(
			"Instruction executor",
			row("Tomo inbox folder", { desc: "Vault-relative path to the folder watched for _instructions.json files.", control: text("") }) +
				row("Execution mode", { desc: "How the executor presents a run before executing.", control: dropdown({ confirm: "Confirm before run", "auto-run": "Auto-run with preview", silent: "Silent" }, "confirm") }),
		),
		group(null, row("Location folders", { desc: "Limit the location picker to these folders (subfolders included). Empty = all folders." })),
		`<div class="setting-group mod-list"><div class="setting-group-header"><div class="clickable-icon" aria-label="Add folder"></div></div><div class="setting-items"><div class="setting-list-empty">All folders are offered.</div></div></div>`,
		group(null, row("Tag filters", { desc: "Limit the tag picker to these tag prefixes (e.g. topic/). Empty = all tags." })),
		`<div class="setting-group mod-list"><div class="setting-group-header"><div class="clickable-icon" aria-label="Add tag filter"></div></div><div class="setting-items">${
			tags.length === 0 ? `<div class="setting-list-empty">All tags are offered.</div>` : tags.map((t) => row(t, { control: `<div class="clickable-icon" aria-label="Delete"></div>` })).join("")
		}</div></div>`,
	].join("");
}

/**
 * Obsidian 1.15.0 list markup, INFERRED from the first host run (output/20261211-093113), not observed:
 * - 4.3/9.x: an empty list's reader saw ONE `.setting-item` whose `.setting-item-name` is the empty-state
 *   text (`entries: ["All folders are offered."], entriesVia: "setting-item", rawItems: 1`), so the empty
 *   state is a plain setting row; its class is unknown (none assumed here).
 * - 3.1/3.2: the outline found two extra headings with an EMPTY name after the last group (3.3/3.4 passed),
 *   i.e. each list's header (the desktop `+`, `addItem.name` as its tooltip) is a `.setting-item-heading`
 *   row without a name, outside `.setting-items` (an empty list read rawItems 1, the add button was found).
 * The discovery probe and the 9.1 log line confirm or correct this on the next host run.
 */
const list115 = (addLabel: string, empty: string, entries: string[]) =>
	`<div class="setting-group">${row("", { cls: "setting-item-heading", control: `<div class="clickable-icon extra-setting-button" aria-label="${esc(addLabel)}"></div>` })}<div class="setting-items">${
		entries.length === 0
			? row(empty)
			: entries.map((e) => row(e, { control: `<div class="clickable-icon" aria-label="Delete"></div><div class="setting-drag-handle"></div>` })).join("")
	}</div></div>`;

/** The Hashi tab as Obsidian 1.15.0 renders it (inferred list markup, see list115). */
function hashiTab115(o: { folders?: string[]; tags?: string[] } = {}): string {
	return hashiTab()
		.replace(/<div class="setting-group mod-list"><div class="setting-group-header"><div class="clickable-icon" aria-label="Add folder">[\s\S]*?<\/div><\/div><\/div>/, list115("Add folder", "All folders are offered.", o.folders ?? []))
		.replace(/<div class="setting-group mod-list"><div class="setting-group-header"><div class="clickable-icon" aria-label="Add tag filter">[\s\S]*$/, list115("Add tag filter", "All tags are offered.", o.tags ?? []));
}

const ICON = `<svg class="svg-icon ${HASHI_TAB_ID}" viewBox="0 0 100 100">${HASHI_ICON_SVG}</svg>`;

/** Obsidian's settings shell around the active tab's content. */
function settingsShell(content: string, active: "hashi" | "general" = "hashi", searchResults = ""): string {
	return `<div class="modal-container mod-dim"><div class="modal-bg"></div><div class="modal mod-settings mod-sidebar-layout">
		<div class="vertical-tab-header">
			<div class="setting-search-container"><div class="search-input-container"><input type="search"></div></div>
			${searchResults}
			<div class="vertical-tab-nav-item${active === "general" ? " is-active" : ""}"><div class="vertical-tab-nav-item-icon"><svg class="svg-icon lucide-settings"></svg></div>General</div>
			<div class="vertical-tab-nav-item${active === "hashi" ? " is-active" : ""}"><div class="vertical-tab-nav-item-icon">${ICON}</div>${HASHI_TAB_NAME}</div>
		</div>
		<div class="vertical-tab-content-container"><div class="vertical-tab-content">${content}</div></div>
	</div></div>`;
}

type Mode = "modal" | "window";

/** Mounts the settings in the main document (modal) or in a document of their own (window); returns that document. */
function mountSettings(mode: Mode, markup: string, appExtra: Record<string, unknown> = {}): Document {
	const doc = mode === "modal" ? document : otherDocument("Settings", { closed: false, getComputedStyle: popoutComputedStyle });
	const holder = doc.createElement("div");
	holder.innerHTML = markup;
	doc.body.append(holder);
	g.app = { workspace: {}, setting: { containerEl: doc.querySelector(".modal-container"), close: () => undefined }, ...appExtra };
	return doc;
}

const MODES: Mode[] = ["modal", "window"];

afterEach(() => {
	document.head.innerHTML = "";
	document.body.innerHTML = "";
	document.body.className = "";
	delete g.app;
});

describe("lit and constants", () => {
	it("embeds values as JSON literals, never as code", () => {
		expect(lit('a"); alert(1); ("')).toBe('"a\\"); alert(1); (\\""');
		expect(run<string>(lit("x`${y}`"))).toBe("x`${y}`");
	});

	it("escapes <, >, / and line separators yet evaluates to the same value", () => {
		const tricky = "</script><!-- a/b \u2028\u2029";
		const literal = lit(tricky);
		expect(literal).not.toMatch(/[<>/\u2028\u2029]/);
		expect(run<string>(literal)).toBe(tricky);
		expect(run<{ p: string }>(`(${lit({ p: "x/y" })})`)).toEqual({ p: "x/y" });
		expect(lit(undefined)).toBe("undefined");
	});

	it("names Hashi's tab after the manifest and recognises the 橋 icon path", () => {
		const manifest = JSON.parse(readFileSync(path.resolve(__dirname, "../../../manifest.json"), "utf8")) as { id: string; name: string };
		expect(HASHI_TAB_ID).toBe(manifest.id);
		expect(HASHI_TAB_NAME).toBe(manifest.name);
		expect(HASHI_ICON_SVG).toContain(`d="${HASHI_ICON_PATH_PREFIX}`);
	});
});

describe("settingsStateSnippet (ADR-11 settings location)", () => {
	it("reports closed settings without app or DOM", () => {
		expect(run<SettingsState>(settingsStateSnippet())).toEqual({ open: false, mode: null, via: null, mainDocument: null, activeTab: "", hashiTab: false });
	});

	it("finds a settings modal in the main document through app.setting", () => {
		mountSettings("modal", settingsShell(hashiTab()));
		expect(run<SettingsState>(settingsStateSnippet())).toEqual({ open: true, mode: "modal", via: "app.setting.containerEl", mainDocument: true, activeTab: HASHI_TAB_NAME, hashiTab: true });
	});

	it("finds a settings window of its own through app.setting", () => {
		mountSettings("window", settingsShell(hashiTab()));
		expect(run<SettingsState>(settingsStateSnippet())).toMatchObject({ open: true, mode: "window", via: "app.setting.containerEl", mainDocument: false, hashiTab: true });
	});

	it("falls back to app.setting.modalEl, then to the DOM when app is missing", () => {
		mountSettings("modal", settingsShell(hashiTab()));
		g.app = { workspace: {}, setting: { containerEl: null, modalEl: document.querySelector(".modal.mod-settings") } };
		expect(run<SettingsState>(settingsStateSnippet()).via).toBe("app.setting.modalEl");
		delete g.app;
		expect(run<SettingsState>(settingsStateSnippet())).toMatchObject({ open: true, mode: "modal", via: "dom:.modal.mod-settings" });
	});

	it("reaches a settings window held as a workspace popout", () => {
		const popout = otherDocument("popout");
		popout.body.innerHTML = settingsShell(hashiTab());
		g.app = { workspace: { floatingSplit: { children: [{ doc: popout }] } } };
		expect(run<SettingsState>(settingsStateSnippet())).toMatchObject({ open: true, mode: "window", via: "dom:.modal.mod-settings" });
	});

	it("skips the document of a closed window", () => {
		const closed = otherDocument("closed settings", { closed: true });
		closed.body.innerHTML = settingsShell(hashiTab());
		g.app = { workspace: { floatingSplit: { children: [{ doc: closed }] } } };
		expect(run<SettingsState>(settingsStateSnippet()).open).toBe(false);
	});

	it("tells another active tab from Hashi's", () => {
		mountSettings("modal", settingsShell(row("Vim key bindings"), "general"));
		expect(run<SettingsState>(settingsStateSnippet())).toMatchObject({ open: true, activeTab: "General", hashiTab: false });
	});
});

describe("openSettingsSnippet / closeSettingsSnippet", () => {
	it("opens at Hashi's tab id, and reports false without app.setting", () => {
		const calls: string[] = [];
		g.app = { setting: { open: () => calls.push("open"), openTabById: (id: string) => calls.push(id) } };
		expect(run<boolean>(openSettingsSnippet("hashi"))).toBe(true);
		expect(run<boolean>(openSettingsSnippet("first"))).toBe(true);
		expect(calls).toEqual(["open", HASHI_TAB_ID, "open"]);
		delete g.app;
		expect(run<boolean>(openSettingsSnippet("hashi"))).toBe(false);
	});

	it("closes the settings' own window too, never a workspace popout", () => {
		const closed: string[] = [];
		const settingsDoc = otherDocument("settings", { closed: false, close: () => closed.push("settings window") });
		settingsDoc.body.innerHTML = settingsShell(hashiTab());
		g.app = { workspace: {}, setting: { containerEl: settingsDoc.querySelector(".modal-container"), close: () => closed.push("app.setting.close") } };
		expect(run<boolean>(closeSettingsSnippet())).toBe(true);
		expect(closed).toEqual(["app.setting.close", "settings window"]);

		closed.length = 0;
		const popout = otherDocument("popout", { closed: false, close: () => closed.push("popout") });
		popout.body.innerHTML = settingsShell(hashiTab());
		g.app = { workspace: { floatingSplit: { children: [{ doc: popout }] } }, setting: { containerEl: popout.querySelector(".modal-container"), close: () => closed.push("app.setting.close") } };
		run(closeSettingsSnippet());
		expect(closed).toEqual(["app.setting.close"]);
	});

	it("reports false when the settings are not open", () => {
		g.app = { workspace: {}, setting: { close: () => undefined } };
		expect(run<boolean>(closeSettingsSnippet())).toBe(false);
	});
});

describe.each(MODES)("settingRowSnippet (%s)", (mode) => {
	it("reads a text row: name, description, group, value, placeholder", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		const r = run<SettingRow>(settingRowSnippet("Container component"));
		expect(r).toMatchObject({ name: "Container component", group: "Tomo chat", control: { kind: "text", value: "tomo", placeholder: "tomo", disabled: false }, buttons: [], error: null, invalid: false, token: null, mainDocument: mode === "modal" });
		expect(r.desc).toContain("miyo.component=<value>");
		expect(roundTrip(r)).toEqual(r);
	});

	it("reads Obsidian 1.16's folder combobox: the chosen folder's whole path, or empty for none", () => {
		mountSettings(mode, settingsShell(row("Tomo inbox folder", { control: folderCombobox("Inbox") }) + row("Hooks directory", { control: folderCombobox("Scripts/hooks") }) + row("Template folder", { control: folderCombobox("") })));
		expect(run<SettingRow>(settingRowSnippet("Tomo inbox folder")).control).toEqual({ kind: "folder", value: "Inbox", disabled: false, placeholder: "No folder selected" });
		expect(run<SettingRow>(settingRowSnippet("Hooks directory")).control.value).toBe("Scripts/hooks");
		expect(run<SettingRow>(settingRowSnippet("Template folder")).control.value).toBe("");
	});

	it("reads a status row's description and button (Connection)", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		expect(run<SettingRow>(settingRowSnippet("Connection"))).toMatchObject({ desc: "Disconnected", control: { kind: "none", value: null }, buttons: [{ label: "Connect", disabled: false }] });
	});

	it("reads a toggle off and on", () => {
		mountSettings(mode, settingsShell(hashiTab({ enabled: false })));
		expect(run<SettingRow>(settingRowSnippet("Enable")).control).toEqual({ kind: "toggle", value: false, disabled: false });
		document.body.innerHTML = "";
		mountSettings(mode, settingsShell(hashiTab({ enabled: true })));
		expect(run<SettingRow>(settingRowSnippet("Enable")).control.value).toBe(true);
	});

	it("reads a toggle from its is-enabled class only, never from the hidden checkbox's checked state", () => {
		// Obsidian 1.15 ToggleComponent keeps its value in `is-enabled` and never syncs the
		// hidden input: a label click flips `input.checked` natively, so after a toggle was
		// rendered on and clicked off, the box is checked while the toggle is off (host run 3).
		const doc = mountSettings(mode, settingsShell(hashiTab({ enabled: true })));
		const box = doc.querySelector<HTMLInputElement>(".checkbox-container input[type=checkbox]");
		if (box === null) throw new Error("no toggle checkbox in the fixture");
		box.closest(".checkbox-container")?.classList.remove("is-enabled");
		box.checked = true;
		expect(run<SettingRow>(settingRowSnippet("Enable")).control.value).toBe(false);
		box.closest(".checkbox-container")?.classList.add("is-enabled");
		box.checked = false;
		expect(run<SettingRow>(settingRowSnippet("Enable")).control.value).toBe(true);
	});

	it("reads a dropdown's value, label and options", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		expect(run<SettingRow>(settingRowSnippet("Execution mode")).control).toEqual({
			kind: "dropdown",
			value: "confirm",
			label: "Confirm before run",
			disabled: false,
			options: [
				{ value: "confirm", label: "Confirm before run" },
				{ value: "auto-run", label: "Auto-run with preview" },
				{ value: "silent", label: "Silent" },
			],
		});
	});

	it("reads a number control, its lock and an inline error", () => {
		mountSettings(mode, settingsShell(hashiTab({ portDisabled: true, portError: "Port 23026 is reserved for Kado." })));
		const r = run<SettingRow>(settingRowSnippet("Port"));
		expect(r.control).toMatchObject({ kind: "number", value: "23027", disabled: true });
		expect(r.error).toEqual({ text: "Port 23026 is reserved for Kado.", via: "setting-item-error-hint.mod-error" });
		expect(r.invalid).toBe(true);
	});

	it("finds an inline error rendered below the row, never the next row's (ADR-11 fallback, 5.1–5.7)", () => {
		const doc = mountSettings(mode, settingsShell(hashiTab()));
		const portRow = [...doc.querySelectorAll(".setting-item")].find((el) => el.querySelector(".setting-item-name")?.textContent === "Port");
		portRow?.insertAdjacentHTML("afterend", `<div class="setting-item-error">Port 23026 is reserved for Kado.</div>`);
		expect(run<SettingRow>(settingRowSnippet("Port")).error).toEqual({ text: "Port 23026 is reserved for Kado.", via: "below:setting-item-error" });
		expect(run<SettingRow>(settingRowSnippet("Enable")).error).toBeNull();
		expect(run<SettingRow>(settingRowSnippet("Auth token")).error).toBeNull();
	});

	it("reports no error for an empty or hidden error element (5.4, 5.8, 5.9)", () => {
		const doc = mountSettings(mode, settingsShell(hashiTab()));
		const input = doc.querySelector(".setting-item input[type=text]");
		input?.insertAdjacentHTML("afterend", `<div class="setting-item-error"></div><div class="mod-warning" hidden>Invalid path (absolute path)</div>`);
		expect(run<SettingRow>(settingRowSnippet("Container component")).error).toBeNull();
	});

	it("reads the auth token and its buttons", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		expect(run<SettingRow>(settingRowSnippet("Auth token"))).toMatchObject({ token: "tok-123", buttons: [{ label: "Copy" }, { label: "Regenerate" }] });
	});

	it("returns null for a missing row, a heading, the hidden header name, and another tab", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		expect(run(settingRowSnippet("No such setting"))).toBeNull();
		expect(run(settingRowSnippet("Tomo chat"))).toBeNull();
		expect(run(settingRowSnippet(HASHI_TAB_NAME))).toBeNull();
		document.body.innerHTML = "";
		mountSettings(mode, settingsShell(row("Container component"), "general"));
		expect(run(settingRowSnippet("Container component"))).toBeNull();
	});
});

describe.each(MODES)("header, outline and lists (%s)", (mode) => {
	it("reads the header: one, first, identity, tagline, hanko, name not repeated", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		const h = run<HeaderState>(headerSnippet());
		expect(h).toEqual({
			count: 1,
			identity: "MiYo Tomo Hashi v0.33.4 · Marcus Breiden · Documentation",
			tagline: "Bridge to your Tomo session — chat, review, run.",
			hankoAlt: "MiYo Tomo Hashi hanko",
			links: [
				{ text: "Marcus Breiden", href: "https://www.mmomm.org" },
				{ text: "Documentation", href: "https://github.com/MMoMM-org/miyo-tomo-hashi" },
			],
			first: true,
			nameRepeated: false,
			border: { top: { width: "0px", style: "none" }, bottom: { width: "0px", style: "none" } },
		});
	});

	it("reads the header row's top and bottom border so a check can assert the divider (007 1.3)", () => {
		const doc = mountSettings(mode, settingsShell(hashiTab()));
		const header = doc.querySelector<HTMLElement>(".hashi-settings-header");
		header?.style.setProperty("border-top", "1px solid red");
		header?.style.setProperty("border-bottom", "2px dashed red");
		expect(run<HeaderState>(headerSnippet()).border).toEqual({ top: { width: "1px", style: "solid" }, bottom: { width: "2px", style: "dashed" } });
	});

	it("notices a second header and a repeated plugin name", () => {
		mountSettings(mode, settingsShell(HEADER + hashiTab() + row(HASHI_TAB_NAME)));
		expect(run<HeaderState>(headerSnippet())).toMatchObject({ count: 2, nameRepeated: true });
	});

	it("lists the tab top to bottom: header, headings, visible rows", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		const outline = run<OutlineItem[]>(settingsOutlineSnippet());
		expect(outline[0]).toEqual({ kind: "header", name: "", desc: "" });
		expect(outline.filter((i) => i.kind === "heading").map((i) => i.name)).toEqual(["Tomo chat", "Tomo context", "Instruction executor"]);
		expect(outline.filter((i) => i.kind === "row").map((i) => i.name)).toEqual([
			"Container component", "Connection", "Status", "Enable", "Port", "Auth token", "Tomo inbox folder", "Execution mode", "Location folders", "Tag filters",
		]);
	});

	it("reads an empty list's state and add label, and a list's entries", () => {
		mountSettings(mode, settingsShell(hashiTab({ tags: ["a/", "b/"] })));
		expect(run<ListState>(listSnippet("Location folders"))).toEqual({ entries: [], empty: "All folders are offered.", addLabel: "Add folder", via: "next-group", entriesVia: "none", emptyVia: "element", rawItems: 1 });
		expect(run<ListState>(listSnippet("Tag filters"))).toEqual({ entries: ["a/", "b/"], empty: null, addLabel: "Add tag filter", via: "next-group", entriesVia: "setting-item", emptyVia: null, rawItems: 2 });
	});

	it("falls back to the list's direct children when entries are not .setting-item rows", () => {
		const entry = (t: string) => `<div class="mobile-option-setting-item"><span class="mobile-option-setting-item-name">${t}</span><div class="clickable-icon" aria-label="Delete"></div></div>`;
		const unknownList = `<div class="setting-group mod-list"><div class="setting-group-header"><div class="clickable-icon" aria-label="Add tag filter"></div></div><div class="setting-items">${entry("a/")}${entry("b/")}</div></div>`;
		const tab = hashiTab().replace(/<div class="setting-group mod-list"><div class="setting-group-header"><div class="clickable-icon" aria-label="Add tag filter">[\s\S]*$/, unknownList);
		mountSettings(mode, settingsShell(tab));
		expect(run<ListState>(listSnippet("Tag filters"))).toEqual({ entries: ["a/", "b/"], empty: null, addLabel: "Add tag filter", via: "next-group", entriesVia: "children", emptyVia: null, rawItems: 2 });
	});

	it("1.15 (inferred): an empty list's empty-state row is not an entry; the empty state is read from it", () => {
		mountSettings(mode, settingsShell(hashiTab115()));
		expect(run<ListState>(listSnippet("Location folders"))).toEqual({ entries: [], empty: "All folders are offered.", addLabel: "Add folder", via: "next-group", entriesVia: "none", emptyVia: "no-controls", rawItems: 1 });
		expect(run<ListState>(listSnippet("Tag filters"))).toMatchObject({ entries: [], empty: "All tags are offered.", addLabel: "Add tag filter" });
	});

	it("1.15 (inferred): entries with Delete and drag handle are read, a lone entry included", () => {
		mountSettings(mode, settingsShell(hashiTab115({ folders: ["Projects"], tags: ["a/", "b/"] })));
		expect(run<ListState>(listSnippet("Location folders"))).toEqual({ entries: ["Projects"], empty: null, addLabel: "Add folder", via: "next-group", entriesVia: "setting-item", emptyVia: null, rawItems: 1 });
		expect(run<ListState>(listSnippet("Tag filters"))).toMatchObject({ entries: ["a/", "b/"], empty: null });
	});

	it("an empty-state row marked by an `empty` class is not an entry even with an icon in it", () => {
		const emptyRow = row("All folders are offered.", { cls: "mod-empty", control: `<div class="clickable-icon" aria-label="Info"></div>` });
		mountSettings(mode, settingsShell(hashiTab115().replace(row("All folders are offered."), emptyRow)));
		expect(run<ListState>(listSnippet("Location folders"))).toMatchObject({ entries: [], empty: "All folders are offered.", emptyVia: "class" });
	});

	it("1.15 (inferred): the outline reports a list's nameless header as its list header, not as a heading", () => {
		mountSettings(mode, settingsShell(hashiTab115({ tags: ["a/"] })));
		const outline = run<OutlineItem[]>(settingsOutlineSnippet());
		expect(outline.filter((i) => i.kind === "heading").map((i) => i.name)).toEqual(["Tomo chat", "Tomo context", "Instruction executor"]);
		expect(outline.filter((i) => i.kind === "list-header")).toEqual([
			{ kind: "list-header", name: "Add folder", desc: "" },
			{ kind: "list-header", name: "Add tag filter", desc: "" },
		]);
		expect(outline.filter((i) => i.kind === "row").map((i) => i.name)).toEqual([
			"Container component", "Connection", "Status", "Enable", "Port", "Auth token", "Tomo inbox folder", "Execution mode", "Location folders", "All folders are offered.", "Tag filters", "a/",
		]);
	});

	it("reports a nameless heading as a list header when the list's + sits elsewhere in its group", () => {
		const elsewhere = `<div class="setting-group">${heading("")}<div class="setting-group-header"><div class="clickable-icon" aria-label="Add folder"></div></div><div class="setting-items">${row("All folders are offered.")}</div></div>`;
		mountSettings(mode, settingsShell(hashiTab() + elsewhere));
		expect(run<OutlineItem[]>(settingsOutlineSnippet()).filter((i) => i.kind === "list-header")).toEqual([{ kind: "list-header", name: "Add folder", desc: "" }]);
	});

	it("still reports a nameless heading outside a list as an (empty) heading", () => {
		mountSettings(mode, settingsShell(hashiTab() + group("", row("Orphan"))));
		expect(run<OutlineItem[]>(settingsOutlineSnippet()).filter((i) => i.kind === "heading").map((i) => i.name)).toEqual(["Tomo chat", "Tomo context", "Instruction executor", ""]);
	});

	it("returns null / [] when the tab is not shown", () => {
		mountSettings(mode, settingsShell(row("Vim key bindings"), "general"));
		expect(run(headerSnippet())).toBeNull();
		expect(run(settingsOutlineSnippet())).toEqual([]);
		expect(run(listSnippet("Location folders"))).toBeNull();
	});
});

describe.each(MODES)("settings search (%s)", (mode) => {
	/** The 1.15.0 result markup (manabi host probe). */
	const RESULTS = `<div class="setting-search-results">
		<div class="setting-search-result-group"><div class="vertical-tab-nav-item setting-search-result-tab"><div class="setting-search-result-tab-label">Other plugin</div></div>
			<div class="setting-search-result-group-items"><div class="vertical-tab-nav-item setting-search-result-item">Port</div></div></div>
		<div class="setting-search-result-group"><div class="vertical-tab-nav-item setting-search-result-tab"><div class="setting-search-result-tab-label">${HASHI_TAB_NAME}</div></div>
			<div class="setting-search-result-group-items"><div class="vertical-tab-nav-item setting-search-result-item">Hooks directory</div><div class="vertical-tab-nav-item setting-search-result-item">Port</div></div></div>
	</div>`;

	it("lists hits by tab from the grouped markup", () => {
		mountSettings(mode, settingsShell(hashiTab(), "hashi", RESULTS));
		const hits = run<SearchHits>(searchHitsSnippet());
		expect(hits).toEqual({ via: "groups", query: "", hits: [{ tab: "Other plugin", text: "Port" }, { tab: HASHI_TAB_NAME, text: "Hooks directory" }, { tab: HASHI_TAB_NAME, text: "Port" }] });
	});

	it("falls back to generic search-result leaves (ADR-11) and reports none", () => {
		mountSettings(mode, settingsShell(hashiTab(), "hashi", `<div class="search-results"><div class="search-result-row">Port</div></div>`));
		expect(run<SearchHits>(searchHitsSnippet())).toEqual({ via: "generic", query: "", hits: [{ tab: "", text: "Port" }] });
		document.body.innerHTML = "";
		mountSettings(mode, settingsShell(hashiTab()));
		expect(run<SearchHits>(searchHitsSnippet())).toEqual({ via: "none", query: "", hits: [] });
	});

	it("reports the query the search input shows with the hits (T3.5: settle only on the current query)", () => {
		mountSettings(mode, settingsShell(hashiTab(), "hashi", RESULTS));
		run<boolean>(setSearchQuerySnippet("port"));
		expect(run<SearchHits>(searchHitsSnippet()).query).toBe("port");
		document.body.innerHTML = "";
		delete g.app;
		document.body.innerHTML = `<div class="search-results"><div class="search-result-row">Port</div></div>`;
		expect(run<SearchHits>(searchHitsSnippet())).toEqual({ via: "generic", query: null, hits: [{ tab: "", text: "Port" }] });
	});

	it("types a query into the search input with an input event", () => {
		const doc = mountSettings(mode, settingsShell(hashiTab()));
		const input = doc.querySelector<HTMLInputElement>(".setting-search-container input");
		const seen: string[] = [];
		input?.addEventListener("input", () => seen.push(input.value));
		expect(run<boolean>(setSearchQuerySnippet("websocket"))).toBe(true);
		expect(seen).toEqual(["websocket"]);
	});

	it("finds the Hashi nav icon with the 橋 glyph", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		const nav = run<NavItemState>(navItemSnippet());
		expect(nav).toMatchObject({ name: HASHI_TAB_NAME, active: true, iconClasses: [HASHI_TAB_ID], hashiGlyph: true, mainDocument: mode === "modal" });
		expect(run<NavItemState>(navItemSnippet("General"))).toMatchObject({ iconClasses: ["lucide-settings"], hashiGlyph: false });
	});
});

describe("navItemSnippet without Hashi", () => {
	it("returns null when the entry is absent (007 2.3) and ignores search-result nav items", () => {
		mountSettings("modal", settingsShell(row("x"), "general").replace(new RegExp(`<div class="vertical-tab-nav-item"><div class="vertical-tab-nav-item-icon"><svg class="svg-icon ${HASHI_TAB_ID}"[\\s\\S]*?</svg></div>${HASHI_TAB_NAME}</div>`), ""));
		expect(run(navItemSnippet())).toBeNull();
		document.body.innerHTML = `<div class="setting-search-result-group"><div class="vertical-tab-nav-item setting-search-result-item">${HASHI_TAB_NAME}</div></div>`;
		expect(run(navItemSnippet())).toBeNull();
	});
});

describe("statusBarSnippet", () => {
	it("reads 友 and 橋 state classes and labels", () => {
		document.body.innerHTML = `<div class="status-bar">
			<div class="status-bar-item hashi-status-bar is-disconnected" role="button" aria-label="Tomo: disconnected | IDE Bridge: listening :23027"><span class="hashi-status-bar-glyph">友</span><span class="hashi-status-bar-indicator"></span></div>
			<div class="status-bar-item hashi-status-bar-bridge is-running" role="status" aria-label="Hashi: running — 1 of 3 actions"><span class="hashi-status-bar-bridge-glyph">橋</span><span class="hashi-status-bar-bridge-sr">Hashi running</span></div>
		</div>`;
		const state = run<StatusBarState>(statusBarSnippet());
		expect(state).toEqual({
			tomo: { state: "is-disconnected", label: "Tomo: disconnected | IDE Bridge: listening :23027" },
			executor: { state: "is-running", label: "Hashi: running — 1 of 3 actions", announcement: "Hashi running" },
		});
		expect(roundTrip(state)).toEqual(state);
	});

	it("reports null items when the status bar has none", () => {
		expect(run<StatusBarState>(statusBarSnippet())).toEqual({ tomo: null, executor: null });
	});
});

describe.each(MODES)("modalsSnippet (%s)", (mode) => {
	it("lists dialogs over the settings, never the settings modal itself", () => {
		const doc = mountSettings(mode, settingsShell(hashiTab()));
		expect(run<ModalState[]>(modalsSnippet())).toEqual([]);
		const holder = doc.createElement("div");
		holder.innerHTML = `<div class="modal-container"><div class="modal-bg"></div><div class="modal"><div class="modal-title">Add tag filter</div><div class="modal-content"><input class="hashi-text-prompt-input" type="text" placeholder="topic/"><p class="hashi-text-prompt-hint mod-warning">Enter a value.</p><div class="hashi-text-prompt-buttons"><button class="mod-cta">Add</button><button>Cancel</button></div></div></div></div>`;
		doc.body.append(holder);
		document.body.insertAdjacentHTML("beforeend", `<div class="modal-container"><div class="modal"><div class="modal-content"><h3>Regenerate token?</h3><p>Connected clients will be disconnected.</p><div class="hashi-confirm-buttons"><button>Cancel</button><button class="mod-warning">Regenerate</button></div></div></div></div>`);
		const modals = run<ModalState[]>(modalsSnippet());
		const byTitle = Object.fromEntries(modals.map((m) => [m.title, m]));
		expect(Object.keys(byTitle).sort()).toEqual(["Add tag filter", "Regenerate token?"]);
		expect(byTitle["Add tag filter"]).toMatchObject({ kind: "modal", items: [], selected: null, buttons: ["Add", "Cancel"], input: { placeholder: "topic/", value: "" }, mainDocument: mode === "modal" });
		expect(byTitle["Add tag filter"]?.text).toContain("Enter a value.");
		expect(byTitle["Add tag filter"]?.hints).toEqual(["Enter a value."]);
		expect(byTitle["Regenerate token?"]).toMatchObject({ buttons: ["Cancel", "Regenerate"], input: null, hints: [], mainDocument: true });
	});

	it("leaves a hidden hint's stale text out of text and hints (TextPromptModal, 9.13/9.15)", () => {
		const doc = mountSettings(mode, settingsShell(hashiTab()));
		const holder = doc.createElement("div");
		holder.innerHTML = `<div class="modal-container"><div class="modal"><div class="modal-title">Add tag filter</div><div class="modal-content"><input class="hashi-text-prompt-input" type="text" placeholder="topic/"><p class="hashi-text-prompt-hint mod-warning" hidden>Already in the list.</p><p class="other" style="display: none">Display none.</p><div class="hashi-text-prompt-buttons"><button class="mod-cta">Add</button><button>Cancel</button></div></div></div></div>`;
		doc.body.append(holder);
		const [m] = run<ModalState[]>(modalsSnippet());
		expect(m?.text).not.toContain("Already in the list.");
		expect(m?.text).not.toContain("Display none.");
		expect(m?.text).toBe("Add Cancel");
		expect(m?.hints).toEqual([]);
		doc.querySelector<HTMLElement>(".hashi-text-prompt-hint")?.removeAttribute("hidden");
		expect(run<ModalState[]>(modalsSnippet())[0]?.hints).toEqual(["Already in the list."]);
	});

	it("reports a suggest prompt as a prompt", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		document.body.insertAdjacentHTML("beforeend", `<div class="modal-container"><div class="prompt"><input class="prompt-input" placeholder="Type a folder"><div class="prompt-results"><div class="suggestion-item">Notes</div></div></div></div>`);
		expect(run<ModalState[]>(modalsSnippet())).toEqual([{ kind: "prompt", title: "", text: "Notes", items: ["Notes"], selected: null, hints: [], buttons: [], input: { placeholder: "Type a folder", value: "" }, mainDocument: true }]);
	});

	it("lists a picker prompt's items one by one and the selected one (LocationPicker, 9.3/9.20)", () => {
		const doc = mountSettings(mode, settingsShell(hashiTab()));
		const item = (html: string, selected = false) => `<div class="suggestion-item${selected ? " is-selected" : ""}">${html}</div>`;
		const picker = (results: string) =>
			`<div class="modal-container"><div class="prompt"><div class="prompt-input-container"><input class="prompt-input" placeholder="Choose a location…"></div><div class="prompt-results">${results}</div></div></div>`;
		doc.body.insertAdjacentHTML("beforeend", picker(item(`<span class="fuzzy-match">1</span>00 Inbox`, true) + item("Notes/Daily") + item("/")));
		const [prompt] = run<ModalState[]>(modalsSnippet());
		expect(prompt).toMatchObject({ kind: "prompt", items: ["100 Inbox", "Notes/Daily", "/"], selected: "100 Inbox", input: { placeholder: "Choose a location…" }, mainDocument: mode === "modal" });
		doc.body.lastElementChild?.remove();
		doc.body.insertAdjacentHTML("beforeend", picker(`<div class="suggestion-empty">No match found.</div>`));
		expect(run<ModalState[]>(modalsSnippet())).toEqual([expect.objectContaining({ kind: "prompt", text: "No match found.", items: [], selected: null })]);
	});
});

describe.each(MODES)("suggestionsSnippet (%s, 007 5.10–5.12)", (mode) => {
	/** Obsidian's inline text-field suggest popup (AbstractInputSuggest), appended to the settings' body. */
	const popup = (items: string[], selected: number) =>
		`<div class="suggestion-container"><div class="suggestion">${items.map((t, i) => `<div class="suggestion-item${i === selected ? " is-selected" : ""}">${esc(t)}</div>`).join("")}</div></div>`;

	it("reads the popup's items and the selected one", () => {
		const doc = mountSettings(mode, settingsShell(hashiTab()));
		doc.body.insertAdjacentHTML("beforeend", popup(["Inbox", "Notes/Daily"], 1));
		const s = run<SuggestionsState>(suggestionsSnippet());
		expect(s).toEqual({ via: "suggestion-container", items: ["Inbox", "Notes/Daily"], selected: "Notes/Daily", mainDocument: mode === "modal" });
		expect(roundTrip(s)).toEqual(s);
	});

	it("returns null without a popup, and ignores a suggest modal's items", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		expect(run(suggestionsSnippet())).toBeNull();
		document.body.insertAdjacentHTML("beforeend", `<div class="modal-container"><div class="prompt"><div class="prompt-results suggestion-container"><div class="suggestion-item is-selected">Notes</div></div></div></div>`);
		expect(run(suggestionsSnippet())).toBeNull();
	});

	it("falls back to generic suggestion leaves outside any modal", () => {
		const doc = mountSettings(mode, settingsShell(hashiTab()));
		doc.body.insertAdjacentHTML("beforeend", `<div class="input-suggest"><div class="input-suggestion is-selected">Inbox</div><div class="input-suggestion">Archive</div></div>`);
		expect(run<SuggestionsState>(suggestionsSnippet())).toEqual({ via: "generic", items: ["Inbox", "Archive"], selected: "Inbox", mainDocument: mode === "modal" });
	});
});

/** Obsidian's Notice markup: one container per document body, one `.notice` per message. */
const noticeContainer = (...messages: string[]) => `<div class="notice-container">${messages.map((m) => `<div class="notice">${m}</div>`).join("")}</div>`;
const REGENERATED = "IDE bridge token regenerated";

describe.each(MODES)("noticesSnippet (%s, 007 7.8)", (mode) => {
	it("reads a notice in the main document while the settings are open", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		document.body.insertAdjacentHTML("beforeend", noticeContainer(REGENERATED));
		const state = run<NoticesState>(noticesSnippet());
		expect(state).toEqual({ via: "notice-container", notices: [{ text: REGENERATED, mainDocument: true, hiddenByCleanState: false }] });
		expect(roundTrip(state)).toEqual(state);
	});

	it("reads a notice shown in the settings' own document", () => {
		const doc = mountSettings(mode, settingsShell(hashiTab()));
		doc.body.insertAdjacentHTML("beforeend", noticeContainer(REGENERATED));
		expect(run<NoticesState>(noticesSnippet()).notices).toEqual([{ text: REGENERATED, mainDocument: mode === "modal", hiddenByCleanState: false }]);
	});

	it("reads each notice's visible text in document order (message element, hidden parts left out)", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		document.body.insertAdjacentHTML("beforeend", noticeContainer(`<div class="notice-message">Failed to copy to clipboard</div>`, `${REGENERATED}<span hidden>stale</span>`));
		expect(run<NoticesState>(noticesSnippet()).notices.map((n) => n.text)).toEqual(["Failed to copy to clipboard", REGENERATED]);
	});

	it("falls back to bare .notice elements, and reports none without notices", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		expect(run<NoticesState>(noticesSnippet())).toEqual({ via: "none", notices: [] });
		document.body.insertAdjacentHTML("beforeend", `<div class="notice">${REGENERATED}</div><div class="notice" hidden>Old notice</div>`);
		expect(run<NoticesState>(noticesSnippet())).toEqual({ via: "notice", notices: [{ text: REGENERATED, mainDocument: true, hiddenByCleanState: false }] });
	});

	it("still reads a notice the clean-state style hides, flagged hiddenByCleanState", () => {
		mountSettings(mode, settingsShell(hashiTab()));
		document.body.insertAdjacentHTML("beforeend", noticeContainer(REGENERATED));
		run(cleanStateSnippet());
		expect(getComputedStyle(document.querySelector(".notice") as Element).display).toBe("none");
		expect(run<NoticesState>(noticesSnippet())).toEqual({ via: "notice-container", notices: [{ text: REGENERATED, mainDocument: true, hiddenByCleanState: true }] });
		run(undoCleanStateSnippet());
		expect(run<NoticesState>(noticesSnippet()).notices[0]?.hiddenByCleanState).toBe(false);
	});
});

describe("noticesSnippet evaluated in a separate settings window's own target", () => {
	/** The main window holding the workspace and the notice; this page's own document plays the settings window. */
	function mainWindowWithNotice(): Document {
		const main = otherDocument("Obsidian");
		main.body.innerHTML = `<div class="workspace"></div>${noticeContainer(REGENERATED)}`;
		return main;
	}

	it("returns none when app is not defined there: the main document is out of reach", () => {
		mainWindowWithNotice();
		document.body.innerHTML = settingsShell(hashiTab());
		expect(run<NoticesState>(noticesSnippet())).toEqual({ via: "none", notices: [] });
	});

	it("reaches the main document through app.workspace when app is defined there", () => {
		const main = mainWindowWithNotice();
		document.body.innerHTML = settingsShell(hashiTab());
		g.app = { workspace: { containerEl: main.querySelector(".workspace") }, setting: { containerEl: document.querySelector(".modal-container") } };
		expect(run<NoticesState>(noticesSnippet())).toEqual({ via: "notice-container", notices: [{ text: REGENERATED, mainDocument: false, hiddenByCleanState: false }] });
	});

	it("reads a notice the settings window shows itself", () => {
		mainWindowWithNotice();
		document.body.innerHTML = settingsShell(hashiTab()) + noticeContainer(REGENERATED);
		expect(run<NoticesState>(noticesSnippet()).notices).toEqual([{ text: REGENERATED, mainDocument: true, hiddenByCleanState: false }]);
	});
});

describe("theme, clean state and console tap", () => {
	const styles = (doc: Document) => doc.querySelectorAll(`style[${CLEAN_STATE_MARK}]`);

	it("probes each document's theme", () => {
		const doc = mountSettings("window", settingsShell(hashiTab()));
		document.body.classList.add("theme-dark");
		doc.body.classList.add("theme-light");
		expect(run(themeProbeSnippet())).toEqual([{ mainDocument: true, theme: "dark" }, { mainDocument: false, theme: "light" }]);
	});

	it("styles every document once, hides notices, blurs, and is removable", () => {
		const settingsDoc = mountSettings("window", settingsShell(hashiTab()));
		document.body.insertAdjacentHTML("beforeend", `<input id="focused"><div class="notice">Saved</div><div class="status-bar"></div>`);
		document.querySelector<HTMLInputElement>("#focused")?.focus();
		expect(run<number>(cleanStateSnippet())).toBe(2);
		expect(run<number>(cleanStateSnippet({ hideStatusBar: true }))).toBe(2);
		expect(styles(document)).toHaveLength(1);
		expect(styles(settingsDoc)).toHaveLength(1);
		expect(document.activeElement?.id).not.toBe("focused");
		expect(getComputedStyle(document.querySelector(".notice") as Element).display).toBe("none");
		expect(getComputedStyle(document.querySelector(".status-bar") as Element).display).toBe("none");
		run(cleanStateSnippet());
		expect(getComputedStyle(document.querySelector(".status-bar") as Element).display).not.toBe("none");
		expect(run<number>(undoCleanStateSnippet())).toBe(2);
		expect(styles(document)).toHaveLength(0);
		expect(styles(settingsDoc)).toHaveLength(0);
		expect(run<number>(undoCleanStateSnippet())).toBe(0);
	});

});

describe.each(MODES)("navItemsSnippet (%s, 007 1.5, 2.1–2.3)", (mode) => {
	it("lists every sidebar entry in order with its icon, search-result items left out", () => {
		const results = `<div class="setting-search-result-group"><div class="vertical-tab-nav-item setting-search-result-item">Port</div></div>`;
		mountSettings(mode, settingsShell(hashiTab(), "hashi", results));
		const items = run<NavItemState[]>(navItemsSnippet());
		expect(items.map((i) => i.name)).toEqual(["General", HASHI_TAB_NAME]);
		expect(items[0]).toMatchObject({ active: false, iconClasses: ["lucide-settings"], hashiGlyph: false, mainDocument: mode === "modal" });
		expect(items[1]).toEqual(run<NavItemState>(navItemSnippet()));
		expect(roundTrip(items)).toEqual(items);
	});

	it("returns [] when the settings are closed", () => {
		expect(run(navItemsSnippet())).toEqual([]);
	});
});

describe("tolerance and serialisability", () => {
	const ALL: Array<[string, string]> = [
		["settingsState", settingsStateSnippet()],
		["closeSettings", closeSettingsSnippet()],
		["settingRow", settingRowSnippet("Port")],
		["header", headerSnippet()],
		["outline", settingsOutlineSnippet()],
		["list", listSnippet("Tag filters")],
		["searchHits", searchHitsSnippet()],
		["setSearchQuery", setSearchQuerySnippet("x")],
		["navItem", navItemSnippet()],
		["navItems", navItemsSnippet()],
		["statusBar", statusBarSnippet()],
		["modals", modalsSnippet()],
		["suggestions", suggestionsSnippet()],
		["notices", noticesSnippet()],
		["theme", themeProbeSnippet()],
		["pageState", pageStateSnippet()],
	];

	it.each(ALL)("%s runs on an empty page without app and returns plain JSON", (_name, snippet) => {
		const value = run<unknown>(snippet);
		expect(roundTrip(value)).toEqual(value);
	});

	it("returns null for missing elements rather than throwing", () => {
		expect(run(settingRowSnippet("Port"))).toBeNull();
		expect(run(headerSnippet())).toBeNull();
		expect(run(listSnippet("Tag filters"))).toBeNull();
		expect(run(navItemSnippet())).toBeNull();
		expect(run(openSettingsSnippet("hashi"))).toBe(false);
	});

	it("reports the plugin load state for diagnosis", () => {
		g.app = { plugins: { plugins: { [HASHI_TAB_ID]: {} } }, workspace: {} };
		expect(run(pageStateSnippet())).toMatchObject({ pluginLoaded: true, documents: 1, modals: 0 });
	});
});
