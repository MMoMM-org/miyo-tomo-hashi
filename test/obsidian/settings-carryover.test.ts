/**
 * Live tests that saved settings carry over into the declarative tab (spec 007
 * checklist rows 4.1 upgrade and 9.19 old list values), in the shared live tests:
 * npm run live:test (#263; they were in test/obsidian-live/).
 *
 * Why this file exists: both rows start Hashi on the `upgrade` seed — a
 * settings_version 2 data.json with every editable setting non-default, the auth
 * token, a location folder the vault does not have and, for 9.19, the tag filters
 * `["a/","b/"]` — and read what the tab shows. Hashi migrates the file to
 * settings_version 3 on load, so the tests assert the carried VALUES, never
 * `settings_version` on disk. Each test loads the seed itself and puts data.json and
 * the plugin back after it (withSeed), so 9.19's deleted folder cannot reach 4.1.
 */

import { expect } from "vitest";
import type { PluginSettings } from "../../src/types/index";
import { controlMismatches, LIST_COPY, shownSettings } from "../obsidian-live/checks";
import type { ControlState } from "../obsidian-live/page";
import { buildVault, hashiData, MISSING_FOLDER, SEED_TOKEN } from "../obsidian-live/fixtures";
import { freePort } from "../obsidian-live/standins";
import { clickListEntryButton, settingList, settingRow, until, withSeed } from "./settings";
import { openSettings, test } from "./setup";
import type { ObsidianClient, PluginHandle } from "obsidian-e2e";

/** 007 9.19: the old tag filters, each one list entry after the upgrade. */
const OLD_TAG_FILTERS = ["a/", "b/"];
const OVERRIDES: Partial<PluginSettings> = { suggestionsTagFilters: OLD_TAG_FILTERS };

/** Runs `run` with the settings open on the upgrade seed, which it gets. */
async function onUpgradeSeed(obsidian: ObsidianClient, plugin: PluginHandle, run: (seed: PluginSettings) => Promise<void>): Promise<void> {
	const ports = { bridge: await freePort() };
	const seed = hashiData("upgrade", ports, OVERRIDES);
	if (seed === null) throw new Error("The upgrade seed has no data.json");
	await withSeed(obsidian, plugin, buildVault("upgrade", ports, {}, OVERRIDES), seed, async () => {
		await openSettings(obsidian);
		await run(seed);
	});
}

test("[007 4.1] after the upgrade all 13 settings show the saved values; the auth token is unchanged", async ({ obsidian, plugin }) => onUpgradeSeed(obsidian, plugin, async (seed) => {
	const expected = shownSettings(seed);

	const shown: Record<string, ControlState | null> = {};
	for (const { row } of expected.rows) shown[row] = (await settingRow(obsidian, row))?.control ?? null;
	expect(controlMismatches(expected.rows, shown), "rows not showing their saved value").toEqual([]);
	for (const list of expected.lists) {
		expect((await settingList(obsidian, list.intro))?.entries, `entries of "${list.intro}"`).toEqual(list.entries);
	}
	expect((await settingRow(obsidian, "Auth token"))?.token).toBe(SEED_TOKEN);
}));

test("[007 9.19] old list values are one entry each; the missing folder stays listed and deletable", async ({ obsidian, plugin }) => onUpgradeSeed(obsidian, plugin, async () => {
	expect((await settingList(obsidian, "Tag filters"))?.entries).toEqual(OLD_TAG_FILTERS);
	const folders = (await settingList(obsidian, "Location folders"))?.entries ?? [];
	expect(folders, "the folder the vault does not have is still listed").toContain(MISSING_FOLDER);
	await clickListEntryButton(obsidian, "Location folders", MISSING_FOLDER, LIST_COPY.delete);
	const remaining = folders.filter((folder) => folder !== MISSING_FOLDER);
	await until(
		obsidian,
		() => settingList(obsidian, "Location folders"),
		(list) => JSON.stringify(list?.entries) === JSON.stringify(remaining),
		`"Location folders" to be ${JSON.stringify(remaining)} after deleting ${JSON.stringify(MISSING_FOLDER)}`,
	);
}));
