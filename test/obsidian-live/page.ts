// Ported from MMoMM-org/obsidian-manabi test/live/page.ts (MIT). Changes: Hashi
// selectors (settings rows, lists, header, nav icon, status bar) replace Manabi's
// form snippets; settings location reports which ADR-11 fallback matched; clean
// state and the console tap reach every document; capture marks, layout, region,
// form, link and input-event snippets dropped.
/**
 * In-page snippets of the Obsidian live harness (spec 008, SDD component `page`).
 *
 * Why this file exists: every live check reads Obsidian's DOM through
 * `cdp.evaluate`. Each builder here returns one self-contained JS expression
 * (arguments embedded as JSON literals, never spliced as code) that yields plain
 * JSON — so a failing check can print what it saw — and returns null / [] /
 * false instead of throwing when an element is missing. The snippets are
 * unit-tested in jsdom (test/unit/obsidian-live/page.test.ts) against markup
 * mirrored from Hashi's settings code.
 *
 * Settings live either in a modal of the main window or in a window of their
 * own (Obsidian 1.15 desktop; 1.14.4 unknown — SDD ADR-11). Snippets therefore
 * search every document reachable from the page they run in (see DOCUMENTS),
 * and work unchanged when evaluated directly in the settings window's own CDP
 * target (where `app` may be missing: every `app` access is guarded).
 *
 * Core-Obsidian class assumptions (not rendered by Hashi; confirm on the first
 * host run, T2.4 discovery probe): `.modal-container`, `.modal`, `.mod-settings`,
 * `.prompt`, `.prompt-results .suggestion-item(.is-selected)`, `.modal-title`,
 * `.modal-content`, `.vertical-tab-content(-container)`,
 * `.vertical-tab-nav-item(.is-active)`, `.setting-item`, `.setting-item-info`,
 * `.setting-item-name`, `.setting-item-description`, `.setting-item-control`,
 * `.setting-item-heading`, `.setting-group`, `.checkbox-container(.is-enabled)`,
 * `select.dropdown`, `svg.svg-icon.<icon id>`, `.status-bar`, the settings search
 * classes (`.setting-search-*`, from manabi's 1.15.0 probe) and the list editor
 * markup (empty state = list group text without entries, `+` = `[aria-label]`).
 * The inline text-field suggest popup (`.suggestion-container .suggestion-item(.is-selected)`
 * outside any modal), notices (`.notice-container .notice`, bare `.notice`
 * fallback) and where a declarative `validate` message sits (in the row, else
 * right below it) are core-Obsidian assumptions for the discovery run too.
 * Hashi's own classes: `.hashi-settings-header` (rows.ts), `.hashi-ide-bridge-token-row`
 * / `.hashi-ide-bridge-token` (rows.ts), `.hashi-status-bar` (友, StatusBarIcon.ts),
 * `.hashi-status-bar-bridge` (橋, statusBar.ts).
 *
 * By design this file also holds the action snippets (open/close settings,
 * search query) and the pageState diagnostic: they share the prelude
 * (document reach, ADR-11 settings fallback) and are consumed by driver.ts
 * (T2.2), which owns the CDP calls around them. Click-point locators for
 * actions live in pageActions.ts, which reuses `sync`, `SEARCH_HITS` and the prelude.
 */

const UNSAFE_IN_CODE: Record<string, string> = {
	"<": "\\u003C",
	">": "\\u003E",
	"/": "\\u002F",
	"\u2028": "\\u2028",
	"\u2029": "\\u2029",
};

/**
 * Embeds a value as a JS literal. Beyond JSON.stringify it escapes `<`, `>`, `/` and
 * the line separators U+2028/U+2029, so the literal stays inert wherever the snippet
 * lands (CodeQL js/bad-code-sanitization); the value it evaluates to is unchanged.
 */
export function lit(value: unknown): string {
	const json = JSON.stringify(value);
	if (json === undefined) return "undefined";
	return json.replace(/[<>/\u2028\u2029]/g, (ch) => UNSAFE_IN_CODE[ch] ?? ch);
}

/** Hashi's settings tab id (= manifest id) and its nav label (= manifest name). */
export const HASHI_TAB_ID = "miyo-tomo-hashi";
export const HASHI_TAB_NAME = "MiYo Tomo Hashi";

/**
 * Start of the 橋 icon's path data (src/settings/hashiIcon.ts, which imports
 * `obsidian` and so cannot be imported here); page.test.ts guards the prefix.
 */
export const HASHI_ICON_PATH_PREFIX = "M56 38.2L74.5 38.2L74.5 46.7L56 46.7Z";

/**
 * Every document Obsidian may render into, as a self-contained expression: the
 * page's own document, the focused window (`activeDocument`), the settings'
 * document (`app.setting.containerEl`/`modalEl`), the main window's
 * (`app.workspace.containerEl` — from a separate settings window's own target
 * only when `app` is defined there) and every workspace popout. Documents of
 * closed windows are left out.
 */
