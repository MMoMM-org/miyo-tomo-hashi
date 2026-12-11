/**
 * Live checks of the Tomo Connection row (spec 008 T3.4; spec 007 checklist rows
 * 6.1 and 6.2). Host only — skips where Obsidian is not installed (container, CI).
 *
 * Why this file exists: the Connection row is the tab's only door to Docker.
 * These checks read it with no container attached and open the instance
 * picker — nothing more (ADR-8, PRD F7 AC3): the picker is closed with Escape,
 * never picked from, so no container is attached or changed. The standard
 * seed sets no `chosenInstanceName`, so Hashi never dials Docker by itself.
 *
 * Independence (PRD Rule 2): neither check changes a setting; the per-check
 * hooks close the settings (and the picker, should Escape fail) after each.
 * Titles start `[007 x.y]` (ADR-6); the expected values are the checklist's
 * "Expected" column.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dismissModal } from "./bridgeActions";
import { BRIDGE_COPY, DIALOG_COPY } from "./checks";
import { buildVault } from "./fixtures";
import { installCheckHooks, launch, liveConfig, type LiveSession } from "./harness";
import { freePort } from "./standins";

const skipNote = liveConfig.available ? "" : ` — skipped: ${liveConfig.skipReason ?? "Obsidian unavailable"}`;

describe.skipIf(!liveConfig.available)(`007 Tomo connection row${skipNote}`, () => {
	let s: LiveSession;

	beforeAll(async () => {
		s = await launch({ label: "settings-connection", files: buildVault("standard", { bridge: await freePort() }) });
	});

	afterAll(async () => {
		await s?.close();
	});

	installCheckHooks(() => s);

	it('[007 6.1] with no Tomo container attached the Connection row reads "Disconnected" and its button "Connect"', async () => {
		const d = s.driver;
		await d.openSettings();
		const row = await d.untilRow("Connection", (r) => r.desc === BRIDGE_COPY.disconnected, `the Connection row to read "${BRIDGE_COPY.disconnected}"`);
		expect(row.buttons.map((b) => b.label)).toEqual([BRIDGE_COPY.connect]);
	});

	it("[007 6.2] pressing Connect opens the Tomo instance picker (closed with Escape, nothing picked)", async () => {
		const d = s.driver;
		await d.openSettings();
		await d.untilRow("Connection", (r) => r.buttons.some((b) => b.label === BRIDGE_COPY.connect), `the "${BRIDGE_COPY.connect}" button`);
		await d.clickButton("Connection", BRIDGE_COPY.connect);
		const picker = await d.untilModal(DIALOG_COPY.pickerTitle);
		expect(picker.kind).toBe("modal");
		await dismissModal(d, DIALOG_COPY.pickerTitle);
	});
});
