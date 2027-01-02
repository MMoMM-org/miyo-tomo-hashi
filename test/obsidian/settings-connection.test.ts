/**
 * Live tests of the Tomo Connection row (spec 007 checklist rows 6.1 and 6.2), in
 * the shared live tests: npm run live:test (#263; they were in test/obsidian-live/).
 *
 * Why this file exists: the Connection row is the tab's only door to Docker. These
 * tests read it with no container attached and open the instance picker, nothing
 * more: the picker is closed with Escape, never picked from, so no container is
 * attached or changed. The default settings choose no instance, so Hashi never dials
 * Docker by itself. Titles start `[007 x.y]`: the checklist's "Automated by" column
 * names them, and the row-coverage gate in npm test checks that they agree.
 */

import { expect } from "vitest";
import { dialogs, escapeDialog, clickRowButton, untilDialog, untilRow } from "./settings";
import { openSettings, test } from "./setup";

const DISCONNECTED = "Disconnected";
const CONNECT = "Connect";
const PICKER = "Tomo instance";

test('[007 6.1] with no Tomo container attached the Connection row reads "Disconnected" and its button "Connect"', async ({ obsidian }) => {
	await openSettings(obsidian);

	const row = await untilRow(obsidian, "Connection", (each) => each.desc === DISCONNECTED, `the Connection row to read "${DISCONNECTED}"`);
	expect(row.buttons.map((each) => each.label)).toEqual([CONNECT]);
});

test("[007 6.2] pressing Connect opens the Tomo instance picker (closed with Escape, nothing picked)", async ({ obsidian }) => {
	await openSettings(obsidian);
	await untilRow(obsidian, "Connection", (each) => each.buttons.some((button) => button.label === CONNECT), `the "${CONNECT}" button`);

	await clickRowButton(obsidian, "Connection", CONNECT);
	try {
		await untilDialog(obsidian, PICKER);
	} finally {
		if ((await dialogs(obsidian)).some((each) => each.title === PICKER)) await escapeDialog(obsidian, PICKER);
	}
	expect(await obsidian.dev.runtimeErrors()).toEqual([]);
});
