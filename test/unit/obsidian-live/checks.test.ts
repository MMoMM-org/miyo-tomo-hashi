// @vitest-environment node
/**
 * Pure check helpers of the live suites (spec 008 Phase 3, checks.ts): what a
 * check reads off the snippets' results — header hits among search results
 * (007 1.4), when a polled search has settled, which Hashi rows a search
 * lists (007 8.1–8.25), sentence case (007 3.2), what the tab shows
 * for a settings object and how a read differs from it (007 4.1, 4.2, 4.5).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../../src/types/index";
import type { SettingDefinitionList } from "obsidian";
import { buildSettingDefinitions } from "../../../src/settings/definitions";
import { validatePort, validateVaultPath } from "../../../src/settings/settingValues";
import {
	BRIDGE_COPY,
	bridgeStatus,
	controlMismatches,
	DIALOG_COPY,
	folderSuggestionProblems,
	foldersUnder,
	HASHI_SEARCH_ALIASES,
	HASHI_SEARCH_ROWS,
	hashiRowListed,
	headerSearchHits,
	hitsContaining,
	HEADER_TAGLINE,
	INLINE_ERRORS,
	inlineMessageSettler,
	isHiddenPath,
	LIST_COPY,
	listenErrorEntries,
	missingRows,
	PICKER_PLACEHOLDERS,
	sameEntries,
	searchSettler,
	seededTags,
	withParentTags,
	sentenceCaseProblem,
	TAG_PROMPT_COPY,
	shownSettings,
	SUGGESTIONS_EDITOR,
	TOKEN_FORMAT,
	visibleFolders,
	type ShownValue,
} from "../../obsidian-live/checks";
import type { ConsoleEntry, ConsoleKind } from "../../obsidian-live/consoleTap";
import { hashiData, MISSING_FOLDER, SEED_TOKEN } from "../../obsidian-live/fixtures";
import { HASHI_TAB_NAME, type ControlState, type SearchHits } from "../../obsidian-live/page";

const hits = (...list: [string, string][]): SearchHits => ({ via: "groups", query: "", hits: list.map(([tab, text]) => ({ tab, text })) });

describe("headerSearchHits (007 1.4)", () => {
	it("finds hits showing the header's name, tagline or Documentation link in Hashi's group or an unknown one", () => {
		expect(headerSearchHits(hits([HASHI_TAB_NAME, HASHI_TAB_NAME], ["", HEADER_TAGLINE], [HASHI_TAB_NAME, "Documentation"]))).toHaveLength(3);
	});

	it("ignores Hashi's own rows and another tab's Documentation hit", () => {
		expect(headerSearchHits(hits([HASHI_TAB_NAME, "Status"], ["Community plugins", "Documentation"], ["General", "Help"]))).toEqual([]);
	});

	it("guards the tagline against HeaderSection.ts", () => {
		const source = readFileSync(path.resolve(__dirname, "../../../src/settings/HeaderSection.ts"), "utf8");
		expect(source).toContain(JSON.stringify(HEADER_TAGLINE));
	});
});

describe("searchSettler (settings search waits)", () => {
	const state = (...texts: string[]): SearchHits => ({ via: texts.length > 0 ? "groups" : "none", query: "q", hits: texts.map((text) => ({ tab: HASHI_TAB_NAME, text })) });
	const feed = (accept: (hits: SearchHits) => boolean, reads: SearchHits[]) => reads.map((r) => accept(r));

	it("settles on two equal reads in a row", () => {
		expect(feed(searchSettler({}), [state("Port"), state("Port")])).toEqual([false, true]);
		expect(feed(searchSettler({}), [state(), state("Port"), state("Port")])).toEqual([false, false, true]);
	});

	it("never settles on the state it must change from (search not re-rendered yet)", () => {
		const before = state("Execution mode");
		expect(feed(searchSettler({ changedFrom: before }), [before, before, before, state(), state()])).toEqual([false, false, false, false, true]);
	});

	it("with a query, settles only on reads whose search input shows that query (T3.5 hardening)", () => {
		const other = { ...state("Port"), query: "Por" };
		expect(feed(searchSettler({ query: "q" }), [other, other, state("Port"), state("Port")])).toEqual([false, false, false, true]);
		const noInput = { ...state("Port"), query: null };
		expect(feed(searchSettler({ query: "q" }), [noInput, noInput, noInput])).toEqual([false, false, false]);
	});

	it("waits until `accept` holds", () => {
		const accept = searchSettler({ accept: (h) => h.hits.some((x) => x.text === "Port") });
		expect(feed(accept, [state(), state(), state("Port"), state("Port")])).toEqual([false, false, false, true]);
	});
});

describe("sentenceCaseProblem (007 3.2)", () => {
	const NOUNS = ["Tomo", "Hashi"];

	it("accepts sentence case, proper nouns anywhere", () => {
		for (const h of ["Tomo chat", "Instruction executor", "Suggestions editor", "Ask Tomo now"]) expect(sentenceCaseProblem(h, NOUNS)).toBeNull();
	});

	it("names the offending word", () => {
		expect(sentenceCaseProblem("Instruction Executor", NOUNS)).toMatch(/"Executor"/);
		expect(sentenceCaseProblem("tomo chat", NOUNS)).toMatch(/first letter/);
		expect(sentenceCaseProblem("", NOUNS)).toMatch(/empty/);
	});
});

describe("shownSettings (007 4.1, 4.5: what the tab shows for saved settings)", () => {
	const upgrade = hashiData("upgrade", { bridge: 40123 });
	if (upgrade === null) throw new Error("upgrade seed is null");

	it("covers the 13 editable settings: 11 row controls and the 2 lists", () => {
		const shown = shownSettings(upgrade);
		expect(shown.rows).toHaveLength(11);
		expect(shown.lists.map((l) => l.intro)).toEqual(["Location folders", "Tag filters"]);
		expect(new Set(shown.rows.map((r) => r.row)).size).toBe(11);
	});

	it("maps each setting to the value its control holds: text as is, port as text, dropdowns by option value, toggles as booleans", () => {
		const byRow = Object.fromEntries(shownSettings(upgrade).rows.map((r) => [r.row, r.value]));
		expect(byRow).toEqual({
			"Container component": "stories",
			Enable: true,
			Port: "40123",
			"Tomo inbox folder": "Inbox",
			"Execution mode": "auto-run",
			"Run log retention": "only-after-failed",
			"Clean up after full apply": true,
			"Hooks directory": "Scripts/hooks",
			Hooks: "disabled",
			"Debug logging": true,
			"Template folder": "Templates",
		});
		expect(shownSettings(upgrade).lists).toEqual([
			{ intro: "Location folders", entries: ["Projects", MISSING_FOLDER, "Areas"] },
			{ intro: "Tag filters", entries: ["project/", "area/"] },
		]);
	});

	it("differs from the defaults in every row and list for the upgrade seed (4.1 proves carry-over, not defaults)", () => {
		const defaults = shownSettings(DEFAULT_SETTINGS);
		const carried = shownSettings(upgrade);
		carried.rows.forEach((r, i) => expect(r.value, r.row).not.toEqual(defaults.rows[i]?.value));
		carried.lists.forEach((l, i) => expect(l.entries, l.intro).not.toEqual(defaults.lists[i]?.entries));
		expect(upgrade.ideBridgeAuthToken).toBe(SEED_TOKEN);
	});
});

describe("controlMismatches (compare read controls with expected values)", () => {
	const ctl = (value: ControlState["value"], label?: string): ControlState => ({ kind: "text", value, disabled: false, ...(label === undefined ? {} : { label }) });
	const expected: ShownValue[] = [
		{ row: "Container component", value: "tomo" },
		{ row: "Enable", value: false },
		{ row: "Execution mode", value: "confirm", label: "Confirm before run" },
	];

	it("is empty when every row shows its value (and label where given)", () => {
		expect(controlMismatches(expected, { "Container component": ctl("tomo"), Enable: ctl(false), "Execution mode": ctl("confirm", "Confirm before run") })).toEqual([]);
	});

	it("names each row whose value or label differs, and rows that are missing", () => {
		const problems = controlMismatches(expected, { "Container component": ctl("stories"), "Execution mode": ctl("confirm", "Silent") });
		expect(problems).toHaveLength(3);
		expect(problems[0]).toMatch(/Container component.*"tomo".*"stories"/);
		expect(problems[1]).toMatch(/Enable.*not found/);
		expect(problems[2]).toMatch(/Execution mode.*label.*"Confirm before run".*"Silent"/);
	});

	it("does not treat a toggle's false as the text \"false\"", () => {
		expect(controlMismatches([{ row: "Enable", value: false }], { Enable: ctl("false") })).toHaveLength(1);
	});
});

describe("INLINE_ERRORS (007 5.1–5.7 inline messages)", () => {
	it("are the messages Hashi's validators show (src/settings/settingValues.ts)", () => {
		expect(validateVaultPath("/abs")).toBe(INLINE_ERRORS.absolutePath);
		expect(validateVaultPath("C:\\x")).toBe(INLINE_ERRORS.driveLetter);
		expect(validateVaultPath("a/../b")).toBe(INLINE_ERRORS.traversal);
		expect(validateVaultPath("a//b")).toBe(INLINE_ERRORS.traversal);
		expect(validatePort(23026)).toBe(INLINE_ERRORS.portKado);
	});

	it("keep the checklist's wording", () => {
		expect(INLINE_ERRORS.absolutePath).toBe("Invalid path (absolute path)");
		expect(INLINE_ERRORS.driveLetter).toBe("Invalid path (Windows drive letter)");
		expect(INLINE_ERRORS.traversal).toBe("Invalid path (traversal or empty segment)");
		expect(INLINE_ERRORS.portKado).toBe("Port 23026 is reserved for Kado.");
	});
});

describe("inlineMessageSettler (007 5.5/5.7: the message of the input as typed, not an earlier one)", () => {
	const at = (text: string | null) => ({ error: text === null ? null : { text, via: "setting-item-error" } });

	it("settles on the second equal non-empty message in a row", () => {
		const settled = inlineMessageSettler();
		expect(settled(at("Value must be at least 1024"))).toBe(false);
		expect(settled(at("Value must be at least 1024"))).toBe(true);
	});

	it("does not settle on no message, an empty message or a message that is still changing", () => {
		const settled = inlineMessageSettler();
		expect(settled(at(null))).toBe(false);
		expect(settled(at(null))).toBe(false);
		expect(settled(at(" "))).toBe(false);
		expect(settled(at(" "))).toBe(false);
		expect(settled(at("Value must be at least 1024"))).toBe(false);
		expect(settled(at("Port must be a whole number from 1024 to 65535."))).toBe(false);
		expect(settled(at("Port must be a whole number from 1024 to 65535."))).toBe(true);
	});
});

describe("isHiddenPath / visibleFolders (007 5.10–5.12 folder pickers)", () => {
	it("calls a path hidden when any segment starts with a dot", () => {
		expect(isHiddenPath(".tomo-hashi")).toBe(true);
		expect(isHiddenPath(".tomo-hashi/hooks")).toBe(true);
		expect(isHiddenPath("Projects/.cache/x")).toBe(true);
		expect(isHiddenPath("Projects/Birdhouse")).toBe(false);
		expect(isHiddenPath("a..b")).toBe(false);
	});

	it("lists every non-hidden folder of a file map, nested ones included, sorted and once each", () => {
		const files = { "Welcome.md": "", "Inbox/a.md": "", "Inbox/b.md": "", "Scripts/hooks/README.md": "", ".tomo-hashi/hooks/README.md": "", ".obsidian/app.json": "", "Projects/.cache/x.md": "" };
		expect(visibleFolders(files)).toEqual(["Inbox", "Projects", "Scripts", "Scripts/hooks"]);
	});

	it("keeps a visible folder that only holds a hidden one", () => {
		expect(visibleFolders({ "Projects/.cache/x.md": "" })).toEqual(["Projects"]);
	});
});

describe("folderSuggestionProblems (007 5.10–5.12: only existing, non-hidden folders)", () => {
	const folders = ["Inbox", "Projects", "Scripts", "Scripts/hooks"];

	it("is empty when every item is an existing visible folder or the vault root", () => {
		expect(folderSuggestionProblems(["/", "Inbox", "Scripts/hooks"], folders)).toEqual([]);
	});

	it("names hidden items and items that are not existing folders", () => {
		const problems = folderSuggestionProblems(["Inbox", ".tomo-hashi/hooks", "Welcome.md", "Archive/Gone"], folders);
		expect(problems).toHaveLength(3);
		expect(problems[0]).toMatch(/"\.tomo-hashi\/hooks".*hidden/);
		expect(problems[1]).toMatch(/"Welcome\.md".*not an existing folder/);
		expect(problems[2]).toMatch(/"Archive\/Gone".*not an existing folder/);
	});

	it("reports an empty picker: nothing offered proves nothing", () => {
		expect(folderSuggestionProblems([], folders)).toEqual(["the picker offered no folder"]);
	});
});

describe("IDE bridge copy (007 6.1, 7.1–7.9)", () => {
	const rows = readFileSync(path.resolve(__dirname, "../../../src/settings/rows.ts"), "utf8");

	it("bridgeStatus renders the Status row's running line for a port and a client count", () => {
		expect(bridgeStatus(40123, 0)).toBe("Running on 127.0.0.1:40123 — 0 client(s)");
		expect(bridgeStatus(40123, 1)).toBe("Running on 127.0.0.1:40123 — 1 client(s)");
	});

	it("matches the copy in src/settings/rows.ts", () => {
		expect(rows).toContain("`Running on 127.0.0.1:${state.port} — ${state.clientCount} client(s)`");
		for (const text of Object.values(BRIDGE_COPY)) expect(rows, text).toContain(JSON.stringify(text));
	});

	it("DIALOG_COPY matches the confirm dialog and the instance picker", () => {
		const confirm = readFileSync(path.resolve(__dirname, "../../../src/ui/ConfirmModal.ts"), "utf8");
		const picker = readFileSync(path.resolve(__dirname, "../../../src/settings/InstancePickerModal.ts"), "utf8");
		expect(confirm).toContain(`text: ${JSON.stringify(DIALOG_COPY.cancel)}`);
		expect(confirm).toContain(`text: ${JSON.stringify(DIALOG_COPY.confirm)}`);
		expect(picker).toContain(`setText(${JSON.stringify(DIALOG_COPY.pickerTitle)})`);
	});

	it("TOKEN_FORMAT accepts hashi_<UUID> and rejects anything else", () => {
		expect(TOKEN_FORMAT.test(SEED_TOKEN)).toBe(true);
		expect(TOKEN_FORMAT.test("hashi_")).toBe(false);
		expect(TOKEN_FORMAT.test(`${SEED_TOKEN}x`)).toBe(false);
		expect(TOKEN_FORMAT.test(SEED_TOKEN.replace("hashi_", "kado_"))).toBe(false);
	});
});

describe("listenErrorEntries (007 7.5: the port error shows in the console exactly once)", () => {
	const entry = (kind: ConsoleKind, text: string): ConsoleEntry => ({ window: "main", kind, text, at: 0 });

	it("keeps failing entries that name the port and an in-use reason", () => {
		const found = listenErrorEntries(
			[
				entry("error", "[hashi/ide] listen failed: port 40123 in use"),
				entry("exception", "Error: listen EADDRINUSE: address already in use 127.0.0.1:40123"),
				entry("warn", "port 40123 in use"),
				entry("error", "port 40124 in use"),
				entry("error", "something else on 40123"),
			],
			40123,
		);
		expect(found.map((e) => e.kind)).toEqual(["error", "exception"]);
	});

	it("does not take a longer port that contains the number", () => {
		expect(listenErrorEntries([entry("error", "port 401234 in use")], 40123)).toEqual([]);
	});
});

describe("settings search rows (007 8.1–8.25)", () => {
	/** Every searchable row of the definition tree (header and list entries excluded) with its aliases. */
	const searchableRows = (): { name: string; aliases: string[] }[] => {
		const noop = () => undefined;
		const list = (): SettingDefinitionList => ({ type: "list", heading: "", items: [] });
		const tree = buildSettingDefinitions({
			manifest: { id: "miyo-tomo-hashi", name: HASHI_TAB_NAME, version: "0.0.0", minAppVersion: "1.14.4", description: "", author: "" },
			isBridgeRunning: () => false,
			rows: { header: noop, connection: noop, ideStatus: noop, authToken: noop },
			lists: { locationFolders: list, tagFilters: list },
		});
		const rows: { name: string; aliases: string[] }[] = [];
		const walk = (items: readonly unknown[]) => {
			for (const item of items as { name?: string; aliases?: string[]; searchable?: boolean; type?: string; items?: unknown[] }[]) {
				if (item.type === "list") continue;
				if (item.type === "group") walk(item.items ?? []);
				else if (item.name !== undefined && item.searchable !== false) rows.push({ name: item.name, aliases: item.aliases ?? [] });
			}
		};
		walk(tree);
		return rows;
	};

	it("HASHI_SEARCH_ROWS names every searchable row of the definition tree, in order", () => {
		expect([...HASHI_SEARCH_ROWS]).toEqual(searchableRows().map((r) => r.name));
	});

	it("HASHI_SEARCH_ALIASES lists exactly the rows whose definitions.ts aliases contain each term (8.17–8.24)", () => {
		const rows = searchableRows();
		for (const [term, expected] of Object.entries(HASHI_SEARCH_ALIASES)) {
			const owners = rows.filter((r) => r.aliases.some((a) => a.toLowerCase() === term.toLowerCase())).map((r) => r.name);
			expect(owners, term).toEqual(expected);
		}
		expect(Object.keys(HASHI_SEARCH_ALIASES)).toEqual(["docker", "label", "IDE", "websocket", "scripts", "verbose", "trash", "delete"]);
	});

	it("hashiRowListed finds the row's own hit, not a longer row name that contains it", () => {
		const both = hits([HASHI_TAB_NAME, "Hooks directory"], [HASHI_TAB_NAME, "Hooks"]);
		expect(hashiRowListed(both, "Hooks")).toBe(true);
		expect(hashiRowListed(both, "Hooks directory")).toBe(true);
		const dirOnly = hits([HASHI_TAB_NAME, "Hooks directory Vault-relative path to the directory scanned for hook scripts."]);
		expect(hashiRowListed(dirOnly, "Hooks")).toBe(false);
		expect(hashiRowListed(hits([HASHI_TAB_NAME, "Hooks Policy for executing user-authored hook scripts."]), "hooks")).toBe(true);
		expect(hashiRowListed(hits([HASHI_TAB_NAME, "execution Mode How the executor presents a run"]), "Execution mode")).toBe(true);
	});

	it("hashiRowListed rejects another tab's hit and a missing row; accepts the generic fallback", () => {
		expect(hashiRowListed(hits(["Core plugins", "Port"]), "Port")).toBe(false);
		expect(hashiRowListed(hits([HASHI_TAB_NAME, "Status"]), "Port")).toBe(false);
		expect(hashiRowListed({ via: "generic", query: "", hits: [{ tab: "", text: "Port" }] }, "Port")).toBe(true);
	});

	it("missingRows names each expected row the hits do not list", () => {
		const shown = hits([HASHI_TAB_NAME, "Status"], [HASHI_TAB_NAME, "Port"]);
		expect(missingRows(shown, ["Status", "Port"])).toEqual([]);
		expect(missingRows(shown, ["Status", "Enable", "Auth token"])).toEqual(["Enable", "Auth token"]);
	});

	it("hitsContaining returns hits in any tab whose text contains the text, case-insensitive", () => {
		const shown = hits(["Files and links", "Zebrafinch notes"], [HASHI_TAB_NAME, "Location folders"]);
		expect(hitsContaining(shown, "zebrafinch")).toEqual([{ tab: "Files and links", text: "Zebrafinch notes" }]);
		expect(hitsContaining(shown, "quokka")).toEqual([]);
	});
});

