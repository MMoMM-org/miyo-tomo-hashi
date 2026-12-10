/**
 * Live checks that saved settings carry over into the declarative tab (spec 008
 * T3.2; spec 007 checklist rows 4.1 upgrade and 9.19 old list values). Host
 * only — skips where Obsidian is not installed (container, CI).
 *
 * Why this file exists: both rows start Obsidian on the `upgrade` seed — a
 * settings_version 2 data.json with every editable setting non-default, the
 * auth token, a location folder the vault does not have and, for 9.19, the tag
 * filters `["a/","b/"]` — and read what the tab shows. Hashi migrates the file
 * to settings_version 3 on load, so the checks assert the carried VALUES, never
 * `settings_version` on disk.
 *
 * Independence (PRD Rule 2): 4.1 only reads; 9.19 deletes the missing folder to
 * prove it is deletable, and that cannot be undone through the UI (the picker
 * offers existing folders only). So each row gets its own launch on the same
 * seed: nothing 9.19 changes can reach 4.1, in either order.
 *
 * Titles start `[007 x.y]` (ADR-6); the expected values are the checklist's
 * "Expected" column.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { controlMismatches, shownSettings } from "./checks";
import { buildVault, hashiData, MISSING_FOLDER, SEED_TOKEN } from "./fixtures";
import { installCheckHooks, launch, liveConfig, type LiveSession } from "./harness";
import { freePort } from "./standins";
import type { PluginSettings } from "../../src/types/index";

/** 007 9.19: the old tag filters, each one list entry after the upgrade. */
const OLD_TAG_FILTERS = ["a/", "b/"];

const OVERRIDES: Partial<PluginSettings> = { suggestionsTagFilters: OLD_TAG_FILTERS };

/** Label of a list entry's delete button (Obsidian core list; ADR-11 — confirmed on the host run, T5.2). */
const DELETE_LABEL = "Delete";

const skipNote = liveConfig.available ? "" : ` — skipped: ${liveConfig.skipReason ?? "Obsidian unavailable"}`;

/** Launches Obsidian on the upgrade seed for one describe block; returns the seed it wrote. */
function upgradeLaunch(label: string): { session: () => LiveSession; seed: () => PluginSettings } {
	let s: LiveSession;
	let seed: PluginSettings;
	beforeAll(async () => {
		const ports = { bridge: await freePort() };
		const data = hashiData("upgrade", ports, OVERRIDES);
		if (data === null) throw new Error("The upgrade seed has no data.json");
		seed = data;
		s = await launch({ label, files: buildVault("upgrade", ports, {}, OVERRIDES) });
	});
	afterAll(async () => {
		await s?.close();
	});
	installCheckHooks(() => s);
	return { session: () => s, seed: () => seed };
}

describe.skipIf(!liveConfig.available)(`007 settings carry-over: upgrade${skipNote}`, () => {
	const { session, seed } = upgradeLaunch("settings-carryover");

	it("[007 4.1] after the upgrade all 13 settings show the saved values; the auth token is unchanged", async () => {
		const d = session().driver;
		const expected = shownSettings(seed());
		await d.openSettings();
		expect(controlMismatches(expected.rows, await d.controls(expected.rows.map((r) => r.row))), "rows not showing their saved value").toEqual([]);
		for (const list of expected.lists) {
			expect((await d.list(list.intro))?.entries, `entries of "${list.intro}"`).toEqual(list.entries);
		}
		expect((await d.row("Auth token"))?.token).toBe(SEED_TOKEN);
	});
});

describe.skipIf(!liveConfig.available)(`007 settings carry-over: old list values${skipNote}`, () => {
	const { session } = upgradeLaunch("settings-carryover-lists");

	it("[007 9.19] old list values are one entry each; the missing folder stays listed and deletable", async () => {
		const d = session().driver;
		await d.openSettings();
		expect((await d.list("Tag filters"))?.entries).toEqual(OLD_TAG_FILTERS);
		const folders = (await d.list("Location folders"))?.entries ?? [];
		expect(folders, "the folder the vault does not have is still listed").toContain(MISSING_FOLDER);
		await d.listEntryButton("Location folders", MISSING_FOLDER, DELETE_LABEL);
		const remaining = folders.filter((f) => f !== MISSING_FOLDER);
		await d.until(
			() => d.list("Location folders"),
			(l) => JSON.stringify(l?.entries) === JSON.stringify(remaining),
			`"Location folders" to be ${JSON.stringify(remaining)} after deleting ${JSON.stringify(MISSING_FOLDER)}`,
		);
	});
});
