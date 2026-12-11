/**
 * Pure check helpers of the live suites (spec 008 Phase 3).
 *
 * Why this file exists: page.ts holds the in-page snippets that READ Obsidian;
 * the logic a check applies to what they return (is this hit the header, has
 * the search settled, is this heading sentence case) is plain TypeScript that
 * runs in Node and is unit-tested in test/unit/obsidian-live/checks.test.ts.
 * Keeping it here keeps page.ts to snippets; every Phase 3 suite puts its
 * pure helpers in this module.
 */
import type { EditableKey } from "../../src/settings/settingValues";
import type { PluginSettings } from "../../src/types/index";
import { unexpectedEntries } from "./checkHooks";
import type { ConsoleEntry } from "./consoleTap";
import { HASHI_TAB_NAME, type ControlState, type SearchHit, type SearchHits } from "./page";

/** Hashi's header tagline (src/settings/HeaderSection.ts TAGLINE; checks.test.ts guards the copy). */
export const HEADER_TAGLINE = "Bridge to your Tomo session — chat, review, run.";

/** A hit in Hashi's group, or in a group the markup does not name (generic fallback, tab ""). */
const inHashiTab = (hit: SearchHit): boolean => hit.tab === HASHI_TAB_NAME || hit.tab === "";

/**
 * Search hits that show Hashi's brand header (007 1.4 expects none): a hit naming
 * the plugin, the tagline or the "Documentation" link, in Hashi's group or in a
 * group the markup does not name (generic fallback). Hashi's own rows and other
 * tabs' "Documentation" hits are not the header.
 */
export function headerSearchHits(hits: SearchHits): SearchHit[] {
	return hits.hits.filter((h) => inHashiTab(h) && (h.text.includes(HASHI_TAB_NAME) || h.text.includes(HEADER_TAGLINE) || /\bDocumentation\b/.test(h.text)));
}

export interface SearchSettle {
	/** The hits shown before the query: never settle on them (Obsidian may not have re-rendered yet). */
	changedFrom?: SearchHits;
	/** The query typed: settle only on reads whose search input shows it (page.ts `SearchHits.query`). */
	query?: string;
	/** Settle only once this holds (e.g. a known query shows its row). */
	accept?: (hits: SearchHits) => boolean;
}

/**
 * Stateful accept function for polling search hits: true on the second of two
 * equal reads in a row that differ from `changedFrom`, show `query` in the
 * search input and satisfy `accept`. Two equal reads alone may be the pre-query
 * screen when Obsidian debounces the search; anchoring on a different, known
 * state closes that gap (driver.search anchors on the pre-query read by default).
 */
export function searchSettler(settle: SearchSettle): (hits: SearchHits) => boolean {
	const baseline = settle.changedFrom === undefined ? null : JSON.stringify(settle.changedFrom.hits);
	let previous: string | null = null;
	return (hits) => {
		const key = JSON.stringify(hits.hits);
		// The query is part of "equal": two reads only count once both show the same input value.
		const read = JSON.stringify([hits.query, hits.hits]);
		const stable = read === previous;
		previous = read;
		const reflected = settle.query === undefined || hits.query === settle.query;
		return stable && reflected && key !== baseline && (settle.accept?.(hits) ?? true);
	};
}

// ── Settings search rows (007 8.1–8.26) ──────────────────────────────

/** Hashi's searchable rows in tab order (src/settings/definitions.ts; checks.test.ts guards the list). */
export const HASHI_SEARCH_ROWS = [
	"Container component",
	"Connection",
	"Status",
	"Enable",
	"Port",
	"Auth token",
	"Tomo inbox folder",
	"Execution mode",
	"Run log retention",
	"Clean up after full apply",
	"Hooks directory",
	"Hooks",
	"Debug logging",
	"Template folder",
	"Location folders",
	"Tag filters",
] as const;

/**
 * The rows each 007 8.17–8.24 alias search must list: every row whose
 * definitions.ts aliases contain the term (checks.test.ts derives it from the
 * tree), so the checklist's "(and Connection)" / "(and Hooks directory)" are
 * required too.
 */
export const HASHI_SEARCH_ALIASES: Readonly<Record<string, readonly string[]>> = {
	docker: ["Container component", "Connection"],
	label: ["Container component"],
	IDE: ["Status", "Enable", "Port", "Auth token"],
	websocket: ["Status", "Enable", "Port", "Auth token"],
	scripts: ["Hooks directory", "Hooks"],
	verbose: ["Debug logging"],
	trash: ["Clean up after full apply"],
	delete: ["Clean up after full apply"],
};