export const DOCUMENTS = `(() => {
	const docs = [document];
	const add = (d) => { if (d && d.querySelectorAll && docs.indexOf(d) === -1 && d.defaultView && !d.defaultView.closed) docs.push(d); };
	if (typeof activeDocument !== "undefined") add(activeDocument);
	const a = typeof app !== "undefined" ? app : null;
	const s = a ? a.setting : null;
	if (s) for (const el of [s.containerEl, s.modalEl]) if (el && el.ownerDocument) add(el.ownerDocument);
	const ws = a ? a.workspace : null;
	if (ws && ws.containerEl && ws.containerEl.ownerDocument) add(ws.containerEl.ownerDocument);
	const floating = ws && ws.floatingSplit ? ws.floatingSplit.children || [] : [];
	for (const w of floating) add(w.doc || (w.win && w.win.document));
	return docs;
})()`;

/** Shared helpers every snippet starts with. Raw: `\s` stays a regex escape. */
const PRELUDE = String.raw`
	const __app = typeof app !== "undefined" ? app : null;
	const __text = (el) => (el ? el.textContent || "" : "").replace(/\s+/g, " ").trim();
	const __cls = (el) => String(el.getAttribute("class") || "").split(/\s+/).filter(Boolean);
	const __shown = (el) => !!el && el.isConnected && !el.closest("[hidden]");
	const __style = (el) => { const w = __win(el); try { return typeof w.getComputedStyle === "function" ? w.getComputedStyle(el) : null; } catch (e) { return null; } };
	// Rendered text: skips [hidden] and display:none subtrees; text nodes joined by spaces.
	const __visibleText = (root) => {
		const parts = [];
		const walk = (node) => {
			for (const child of node.childNodes) {
				if (child.nodeType === 3) { parts.push(child.nodeValue || ""); continue; }
				if (child.nodeType !== 1 || child.hasAttribute("hidden")) continue;
				const st = __style(child);
				if ((st ? st.display : child.style && child.style.display) === "none") continue;
				walk(child);
			}
		};
		if (root) walk(root);
		return parts.join(" ").replace(/\s+/g, " ").trim();
	};
	const __visible = (el) => __shown(el) && __visibleText(el) !== "" && (() => { for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const st = __style(e); if ((st ? st.display : e.style && e.style.display) === "none") return false; } return true; })();
	const __docs = () => ${DOCUMENTS};
	const __all = (selector) => { const out = []; for (const d of __docs()) out.push(...d.querySelectorAll(selector)); return out; };
	const __win = (el) => (el.ownerDocument && el.ownerDocument.defaultView) || window;
	// ADR-11 fallback chain for the settings root; "via" names the path that matched.
	const __settings = () => {
		const s = __app ? __app.setting : null;
		if (s) for (const [via, el] of [["app.setting.containerEl", s.containerEl], ["app.setting.modalEl", s.modalEl]]) {
			if (el && el.isConnected && el.querySelector) return { root: el.closest(".modal-container") || el, via };
		}
		for (const sel of [".modal.mod-settings", ".vertical-tab-content-container"]) {
			const hit = __all(sel)[0];
			if (hit) return { root: hit.closest(".modal-container") || hit.closest(".modal") || hit.parentElement || hit, via: "dom:" + sel };
		}
		return null;
	};
	const __content = (root) => (root ? (root.matches(".vertical-tab-content") ? root : root.querySelector(".vertical-tab-content")) : null);
	const __activeTab = (root) => (root ? __text(root.querySelector(".vertical-tab-nav-item.is-active")) : "");
	// The Hashi tab's content, or null when the settings are closed or show another tab.
	const __hashi = () => {
		const found = __settings();
		const content = __content(found && found.root);
		if (!content) return null;
		const ours = content.querySelector(".hashi-settings-header") !== null || __activeTab(found.root) === ${lit(HASHI_TAB_NAME)};
		return ours ? content : null;
	};
	const __isHeading = (row) => row.classList.contains("setting-item-heading");
	const __rowName = (row) => __text(row.querySelector(".setting-item-name"));
	const __rows = (content) => [...content.querySelectorAll(".setting-item")].filter((r) => !__isHeading(r) && !r.classList.contains("hashi-settings-header") && __shown(r.querySelector(".setting-item-name")));
	const __findRow = (name) => { const c = __hashi(); return c ? __rows(c).find((r) => __rowName(r) === name) || null : null; };
	// The list editor after the intro row (definitions.ts puts the searchable intro in its own group right before it).
	const __listGroup = (intro) => {
		const introGroup = intro.closest(".setting-group");
		let list = introGroup ? introGroup.nextElementSibling : null;
		while (list && !list.classList.contains("setting-group")) list = list.nextElementSibling;
		if (list) return { list, via: "next-group" };
		return introGroup ? { list: introGroup, via: "same-group" } : null;
	};
	const __groupOf = (row) => {
		const g = row.closest(".setting-group");
		const h = g ? g.querySelector(".setting-item-heading") : null;
		return h ? __rowName(h) : null;
	};
`;

/** Wraps `body` (which may use the PRELUDE helpers) into one self-contained expression; shared with pageActions.ts. */
export function sync(body: string): string {
	return `(() => {${PRELUDE}\n${body}\n})()`;
}

