/**
 * Live checks of Obsidian's settings search over Hashi's declarative settings
 * (spec 008 T3.5; spec 007 checklist rows 8.1–8.26, PRD F6). Host only — skips
 * where Obsidian is not installed (container, CI).
 *
 * Why this file exists: the search reaches Hashi's rows only through the
 * definition tree's names, descriptions and aliases; these checks type each
 * row name (8.1–8.16) and each alias the checklist names (8.17–8.24), prove a
 * list entry is not a result of its own (8.25) and choose a hit (8.26).
 *
 * Expectations: a row counts as listed when a hit in Hashi's group shows its
 * name (checks.ts `hashiRowListed`, so "Hooks" is not listed by the "Hooks
 * directory" hit). The alias rows assert every row definitions.ts gives that
 * alias (checks.ts `HASHI_SEARCH_ALIASES`, guarded against the tree) — the
 * checklist's "(and Connection)" for "docker" and "(and Hooks directory)" for
 * "scripts" are therefore required, as is 8.12's "Hooks and Hooks directory".
 *
 * Waiting: `driver.search` settles only once the input shows the query and the
 * hits differ from the pre-query read; every check first opens the settings
 * and empties the search (`clearSearch`), so no check reads
 * another's results (PRD Rule 2). 8.25 expects an absence, so it anchors on a
 * known query first (`searchAbsent`). The list entries of 8.25 are seeded
 * through data.json (invented values), not typed into the list editor; nothing
 * here changes a setting. Titles start `[007 x.y]` (ADR-6).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HASHI_SEARCH_ALIASES, hashiRowListed, hitsContaining, missingRows } from "./checks";
import { otherSettingsTab } from "./cycles";
import type { Driver } from "./driver";
import { buildVault } from "./fixtures";
import { installCheckHooks, launch, liveConfig, type LiveSession } from "./harness";
import { clearSearch, openSearchHit, searchAbsent } from "./searchActions";
import { freePort } from "./standins";

/** 007 8.25: invented list entries no Hashi row name, description or alias contains. */
const LOCATION_ENTRY = "Zebrafinch notes";
const TAG_ENTRY = "quokka/";

const skipNote = liveConfig.available ? "" : ` — skipped: ${liveConfig.skipReason ?? "Obsidian unavailable"}`;