/**
 * Whether the search lists Hashi's row `name` itself: a Hashi (or unnamed-group)
 * hit containing the name, case-insensitive, once every longer Hashi row name
 * that contains it is taken out of the text — "Hooks" is not listed by the
 * "Hooks directory" hit. Containment, not equality: a hit's text may be the
 * whole result item incl. its description (page.ts SEARCH_HITS, ADR-11), and
 * page.ts `__bestHit` matches on containment too.
 */
export function hashiRowListed(hits: SearchHits, name: string): boolean {
	const wanted = name.toLowerCase();
	const longer = HASHI_SEARCH_ROWS.map((r) => r.toLowerCase()).filter((r) => r !== wanted && r.includes(wanted));
	return hits.hits.some((h) => inHashiTab(h) && longer.reduce((text, r) => text.split(r).join(" "), h.text.toLowerCase()).includes(wanted));
}

/** The rows of `expected` the search does not list (hashiRowListed), in order; empty when all are listed. */
export function missingRows(hits: SearchHits, expected: readonly string[]): string[] {
	return expected.filter((name) => !hashiRowListed(hits, name));
}

/** Hits in any tab whose text contains `text`, case-insensitive (007 8.25 expects none for a list entry). */
export function hitsContaining(hits: SearchHits, text: string): SearchHit[] {
	const wanted = text.toLowerCase();
	return hits.hits.filter((h) => h.text.toLowerCase().includes(wanted));
}

/**
 * Why `text` is not sentence case (007 3.2), or null: the first letter upper
 * case, every later word lower case unless it is one of `properNouns`.
 */
export function sentenceCaseProblem(text: string, properNouns: readonly string[]): string | null {
	const words = text.trim().split(/\s+/).filter((w) => w !== "");
	const first = words[0];
	if (first === undefined) return "empty heading";
	if (first[0] !== first[0]?.toUpperCase()) return `${JSON.stringify(text)}: first letter is not upper case`;
	const capitalised = words.slice(1).find((w) => /^\p{Lu}/u.test(w) && !properNouns.includes(w));
	return capitalised === undefined ? null : `${JSON.stringify(text)}: ${JSON.stringify(capitalised)} is capitalised`;
}

// ── Saved settings as the tab shows them (007 4.1, 4.2, 4.5) ──────────

/** The row control of each editable setting (src/settings/definitions.ts names); typed so a new key fails the build. */
const SETTING_ROWS: Readonly<Record<EditableKey, string>> = {
	containerComponent: "Container component",
	ideBridgeEnabled: "Enable",
	ideBridgePort: "Port",
	tomoInboxFolder: "Tomo inbox folder",
	executionMode: "Execution mode",
	runLogRetention: "Run log retention",
	cleanupAfterFullApply: "Clean up after full apply",
	hooksDir: "Hooks directory",
	hooksPolicy: "Hooks",
	debugLogging: "Debug logging",
	suggestionsTemplateFolder: "Template folder",
};

/** A row control's expected value (page.ts ControlState.value) and, for dropdowns, optionally its shown label. */
export interface ShownValue {
	row: string;
	value: string | boolean;
	label?: string;
}

export interface ShownList {
	/** The list's intro row ("Location folders", "Tag filters"). */
	intro: string;
	entries: string[];
}

/**
 * What Hashi's tab shows for `settings` — the 13 editable settings: 11 row
 * controls (a number input holds its value as text, a dropdown its option
 * value, a toggle a boolean) and the 2 lists' entries in saved order.
 */
export function shownSettings(settings: PluginSettings): { rows: ShownValue[]; lists: ShownList[] } {
	const rows = (Object.entries(SETTING_ROWS) as [EditableKey, string][]).map(([key, row]) => {
		const value = settings[key];
		return { row, value: typeof value === "boolean" ? value : String(value) };
	});
	return {
		rows,
		lists: [
			{ intro: "Location folders", entries: [...settings.suggestionsLocationFolders] },
			{ intro: "Tag filters", entries: [...settings.suggestionsTagFilters] },
		],
	};
}