// ── Settings location (ADR-11) ────────────────────────────────────────

export interface SettingsState {
	open: boolean;
	/**
	 * "window": another document than the page's own; "modal": inside a `.modal-container`
	 * of this document. Evaluated in a separate settings window's own target, a root
	 * inside a `.modal-container` there also reads "modal" — the harness knows which
	 * target it asked, and the raw `via`/`mainDocument` are reported for the discovery log.
	 */
	mode: "window" | "modal" | null;
	/** Which fallback found the settings root (`app.setting.containerEl`, `app.setting.modalEl`, `dom:<selector>`). */
	via: string | null;
	/** Whether the settings root is in the document the snippet ran in. */
	mainDocument: boolean | null;
	/** Label of the active settings tab. */
	activeTab: string;
	/** Whether the active tab is Hashi's (header row or tab label). */
	hashiTab: boolean;
}

/** Where Obsidian's settings are, how they were found, and whether Hashi's tab is shown. */
export function settingsStateSnippet(): string {
	return sync(`const found = __settings();
	if (!found) return { open: false, mode: null, via: null, mainDocument: null, activeTab: "", hashiTab: false };
	const main = found.root.ownerDocument === document;
	const mode = !main ? "window" : found.root.closest(".modal-container") ? "modal" : "window";
	return { open: true, mode, via: found.via, mainDocument: main, activeTab: __activeTab(found.root), hashiTab: __hashi() !== null };`);
}

/** Opens Obsidian's settings at Hashi's tab (or the first tab); false when `app.setting` is missing. */
export function openSettingsSnippet(tab: "hashi" | "first"): string {
	return sync(`const s = __app ? __app.setting : null;
	if (!s || typeof s.open !== "function") return false;
	s.open();
	if (${lit(tab)} === "hashi" && typeof s.openTabById === "function") s.openTabById(${lit(HASHI_TAB_ID)});
	return true;`);
}

/**
 * Closes the settings if open; true when a close was called. A settings window
 * of its own that `close()` leaves open is closed too — never the page's own
 * window or a workspace popout.
 */
export function closeSettingsSnippet(): string {
	return sync(`const found = __settings();
	const s = __app ? __app.setting : null;
	if (!found || !s || typeof s.close !== "function") return false;
	const doc = found.root.ownerDocument;
	s.close();
	const floating = __app.workspace && __app.workspace.floatingSplit ? __app.workspace.floatingSplit.children || [] : [];
	const popouts = floating.map((w) => w.doc || (w.win && w.win.document));
	const win = doc.defaultView;
	if (doc !== document && win && !win.closed && popouts.indexOf(doc) === -1 && typeof win.close === "function") win.close();
	return true;`);
}

// ── Hashi tab: rows, header, outline, lists ───────────────────────────

export interface ControlState {
	kind: "toggle" | "dropdown" | "text" | "number" | "folder" | "none";
	/**
	 * Toggle: boolean; dropdown: option value; text/number: input value; folder: the
	 * chosen folder's path, "" for none (Obsidian 1.16's folder combobox, #263); none: null.
	 */
	value: boolean | string | null;
	disabled: boolean;
	/** Dropdown: the selected option's label. */
	label?: string;
	placeholder?: string;
	options?: { value: string; label: string }[];
}

export interface SettingRow {
	name: string;
	desc: string;
	/** Heading of the enclosing group, null for headingless groups. */
	group: string | null;
	control: ControlState;
	buttons: { label: string; disabled: boolean }[];
	/**
	 * An inline validation message (ADR-11: element unknown; the typings put a
	 * declarative `validate` message "below the setting"): the first visible element
	 * with text whose class contains "error"/"warning" or with role=alert — in the
	 * row, else right below it (siblings up to the next row; `via` then starts with
	 * "below:") — and which class matched. `invalid` mirrors `aria-invalid` / an
	 * invalid class on the input.
	 */
	error: { text: string; via: string } | null;
	invalid: boolean;
	/** Auth token row only: the token text. */
	token: string | null;
	mainDocument: boolean;
}

