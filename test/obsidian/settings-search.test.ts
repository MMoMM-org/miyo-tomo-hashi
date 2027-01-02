/**
 * Live tests of Obsidian's settings search over Hashi's declarative settings (spec
 * 007 checklist rows 8.1–8.26, PRD F6), in the shared live tests: npm run live:test
 * (#263; they were in test/obsidian-live/).
 *
 * Why this file exists: the search reaches Hashi's rows only through the definition
 * tree's names, descriptions and aliases; these tests type each row name (8.1–8.16)
 * and each alias the checklist names (8.17–8.24), prove a list entry is not a result
 * of its own (8.25) and choose a hit (8.26).
 *
 * Expectations: a row counts as listed when a hit in Hashi's group shows its name
 * (checks.ts `hashiRowListed`, so "Hooks" is not listed by the "Hooks directory"
 * hit). The alias rows assert every row definitions.ts gives that alias (checks.ts
 * `HASHI_SEARCH_ALIASES`, guarded against the tree).
 *
 * Waiting: `search` settles only once the input shows the query and the hits differ
 * from the read before it; every test first opens the settings and empties the
 * search, so no test reads another's results. 8.25 expects an absence, so it anchors
 * on a known query first (`searchAbsent`). Titles start `[007 x.y]`: the checklist's
 * "Automated by" column names them.
 */

import { expect, onTestFinished } from "vitest";
import type { ObsidianClient } from "obsidian-e2e";
import { HASHI_SEARCH_ALIASES, hashiRowListed, hitsContaining, missingRows } from "../obsidian-live/checks";
import { otherSettingsTab } from "../obsidian-live/cycles";
import { clearSearch, openSearchHit, searchAbsent } from "../obsidian-live/searchActions";
import { SharedDriver } from "./driver";
import { test } from "./setup";

/** 007 8.25: invented list entries no Hashi row name, description or alias contains. */
const LOCATION_ENTRY = "Zebrafinch notes";
const TAG_ENTRY = "quokka/";

/**
 * A driver whose search is emptied when the test ends, also when it failed: the
 * settings keep their query after they close, and the next test would open them on
 * its results.
 */
function searchingDriver(obsidian: ObsidianClient): SharedDriver {
	const d = new SharedDriver(obsidian);
	onTestFinished(async () => {
		await d.openSettings("first");
		await clearSearch(d);
		await d.closeSettings();
	});
	return d;
}

/** Settings open (on whichever tab they reopen at) with an empty search. */
async function freshSearch(obsidian: ObsidianClient): Promise<SharedDriver> {
	const d = searchingDriver(obsidian);
	await d.openSettings("first");
	await clearSearch(d);
	return d;
}

/** Searches `query` and expects every row of `rows` listed as a Hashi result. */
async function expectListed(obsidian: ObsidianClient, query: string, rows: readonly string[]): Promise<void> {
	const hits = await (await freshSearch(obsidian)).search(query);
	expect(missingRows(hits, rows), `rows not listed for ${JSON.stringify(query)}; hits: ${JSON.stringify(hits)}`).toEqual([]);
}

const byName = (obsidian: ObsidianClient, name: string) => expectListed(obsidian, name, [name]);
const byAlias = (obsidian: ObsidianClient, alias: string) => expectListed(obsidian, alias, HASHI_SEARCH_ALIASES[alias] ?? []);

// ── Row names (8.1–8.16) ──────────────────────────────────────────

test('[007 8.1] searching "Container component" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Container component"));
test('[007 8.2] searching "Connection" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Connection"));
test('[007 8.3] searching "Status" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Status"));
test('[007 8.4] searching "Enable" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Enable"));
test('[007 8.5] searching "Port" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Port"));
test('[007 8.6] searching "Auth token" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Auth token"));
test('[007 8.7] searching "Tomo inbox folder" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Tomo inbox folder"));
test('[007 8.8] searching "Execution mode" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Execution mode"));
test('[007 8.9] searching "Run log retention" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Run log retention"));
test('[007 8.10] searching "Clean up after full apply" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Clean up after full apply"));
test('[007 8.11] searching "Hooks directory" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Hooks directory"));
test('[007 8.12] searching "Hooks" lists Hooks and Hooks directory', ({ obsidian }) => expectListed(obsidian, "Hooks", ["Hooks", "Hooks directory"]));
test('[007 8.13] searching "Debug logging" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Debug logging"));
test('[007 8.14] searching "Template folder" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Template folder"));
test('[007 8.15] searching "Location folders" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Location folders"));
test('[007 8.16] searching "Tag filters" lists it as a Hashi result', ({ obsidian }) => byName(obsidian, "Tag filters"));

// ── Aliases (8.17–8.24) ───────────────────────────────────────────

test('[007 8.17] searching "docker" lists Container component and Connection', ({ obsidian }) => byAlias(obsidian, "docker"));
test('[007 8.18] searching "label" lists Container component', ({ obsidian }) => byAlias(obsidian, "label"));
test('[007 8.19] searching "IDE" lists Status, Enable, Port and Auth token', ({ obsidian }) => byAlias(obsidian, "IDE"));
test('[007 8.20] searching "websocket" lists Status, Enable, Port and Auth token', ({ obsidian }) => byAlias(obsidian, "websocket"));
test('[007 8.21] searching "scripts" lists Hooks and Hooks directory', ({ obsidian }) => byAlias(obsidian, "scripts"));
test('[007 8.22] searching "verbose" lists Debug logging', ({ obsidian }) => byAlias(obsidian, "verbose"));
test('[007 8.23] searching "trash" lists Clean up after full apply', ({ obsidian }) => byAlias(obsidian, "trash"));
test('[007 8.24] searching "delete" lists Clean up after full apply', ({ obsidian }) => byAlias(obsidian, "delete"));

// ── List entries and choosing a hit (8.25, 8.26) ──────────────────

test("[007 8.25] a location folder and a tag filter entry are not listed as search results of their own", async ({ obsidian, plugin }) => {
	const d = searchingDriver(obsidian);
	// Invented entries, seeded through data.json: nothing here is typed into the lists.
	await plugin.withPatchedData<Record<string, unknown>>((data) => ({ ...data, suggestionsLocationFolders: [LOCATION_ENTRY], suggestionsTagFilters: [TAG_ENTRY] }), async () => {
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
});

test("[007 8.26] choosing the Port search result opens the Hashi tab at the Port row", async ({ obsidian }) => {
	const d = searchingDriver(obsidian);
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