/** One line per row whose control is missing or shows another value (or label) than expected; empty when all match. */
export function controlMismatches(expected: readonly ShownValue[], read: Readonly<Record<string, ControlState | null | undefined>>): string[] {
	const problems: string[] = [];
	for (const want of expected) {
		const got = read[want.row];
		if (got === null || got === undefined) {
			problems.push(`"${want.row}": row or control not found`);
			continue;
		}
		if (got.value !== want.value) problems.push(`"${want.row}": expected ${JSON.stringify(want.value)}, shows ${JSON.stringify(got.value)}`);
		if (want.label !== undefined && got.label !== want.label) problems.push(`"${want.row}": expected label ${JSON.stringify(want.label)}, shows ${JSON.stringify(got.label ?? null)}`);
	}
	return problems;
}

// ── Value validation and folder pickers (007 5.1–5.12) ────────────────

/**
 * The inline messages of 007 5.1–5.6, as the checklist words them (checks.test.ts guards them
 * against settingValues.ts). Rows 5.5/5.7 expect Obsidian's built-in number validation message
 * (owner decision 2026-12-11), whose wording is Obsidian's — so they assert any non-empty message.
 */
export const INLINE_ERRORS = {
	absolutePath: "Invalid path (absolute path)",
	driveLetter: "Invalid path (Windows drive letter)",
	traversal: "Invalid path (traversal or empty segment)",
	portKado: "Port 23026 is reserved for Kado.",
} as const;

/**
 * Stateful accept function for polling a row's inline message after typing: true on
 * the second equal, non-empty message in a row — so a check reads the message once
 * Obsidian's validation settled, never a transient one.
 */
export function inlineMessageSettler(): (row: { error: { text: string } | null }) => boolean {
	let previous: string | null = null;
	return (row) => {
		const text = row.error?.text.trim() ?? "";
		const stable = text !== "" && text === previous;
		previous = text === "" ? null : text;
		return stable;
	};
}

/** Whether a vault path is hidden: one of its segments starts with a dot (Obsidian does not index those folders). */
export function isHiddenPath(p: string): boolean {
	return p.split("/").some((seg) => seg.startsWith("."));
}

/** The non-hidden folders of a vault file map (vault-relative paths), nested ones included, sorted. */
export function visibleFolders(files: Readonly<Record<string, unknown>>): string[] {
	const folders = new Set<string>();
	for (const file of Object.keys(files)) {
		const segments = file.split("/").slice(0, -1);
		for (let i = 1; i <= segments.length; i++) {
			const folder = segments.slice(0, i).join("/");
			if (isHiddenPath(folder)) break;
			folders.add(folder);
		}
	}
	return [...folders].sort();
}

/**
 * Why the folder picker's items are not "only existing, non-hidden folders"
 * (007 5.10–5.12): one line per hidden item or item that is not a folder of
 * `folders` (the vault root "/" counts as one). An empty picker is a problem
 * too — it would pass every other rule without showing anything.
 */
export function folderSuggestionProblems(items: readonly string[], folders: readonly string[]): string[] {
	if (items.length === 0) return ["the picker offered no folder"];
	const problems: string[] = [];
	for (const item of items) {
		if (isHiddenPath(item)) problems.push(`${JSON.stringify(item)}: hidden folder offered`);
		else if (item !== "/" && !folders.includes(item)) problems.push(`${JSON.stringify(item)}: not an existing folder`);
	}
	return problems;
}

// ── Connection and IDE bridge (007 6.1, 6.2, 7.1–7.9) ───────────────

/** Copy of the Connection, Status and Auth token rows (src/settings/rows.ts; checks.test.ts guards it). */
export const BRIDGE_COPY = {
	disconnected: "Disconnected",
	connect: "Connect",
	stopped: "Stopped",
	copy: "Copy",
	copied: "Copied!",
	regenerate: "Regenerate",
	regenerateTitle: "Regenerate token?",
	regenerated: "IDE bridge token regenerated",
} as const;

/** The confirm dialog's buttons (src/ui/ConfirmModal.ts) and the instance picker's title (src/settings/InstancePickerModal.ts). */
export const DIALOG_COPY = {
	cancel: "Cancel",
	confirm: "Confirm",
	pickerTitle: "Tomo instance",
} as const;

/** Hashi's token format (src/ide-bridge/token.ts: `hashi_${randomUUID()}`). */
export const TOKEN_FORMAT = /^hashi_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The Status row while the bridge listens on `port` with `clients` connected. */
export function bridgeStatus(port: number, clients: number): string {
	return `Running on 127.0.0.1:${port} — ${clients} client(s)`;
}

/**
 * The failing console entries that report the bridge's port `port` as taken
 * (007 7.5: "the developer console shows the error exactly once"): the text
 * names the port as a whole number and says "in use" or EADDRINUSE.
 */