/** The visible row named `name` in Hashi's tab (headings and the header excluded), or null. */
export function settingRowSnippet(name: string): string {
	return sync(`const row = __findRow(${lit(name)});
	if (!row) return null;
	const ctl = row.querySelector(".setting-item-control") || row;
	const toggle = ctl.querySelector(".checkbox-container");
	const select = ctl.querySelector("select");
	const input = ctl.querySelector("input:not([type=checkbox]), textarea");
	const combobox = ctl.querySelector(".combobox-button.mod-folder");
	let control;
	if (toggle) {
		const box = toggle.querySelector("input[type=checkbox]");
		// The value is the is-enabled class only: Obsidian's ToggleComponent never syncs the hidden box, whose checked state a label click flips natively.
		control = { kind: "toggle", value: toggle.classList.contains("is-enabled"), disabled: toggle.classList.contains("is-disabled") || (!!box && box.disabled) };
	} else if (select) {
		const opt = select.options[select.selectedIndex];
		control = { kind: "dropdown", value: select.value, label: opt ? __text(opt) : "", disabled: select.disabled, options: [...select.options].map((o) => ({ value: o.value, label: __text(o) })) };
	} else if (input) {
		control = { kind: input.type === "number" ? "number" : "text", value: input.value, disabled: input.disabled || input.readOnly, placeholder: input.getAttribute("placeholder") || "" };
	} else if (combobox) {
		const label = combobox.querySelector(".combobox-button-label");
		// The label holds the path in parts: .file-combobox-dir, .file-combobox-sep "/", .file-combobox-name.
		control = { kind: "folder", value: label ? (label.textContent || "").trim() : "", disabled: combobox.classList.contains("is-disabled") || combobox.getAttribute("aria-disabled") === "true", placeholder: label ? label.getAttribute("placeholder") || "" : "" };
	} else control = { kind: "none", value: null, disabled: false };
	const isError = (el) => (el.getAttribute("role") === "alert" || __cls(el).some((c) => /error|warning/.test(c))) && __visible(el);
	const below = [];
	for (let s = row.nextElementSibling; s && !s.classList.contains("setting-item"); s = s.nextElementSibling) below.push(s, ...s.querySelectorAll("*"));
	const inRow = [...row.querySelectorAll("*")].find(isError);
	const errEl = inRow || below.find(isError);
	const invalid = !!input && (input.getAttribute("aria-invalid") === "true" || __cls(input).some((c) => /invalid|error/.test(c)));
	const token = row.classList.contains("hashi-ide-bridge-token-row") ? __text(row.querySelector(".hashi-ide-bridge-token")) : null;
	return {
		name: __rowName(row),
		desc: __text(row.querySelector(".setting-item-description")),
		group: __groupOf(row),
		control,
		buttons: [...ctl.querySelectorAll("button")].map((b) => ({ label: __text(b), disabled: b.disabled })),
		error: errEl ? { text: __visibleText(errEl), via: (inRow ? "" : "below:") + (__cls(errEl).join(".") || "role=alert") } : null,
		invalid,
		token,
		mainDocument: row.ownerDocument === document,
	};`);
}

export interface HeaderState {
	/** Header rows in the tab (007 1.2 / 1.5 expect exactly one). */
	count: number;
	/** Identity line: name, version, author, "Documentation". */
	identity: string;
	tagline: string;
	hankoAlt: string | null;
	/** The header's links (author, "Documentation" — 007 1.1), href as written. */
	links: { text: string; href: string }[];
	/** Whether the header is the first row of the tab, before any heading (007 1.1). */
	first: boolean;
	/** Whether the plugin name shows as a visible row name or description elsewhere (007 1.2). */
	nameRepeated: boolean;
	/** Computed top/bottom border of the header row (007 1.3: no divider), null without computed style. */
	border: { top: BorderSide; bottom: BorderSide } | null;
}

export interface BorderSide {
	width: string;
	style: string;
}

/** Hashi's brand header row in its tab, or null when the tab is not shown or has no header. */
export function headerSnippet(): string {
	return sync(`const content = __hashi();
	if (!content) return null;
	const headers = [...content.querySelectorAll(".hashi-settings-header")];
	const h = headers[0];
	if (!h) return null;
	const img = h.querySelector(".hashi-header-hanko");
	const first = content.querySelector(".setting-item") === h;
	const name = ${lit(HASHI_TAB_NAME)};
	const visibleTexts = [...content.querySelectorAll(".setting-item-name, .setting-item-description")].filter(__shown).map(__text);
	const st = __style(h);
	const side = (w, s) => ({ width: w || "0px", style: s || "none" });
	return {
		count: headers.length,
		identity: __text(h.querySelector(".hashi-header-identity")),
		tagline: __text(h.querySelector(".hashi-tagline")),
		hankoAlt: img ? img.getAttribute("alt") : null,
		links: [...h.querySelectorAll("a")].map((a) => ({ text: __text(a), href: a.getAttribute("href") || "" })),
		first,
		nameRepeated: visibleTexts.indexOf(name) !== -1,
		border: st ? { top: side(st.borderTopWidth, st.borderTopStyle), bottom: side(st.borderBottomWidth, st.borderBottomStyle) } : null,
	};`);
}

export interface OutlineItem {
	/**
	 * "list-header": a nameless heading row that holds a list's `+` (Obsidian 1.15.0 renders a
	 * headingless list's header this way — inferred from the first host run, 007 3.1/3.2); its
	 * name is the `+`'s label ("Add folder"). A nameless heading anywhere else stays a "heading".
	 */
	kind: "header" | "heading" | "list-header" | "row";
	name: string;
	desc: string;
}