describe.skipIf(!liveConfig.available)(`007 settings search${skipNote}`, () => {
	let s: LiveSession;

	beforeAll(async () => {
		const files = buildVault("standard", { bridge: await freePort() }, {}, { suggestionsLocationFolders: [LOCATION_ENTRY], suggestionsTagFilters: [TAG_ENTRY] });
		s = await launch({ label: "settings-search", files });
	});

	afterAll(async () => {
		await s?.close();
	});

	installCheckHooks(() => s);

	/** Settings open (on whichever tab they reopen at) with an empty search. */
	const freshSearch = async (): Promise<Driver> => {
		const d = s.driver;
		await d.openSettings("first");
		await clearSearch(d);
		return d;
	};

	/** Searches `query` and expects every row of `rows` listed as a Hashi result. */
	const expectListed = async (query: string, rows: readonly string[]): Promise<void> => {
		const d = await freshSearch();
		const hits = await d.search(query);
		expect(missingRows(hits, rows), `rows not listed for ${JSON.stringify(query)}; hits: ${JSON.stringify(hits)}`).toEqual([]);
	};

	const byName = (name: string) => expectListed(name, [name]);
	const byAlias = (alias: string) => expectListed(alias, HASHI_SEARCH_ALIASES[alias] ?? []);

	// ── Row names (8.1–8.16) ──────────────────────────────────────────

	it('[007 8.1] searching "Container component" lists it as a Hashi result', () => byName("Container component"));
	it('[007 8.2] searching "Connection" lists it as a Hashi result', () => byName("Connection"));
	it('[007 8.3] searching "Status" lists it as a Hashi result', () => byName("Status"));
	it('[007 8.4] searching "Enable" lists it as a Hashi result', () => byName("Enable"));
	it('[007 8.5] searching "Port" lists it as a Hashi result', () => byName("Port"));
	it('[007 8.6] searching "Auth token" lists it as a Hashi result', () => byName("Auth token"));
	it('[007 8.7] searching "Tomo inbox folder" lists it as a Hashi result', () => byName("Tomo inbox folder"));
	it('[007 8.8] searching "Execution mode" lists it as a Hashi result', () => byName("Execution mode"));
	it('[007 8.9] searching "Run log retention" lists it as a Hashi result', () => byName("Run log retention"));
	it('[007 8.10] searching "Clean up after full apply" lists it as a Hashi result', () => byName("Clean up after full apply"));
	it('[007 8.11] searching "Hooks directory" lists it as a Hashi result', () => byName("Hooks directory"));
	it('[007 8.12] searching "Hooks" lists Hooks and Hooks directory', () => expectListed("Hooks", ["Hooks", "Hooks directory"]));
	it('[007 8.13] searching "Debug logging" lists it as a Hashi result', () => byName("Debug logging"));
	it('[007 8.14] searching "Template folder" lists it as a Hashi result', () => byName("Template folder"));
	it('[007 8.15] searching "Location folders" lists it as a Hashi result', () => byName("Location folders"));
	it('[007 8.16] searching "Tag filters" lists it as a Hashi result', () => byName("Tag filters"));

	// ── Aliases (8.17–8.24) ───────────────────────────────────────────

	it('[007 8.17] searching "docker" lists Container component and Connection', () => byAlias("docker"));
	it('[007 8.18] searching "label" lists Container component', () => byAlias("label"));
	it('[007 8.19] searching "IDE" lists Status, Enable, Port and Auth token', () => byAlias("IDE"));
	it('[007 8.20] searching "websocket" lists Status, Enable, Port and Auth token', () => byAlias("websocket"));
	it('[007 8.21] searching "scripts" lists Hooks and Hooks directory', () => byAlias("scripts"));
	it('[007 8.22] searching "verbose" lists Debug logging', () => byAlias("verbose"));
	it('[007 8.23] searching "trash" lists Clean up after full apply', () => byAlias("trash"));
	it('[007 8.24] searching "delete" lists Clean up after full apply', () => byAlias("delete"));

	// ── List entries and choosing a hit (8.25, 8.26) ──────────────────

	it("[007 8.25] a location folder and a tag filter entry are not listed as search results of their own", async () => {
		const d = s.driver;
		await d.openSettings();
		// The seeded entries are in the lists, so their absence from the hits is not vacuous.
		expect((await d.list("Location folders"))?.entries, "seeded location folders").toContain(LOCATION_ENTRY);
		expect((await d.list("Tag filters"))?.entries, "seeded tag filters").toContain(TAG_ENTRY);
		await clearSearch(d);
		for (const entry of [LOCATION_ENTRY, TAG_ENTRY]) {
			const hits = await searchAbsent(d, entry);
			expect(hitsContaining(hits, entry), `hits for ${JSON.stringify(entry)}: ${JSON.stringify(hits)}`).toEqual([]);
		}
	});

	it("[007 8.26] choosing the Port search result opens the Hashi tab at the Port row", async () => {
		const d = s.driver;
		// The settings reopen on the last tab shown, so switch away from Hashi's first.
		const other = await otherSettingsTab(d);
		await d.openSettings("first");
		await d.switchTab(other);
		await clearSearch(d);
		expect((await d.settingsState()).hashiTab, `the settings start on "${other}", not Hashi's tab`).toBe(false);
		await d.search("Port", { accept: (h) => hashiRowListed(h, "Port") });
		const row = await openSearchHit(d, "Port");
		expect((await d.settingsState()).hashiTab, "Hashi's tab is shown after choosing the hit").toBe(true);
		expect(row, `the Port row on screen (highlight class: ${row.highlight ?? "none"})`).toMatchObject({ found: true, inView: true });
	});
});