export function listenErrorEntries(entries: readonly ConsoleEntry[], port: number): ConsoleEntry[] {
	const names = new RegExp(`(?<!\\d)${port}(?!\\d)`);
	return unexpectedEntries(entries).filter((e) => names.test(e.text) && /in use|EADDRINUSE/i.test(e.text));
}

// ── Settings lists (007 9.1–9.18, 9.20) ───────────────────────────────

/** One of Hashi's two settings lists: its intro row, settings key, empty state and `+` label. */
export interface ListSpec {
	intro: string;
	key: "suggestionsLocationFolders" | "suggestionsTagFilters";
	empty: string;
	add: string;
}

/** The two lists (src/settings/lists.ts; checks.test.ts guards the copy) and the entries' delete button. */
export const LIST_COPY = {
	locations: { intro: "Location folders", key: "suggestionsLocationFolders", empty: "All folders are offered.", add: "Add folder" },
	tags: { intro: "Tag filters", key: "suggestionsTagFilters", empty: "All tags are offered.", add: "Add tag filter" },
	/** Label of a list entry's delete button (Obsidian core list; ADR-11 — confirmed on the host run, T5.2). */
	delete: "Delete",
} as const satisfies { locations: ListSpec; tags: ListSpec; delete: string };

/** The tag-filter prompt (src/settings/lists.ts + TextPromptModal.ts; checks.test.ts guards the copy). */
export const TAG_PROMPT_COPY = {
	title: "Add tag filter",
	placeholder: "topic/",
	add: "Add",
	cancel: "Cancel",
	emptyHint: "Enter a value.",
	duplicateHint: "Already in the list.",
} as const;

/** Search-field placeholders of the Location and Tag pickers (src/ui/suggestions-view/pickers) — how a check tells the prompts apart. */
export const PICKER_PLACEHOLDERS = {
	location: "Choose a location…",
	tag: "Choose a tag…",
} as const;

/** Whether a saved value (data.json or memory) is exactly the list `entries`, in order. */
export function sameEntries(value: unknown, entries: readonly string[]): boolean {
	return Array.isArray(value) && value.length === entries.length && value.every((v, i) => v === entries[i]);
}

/** The folders of `folders` that are one of `roots` or nested under one (a picker limited to the list entries, 007 9.20). */
export function foldersUnder(folders: readonly string[], roots: readonly string[]): string[] {
	return folders.filter((f) => roots.some((r) => f === r || f.startsWith(`${r}/`))).sort();
}

/**
 * The tags a file map's notes declare in a `tags: [a, b]` frontmatter line, as
 * Obsidian's tag index names them (leading `#`), sorted and unique — what an
 * unlimited tag picker offers (007 9.20). Only inline-array frontmatter is read:
 * the seeds use no other form.
 */
export function seededTags(files: Readonly<Record<string, unknown>>): string[] {
	const tags = new Set<string>();
	for (const [file, content] of Object.entries(files)) {
		if (!file.endsWith(".md") || typeof content !== "string") continue;
		const frontmatter = /^---\n([\s\S]*?)\n---/.exec(content)?.[1] ?? "";
		const line = /^tags:\s*\[(.*)\]\s*$/m.exec(frontmatter)?.[1];
		if (line === undefined) continue;
		for (const tag of line.split(",").map((t) => t.trim()).filter((t) => t !== "")) tags.add(`#${tag}`);
	}
	return [...tags].sort();
}

/**
 * `tags` plus every ancestor of each (`#area` for `#area/garden`), sorted and
 * unique — what the unlimited tag picker offers: a parent tag covers its
 * children (007 9.20, owner decision 2026-12-11; third host run).
 */
export function withParentTags(tags: readonly string[]): string[] {
	const all = new Set<string>();
	for (const tag of tags) {
		const parts = tag.split("/");
		for (let depth = 1; depth <= parts.length; depth++) all.add(parts.slice(0, depth).join("/"));
	}
	return [...all].sort();
}

/**
 * The Suggestions editor's view type (src/ui/suggestions-view/index.ts), Hashi's "Open Tomo editor"
 * command and the sub-tab that renders suggestion cards (SuggestionsTab.ts label; checks.test.ts guards all three).
 */
export const SUGGESTIONS_EDITOR = {
	viewType: "miyo-suggestions-editor",
	command: "miyo-tomo-hashi:open-suggestions-editor",
	subtab: "Suggestions",
} as const;