/** Hashi's tab top to bottom: header, group headings, list headers and visible rows (list entries included), or [] when not shown. */
export function settingsOutlineSnippet(): string {
	return sync(`const content = __hashi();
	if (!content) return [];
	const out = [];
	for (const el of content.querySelectorAll(".setting-item")) {
		if (el.classList.contains("hashi-settings-header")) { out.push({ kind: "header", name: "", desc: "" }); continue; }
		const nameEl = el.querySelector(".setting-item-name");
		if (!__shown(nameEl)) continue;
		const name = __text(nameEl);
		const desc = __text(el.querySelector(".setting-item-description"));
		if (__isHeading(el) && name === "") {
			// The + in the heading row itself, else elsewhere in its group (ADR-11: placement inferred).
			const isAdd = (x) => /^Add /.test(x.getAttribute("aria-label") || "");
			const group = el.closest(".setting-group");
			const add = [...el.querySelectorAll("[aria-label]")].find(isAdd) || (group ? [...group.querySelectorAll("[aria-label]")].find(isAdd) : undefined);
			if (add) { out.push({ kind: "list-header", name: add.getAttribute("aria-label"), desc }); continue; }
		}
		out.push({ kind: __isHeading(el) ? "heading" : "row", name, desc });
	}
	return out;`);
}

export interface ListState {
	entries: string[];
	/** The empty-state text when there are no entries, else null. */
	empty: string | null;
	/** Tooltip/label of the `+` affordance ("Add folder", "Add tag filter"), null when not found. */
	addLabel: string | null;
	/** How the list group was found: the `.setting-group` after the intro row's group, or the intro group itself. */
	via: "next-group" | "same-group";
	/**
	 * How the entries were found (Obsidian core renders the list, markup unconfirmed):
	 * `.setting-item` rows, the list's direct children (minus header, add and empty
	 * elements), or "none".
	 */
	entriesVia: "setting-item" | "children" | "none";
	/**
	 * How the empty state was recognised (ADR-11 discovery; null with entries): "class" (a row
	 * whose class names "empty"), "no-controls" (the list's only row, without Delete/drag/any
	 * control — Obsidian 1.15.0, inferred), "element" (a non-row child marked "empty"), or
	 * "group-text" (the list group's own text).
	 */
	emptyVia: "class" | "no-controls" | "element" | "group-text" | null;
	/** Raw child count of the list's item container (group header excluded), for the discovery run. */
	rawItems: number;
}

/**
 * The list editor that follows the intro row `introName` ("Location folders",
 * "Tag filters"; definitions.ts puts the searchable intro in its own group right
 * before the list), or null.
 */
export function listSnippet(introName: string): string {
	return sync(`const intro = __findRow(${lit(introName)});
	if (!intro) return null;
	const located = __listGroup(intro);
	if (!located) return null;
	const { list, via } = located;
	const box = [...list.children].find((el) => el.classList.contains("setting-items")) || list;
	const children = [...box.children].filter((el) => !el.classList.contains("setting-group-header"));
	const isEmptyEl = (el) => __cls(el).some((c) => /empty/.test(c));
	const isAdd = (el) => [el, ...el.querySelectorAll("[aria-label]")].some((x) => /^Add /.test(x.getAttribute("aria-label") || ""));
	// Hashi's lists set onDelete/onReorder, so every entry carries a Delete button (and a drag handle).
	const hasControls = (el) => el.querySelector('button, [role=button], .clickable-icon, [aria-label], [draggable="true"], [class*="drag"], input, select') !== null;
	const rows = [...list.querySelectorAll(".setting-item")].filter((r) => r !== intro && !__isHeading(r) && __shown(r.querySelector(".setting-item-name")));
	// 1.15.0 renders the empty state as a plain setting row (ADR-11, inferred): a row marked "empty",
	// or the list's only row when it carries no controls, is the empty state — never an entry.
	let emptyRow = rows.find(isEmptyEl) || null;
	let emptyVia = emptyRow ? "class" : null;
	if (!emptyRow && rows.length === 1 && !hasControls(rows[0])) { emptyRow = rows[0]; emptyVia = "no-controls"; }
	let entries = rows.filter((r) => r !== emptyRow).map(__rowName);
	let entriesVia = entries.length > 0 ? "setting-item" : "none";
	if (entries.length === 0 && !emptyRow) {
		entries = children.filter((el) => __shown(el) && !isEmptyEl(el) && !isAdd(el) && !el.classList.contains("setting-item-heading"))
			.map((el) => __text(el.querySelector(".setting-item-name")) || __visibleText(el)).filter((t) => t !== "");
		if (entries.length > 0) entriesVia = "children";
	}
	let empty = null;
	if (entries.length === 0) {
		const emptyEl = emptyRow || children.find(isEmptyEl);
		if (!emptyRow) emptyVia = emptyEl ? "element" : "group-text";
		const copy = (emptyEl || list).cloneNode(true);
		copy.querySelectorAll("button, [aria-label], .setting-item-heading").forEach((el) => el.remove());
		empty = __text(copy) || null;
	}
	const add = [...list.querySelectorAll("[aria-label]")].find((el) => /^Add /.test(el.getAttribute("aria-label") || ""));
	return { entries, empty, addLabel: add ? add.getAttribute("aria-label") : null, via, entriesVia, emptyVia, rawItems: children.length };`);
}

// ── Settings search ───────────────────────────────────────────────────

export interface SearchHit {
	/** The tab the hit belongs to ("" when the markup does not say). */
	tab: string;
	text: string;
}