describe("settings lists (007 9.1–9.18, 9.20)", () => {
	const src = (rel: string) => readFileSync(path.resolve(__dirname, "../../../src", rel), "utf8");

	it("LIST_COPY matches the lists' empty states and + labels (src/settings/lists.ts)", () => {
		const lists = src("settings/lists.ts");
		for (const list of [LIST_COPY.locations, LIST_COPY.tags]) {
			expect(lists).toContain(`"${list.key}", ${JSON.stringify(list.empty)}`);
			expect(lists).toContain(`name: ${JSON.stringify(list.add)}`);
		}
		expect(LIST_COPY.locations.intro).toBe("Location folders");
		expect(LIST_COPY.tags.intro).toBe("Tag filters");
	});

	it("TAG_PROMPT_COPY matches the tag prompt (lists.ts) and its hints and Cancel (TextPromptModal.ts)", () => {
		const lists = src("settings/lists.ts");
		const modal = src("settings/TextPromptModal.ts");
		expect(lists).toContain(`title: ${JSON.stringify(TAG_PROMPT_COPY.title)}`);
		expect(lists).toContain(`placeholder: ${JSON.stringify(TAG_PROMPT_COPY.placeholder)}`);
		expect(lists).toContain(`submitLabel: ${JSON.stringify(TAG_PROMPT_COPY.add)}`);
		expect(modal).toContain(`text: ${JSON.stringify(TAG_PROMPT_COPY.cancel)}`);
		expect(modal).toContain(`HINT_EMPTY = ${JSON.stringify(TAG_PROMPT_COPY.emptyHint)}`);
		expect(modal).toContain(`HINT_DUPLICATE = ${JSON.stringify(TAG_PROMPT_COPY.duplicateHint)}`);
	});

	it("SUGGESTIONS_EDITOR names the editor's view type and its open command", () => {
		expect(src("ui/suggestions-view/index.ts")).toContain(`VIEW_TYPE_SUGGESTIONS_EDITOR = ${JSON.stringify(SUGGESTIONS_EDITOR.viewType)}`);
		const [plugin, id] = SUGGESTIONS_EDITOR.command.split(":");
		expect(plugin).toBe("miyo-tomo-hashi");
		expect(src("commands/registerCommands.ts")).toContain(`OPEN_SUGGESTIONS_EDITOR_ID = ${JSON.stringify(id)}`);
		expect(src("ui/suggestions-view/tabs/SuggestionsTab.ts")).toContain(`readonly label = ${JSON.stringify(SUGGESTIONS_EDITOR.subtab)}`);
	});

	it("PICKER_PLACEHOLDERS match the Location and Tag pickers", () => {
		expect(src("ui/suggestions-view/pickers/LocationPicker.ts")).toContain(JSON.stringify(PICKER_PLACEHOLDERS.location));
		expect(src("ui/suggestions-view/pickers/TagPicker.ts")).toContain(JSON.stringify(PICKER_PLACEHOLDERS.tag));
	});

	it("sameEntries compares a saved value with a list, in order", () => {
		expect(sameEntries(["a/", "b/"], ["a/", "b/"])).toBe(true);
		expect(sameEntries([], [])).toBe(true);
		expect(sameEntries(["b/", "a/"], ["a/", "b/"])).toBe(false);
		expect(sameEntries(["a/"], ["a/", "a/"])).toBe(false);
		expect(sameEntries(undefined, [])).toBe(false);
		expect(sameEntries("a/", ["a/"])).toBe(false);
		expect(sameEntries([1], ["1"])).toBe(false);
	});

	it("foldersUnder keeps the roots and their nested folders, not name prefixes", () => {
		const folders = ["Areas", "Projects", "Projects/Birdhouse", "ProjectsOld", "Templates"];
		expect(foldersUnder(folders, ["Projects"])).toEqual(["Projects", "Projects/Birdhouse"]);
		expect(foldersUnder(folders, ["Projects", "Areas"])).toEqual(["Areas", "Projects", "Projects/Birdhouse"]);
		expect(foldersUnder(folders, [])).toEqual([]);
	});

	it("seededTags lists the frontmatter tags of a file map with Obsidian's leading #, sorted and unique", () => {
		const files = {
			"Projects/Birdhouse.md": "---\ntags: [project/birdhouse]\n---\n\n# Birdhouse\n",
			"Areas/Garden.md": "---\ntags: [area/garden, project/birdhouse]\n---\n",
			"Welcome.md": "# Welcome\n\ntags: [not/frontmatter]\n",
			"data.json": "{}",
			"image.png": new Uint8Array([1, 2]),
		};
		expect(seededTags(files)).toEqual(["#area/garden", "#project/birdhouse"]);
	});

	it("withParentTags adds every ancestor of each tag (a parent tag covers its children; 007 9.20 owner decision), sorted and unique", () => {
		expect(withParentTags(["#area/garden", "#project/birdhouse"])).toEqual(["#area", "#area/garden", "#project", "#project/birdhouse"]);
		expect(withParentTags(["#a/b/c", "#a/x", "#solo"])).toEqual(["#a", "#a/b", "#a/b/c", "#a/x", "#solo"]);
		expect(withParentTags([])).toEqual([]);
	});
});