export interface SearchHits {
	/** "groups": 1.15.0 markup (`.setting-search-result-group`); "generic": any `[class*=search-result]` leaf; "none". */
	via: "groups" | "generic" | "none";
	/** The value the shown settings search input holds at read time (null: no input) — hits count only for this query. */
	query: string | null;
	hits: SearchHit[];
}

/** The settings search input (1.15.0 `.setting-search-container`, else the sidebar's search box), first shown one. */
export const SEARCH_INPUT = `__all(".setting-search-container input, .vertical-tab-header .search-input-container input").find(__shown)`;

/** Settings search hits; ADR-11: 1.14.4 classes unknown, so a generic fallback follows the 1.15.0 markup. */
export const SEARCH_HITS = String.raw`
	const __hits = () => {
		const hits = [];
		for (const group of __all(".setting-search-result-group")) {
			const tab = __text(group.querySelector(".setting-search-result-tab-label"));
			for (const item of group.querySelectorAll(".setting-search-result-item")) hits.push({ item, tab, text: __text(item) });
		}
		if (hits.length > 0) return { via: "groups", hits };
		const leaves = __all('[class*="search-result"]').filter((el) => !el.querySelector('[class*="search-result"]') && __text(el) !== "");
		return { via: leaves.length > 0 ? "generic" : "none", hits: leaves.map((item) => ({ item, tab: "", text: __text(item) })) };
	};
	// The hit for a name: exact text first, then starts-with, Hashi's group first; best is undefined when none contains it.
	const __bestHit = (name) => {
		const wanted = name.toLowerCase();
		const { hits } = __hits();
		const rank = (h) => (h.tab === ${lit(HASHI_TAB_NAME)} ? 0 : 10) + (h.text.toLowerCase() === wanted ? 0 : h.text.toLowerCase().startsWith(wanted) ? 1 : 5);
		return { hits, best: hits.filter((h) => h.text.toLowerCase().indexOf(wanted) !== -1).sort((a, b) => rank(a) - rank(b))[0] };
	};
`;

/** Every settings search hit (tab + text), with the markup path used. */
export function searchHitsSnippet(): string {
	return sync(`${SEARCH_HITS}
	const { via, hits } = __hits();
	const input = ${SEARCH_INPUT};
	return { via, query: input ? input.value : null, hits: hits.map((h) => ({ tab: h.tab, text: h.text })) };`);
}

/** Types `query` into the settings search input (input event in its own window); false when there is none. */
export function setSearchQuerySnippet(query: string): string {
	return sync(`const input = ${SEARCH_INPUT};
	if (!input) return false;
	input.focus();
	// The element's own prototype and realm: the settings window has its own (fallback: this page's Event).
	Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set.call(input, ${lit(query)});
	input.dispatchEvent(new (__win(input).Event || Event)("input", { bubbles: true }));
	return true;`);
}

// ── Nav icon, status bar, modals, notices ─────────────────────────────

export interface NavItemState {
	name: string;
	active: boolean;
	/** Classes of the nav item's svg other than `svg-icon` (Obsidian adds the icon id), [] without svg. */
	iconClasses: string[];
	/** Whether the svg draws the 橋 path (HASHI_ICON_PATH_PREFIX). */
	hashiGlyph: boolean;
	/** Computed colour of the svg (theme icon colour, 007 2.1/2.2), "" without svg. */
	iconColor: string;
	mainDocument: boolean;
}

/** Reads one sidebar entry (shared by navItemSnippet / navItemsSnippet). */
const NAV_ITEM = String.raw`
	const __navItems = () => __all(".vertical-tab-nav-item").filter((el) => !el.closest('[class*="search-result"]'));
	const __navItem = (item) => {
		const svg = item.querySelector("svg");
		let color = "";
		if (svg) { try { color = __win(svg).getComputedStyle(svg).color || ""; } catch (e) { color = ""; } }
		return {
			name: __text(item),
			active: item.classList.contains("is-active"),
			iconClasses: svg ? __cls(svg).filter((c) => c !== "svg-icon") : [],
			hashiGlyph: !!svg && [...svg.querySelectorAll("path")].some((p) => (p.getAttribute("d") || "").indexOf(${lit(HASHI_ICON_PATH_PREFIX)}) === 0),
			iconColor: color,
			mainDocument: item.ownerDocument === document,
		};
	};
`;

/** The settings sidebar entry labelled `name` (default Hashi's), or null when absent (007 2.3). */
export function navItemSnippet(name: string = HASHI_TAB_NAME): string {
	return sync(`${NAV_ITEM}
	const item = __navItems().find((el) => __text(el) === ${lit(name)});
	return item ? __navItem(item) : null;`);
}

/** Every settings sidebar entry in order (search results excluded), [] when the settings are closed (007 1.5, 2.1–2.3). */
export function navItemsSnippet(): string {
	return sync(`${NAV_ITEM}
	return __navItems().map(__navItem);`);
}

export interface StatusBarItem {
	/** The state class (友: is-connected / is-reconnecting / is-disconnected / is-error; 橋: is-idle / is-running / is-error). */
	state: string | null;
	/** aria-label (folds the tooltip and, for 友, the IDE bridge line). */
	label: string;
	/** 橋 only: the screen-reader announcement ("Hashi idle" …). */
	announcement?: string;
}

export interface StatusBarState {
	/** 友 — Tomo connection + IDE bridge (src/ui/status-bar/StatusBarIcon.ts). */
	tomo: StatusBarItem | null;
	/** 橋 — instruction executor (src/ui/statusBar.ts). */
	executor: StatusBarItem | null;
}

/** Hashi's two status-bar items (main window only), null where absent. */
export function statusBarSnippet(): string {
	return sync(`const read = (sel, states) => {
		const el = document.querySelector(sel);
		if (!el) return null;
		return { state: states.find((c) => el.classList.contains(c)) || null, label: el.getAttribute("aria-label") || "" };
	};
	const tomo = read(".hashi-status-bar", ["is-connected", "is-reconnecting", "is-disconnected", "is-error"]);
	const executor = read(".hashi-status-bar-bridge", ["is-idle", "is-running", "is-error"]);
	if (executor) executor.announcement = __text(document.querySelector(".hashi-status-bar-bridge .hashi-status-bar-bridge-sr"));
	return { tomo, executor };`);
}

export interface ModalState {
	/** "modal" for a Modal, "prompt" for a SuggestModal (bare `.prompt`). */
	kind: "modal" | "prompt";
	/** `.modal-title`, else the first heading in the content (ConfirmModal uses an h3). */
	title: string;
	/** Rendered text of the content: `[hidden]` and display:none descendants (a stale hint) left out. */
	text: string;
	/**
	 * Prompt only: each result's text (`.prompt-results .suggestion-item`), so
	 * names with spaces stay apart (folder pickers, 007 9.3/9.20); [] for a modal.
	 */
	items: string[];
	/** Prompt only: the highlighted result (`.is-selected` / aria-selected), else null. */
	selected: string | null;
	/** Visible inline hints/warnings (`.mod-warning` or a class containing "hint"; buttons excluded). */
	hints: string[];
	buttons: string[];
	/** The first input's placeholder and value, null without one. */
	input: { placeholder: string; value: string } | null;
	mainDocument: boolean;
}

/** Open dialogs in every document, bottom to top — the settings modal itself excluded. */
export function modalsSnippet(): string {
	return sync(`return __all(".modal-container .modal, .modal-container .prompt").filter((m) => !m.classList.contains("mod-settings") && __shown(m)).map((m) => {
		const prompt = m.classList.contains("prompt");
		const input = m.querySelector("input");
		const items = prompt ? [...m.querySelectorAll(".prompt-results .suggestion-item")].filter(__shown) : [];
		const selected = items.find((el) => el.classList.contains("is-selected") || el.getAttribute("aria-selected") === "true");
		return {
			kind: prompt ? "prompt" : "modal",
			title: __text(m.querySelector(".modal-title")) || __text(m.querySelector(".modal-content h1, .modal-content h2, .modal-content h3")),
			text: __visibleText(prompt ? m.querySelector(".prompt-results") : m.querySelector(".modal-content") || m),
			items: items.map(__text),
			selected: selected ? __text(selected) : null,
			hints: [...m.querySelectorAll('.mod-warning, [class*="hint"]')].filter((el) => el.tagName !== "BUTTON" && __visible(el)).map(__visibleText),
			buttons: [...m.querySelectorAll("button")].filter(__shown).map(__text),
			input: input ? { placeholder: input.getAttribute("placeholder") || "", value: input.value } : null,
			mainDocument: m.ownerDocument === document,
		};
	});`);
}

export interface SuggestionsState {
	/** "suggestion-container": Obsidian's inline suggest popup; "generic": `[class*=suggestion]` leaves. */
	via: "suggestion-container" | "generic";
	items: string[];
	/** The highlighted item (`.is-selected` / aria-selected), null when none. */
	selected: string | null;
	mainDocument: boolean;
}

/**
 * The inline text-field suggest popup (folder pickers, 007 5.10–5.12) in any
 * document — never a modal's or a suggest prompt's results, nor Hashi's own
 * views — or null when no popup is open. The topmost (last) popup wins.
 */
export function suggestionsSnippet(): string {
	return sync(`const outside = (el) => !el.closest(".modal-container, .prompt, [class*=hashi-]") && __shown(el);
	const selectedOf = (el) => el.classList.contains("is-selected") || el.getAttribute("aria-selected") === "true";
	const read = (via, items) => {
		const sel = items.find(selectedOf);
		return { via, items: items.map(__text), selected: sel ? __text(sel) : null, mainDocument: items[0].ownerDocument === document };
	};
	const popups = __all(".suggestion-container").filter((c) => outside(c) && c.querySelector(".suggestion-item"));
	const popup = popups[popups.length - 1];
	if (popup) return read("suggestion-container", [...popup.querySelectorAll(".suggestion-item")]);
	const leaves = __all('[class*="suggestion"]').filter((el) => outside(el) && !el.querySelector('[class*="suggest"]') && __text(el) !== "" && el.parentElement && /suggest/.test(el.parentElement.getAttribute("class") || ""));
	return leaves.length > 0 ? read("generic", leaves) : null;`);
}

export interface NoticeItem {
	/** Rendered text of the notice: `[hidden]` and display:none descendants left out. */
	text: string;
	/** Whether the notice is in the document the snippet ran in. */
	mainDocument: boolean;
	/** Whether the clean-state style (which always hides notices) is active in the notice's document: present, but not on screenshots. */
	hiddenByCleanState: boolean;
}

export interface NoticesState {
	/** "notice-container": `.notice-container .notice`; "notice": bare `.notice` fallback; "none": no notice reachable. */
	via: "notice-container" | "notice" | "none";
	/** In document order. */
	notices: NoticeItem[];
}

/**
 * Obsidian notices (`new Notice`, raised by Hashi through `deps.notice`, e.g.
 * 007 7.8 "IDE bridge token regenerated") in every reachable document — the
 * main window's and, when Obsidian shows one there, the settings window's.
 * Read from the DOM regardless of the clean-state style: Obsidian removes a
 * notice when it hides it, so presence means raised; `hiddenByCleanState` says
 * a screenshot will not show it. Evaluate it in the main target: from a
 * separate settings window's own target where `app` is not defined, the main
 * document is out of reach and the result is `{ via: "none", notices: [] }`.
 */
export function noticesSnippet(): string {
	return sync(`const shown = (selector) => __all(selector).filter(__shown);
	const contained = shown(".notice-container .notice");
	const found = contained.length > 0 ? contained : shown(".notice");
	const via = contained.length > 0 ? "notice-container" : found.length > 0 ? "notice" : "none";
	const cleanState = (doc) => doc.querySelector("style[" + ${lit(CLEAN_STATE_MARK)} + "]") !== null;
	return { via, notices: found.map((n) => ({ text: __visibleText(n), mainDocument: n.ownerDocument === document, hiddenByCleanState: cleanState(n.ownerDocument) })) };`);
}

// ── Theme, clean state, console tap ───────────────────────────────────

/** The theme each reachable document's body shows ("light", "dark" or "" when neither class is set). */
export function themeProbeSnippet(): string {
	return sync(`return __docs().map((d) => ({ mainDocument: d === document, theme: d.body && d.body.classList.contains("theme-dark") ? "dark" : d.body && d.body.classList.contains("theme-light") ? "light" : "" }));`);
}

export const CLEAN_STATE_MARK = "data-hashi-clean-state";

/** What the clean state hides before a shot: carets, tooltips, hover popovers, notices. */
const CLEAN_STATE_CSS = `*, *::before, *::after { caret-color: transparent !important; }
.cm-cursorLayer, .cm-dropCursor { visibility: hidden !important; }
.tooltip, .popover.hover-popover, .notice-container, .notice { display: none !important; }`;

/** The real status bar, hidden by `cleanStateSnippet({ hideStatusBar: true })` (docs shots default). */
export const HIDDEN_STATUS_BAR_SELECTOR = ".status-bar";

export const HIDE_STATUS_BAR_CSS = `${HIDDEN_STATUS_BAR_SELECTOR} { display: none !important; }`;

/**
 * Puts the clean-state style into every reachable document (one style each; a
 * second call replaces its text) and blurs the active element. Returns the
 * number of documents styled.
 */
export function cleanStateSnippet(options: { hideStatusBar?: boolean } = {}): string {
	const css = options.hideStatusBar === true ? `${CLEAN_STATE_CSS}\n${HIDE_STATUS_BAR_CSS}` : CLEAN_STATE_CSS;
	return sync(`const docs = __docs();
	for (const doc of docs) {
		let style = doc.querySelector("style[" + ${lit(CLEAN_STATE_MARK)} + "]");
		if (!style) {
			style = doc.createElement("style");
			style.setAttribute(${lit(CLEAN_STATE_MARK)}, "");
			(doc.head || doc.documentElement).append(style);
		}
		style.textContent = ${lit(css)};
		const active = doc.activeElement;
		if (active && active !== doc.body && typeof active.blur === "function") active.blur();
	}
	return docs.length;`);
}

/** Removes the clean-state style from every reachable document; returns how many it removed. */
export function undoCleanStateSnippet(): string {
	return sync(`const styles = __all("style[" + ${lit(CLEAN_STATE_MARK)} + "]");
	styles.forEach((el) => el.remove());
	return styles.length;`);
}

// ── Diagnostics ───────────────────────────────────────────────────────

/** A compact page state for failure evidence and readiness diagnosis. */
export function pageStateSnippet(): string {
	return sync(`const plugins = __app && __app.plugins ? __app.plugins.plugins || {} : null;
	return {
		pluginLoaded: plugins ? !!plugins[${lit(HASHI_TAB_ID)}] : null,
		documents: __docs().length,
		modals: __all(".modal-container").length,
		activeElement: document.activeElement ? document.activeElement.tagName.toLowerCase() : null,
	};`);
}
