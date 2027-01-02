/**
 * Live tests of a fresh install (spec 007 checklist rows 4.2, 4.3, 4.5, 7.1 and 7.2),
 * in the shared live tests: npm run live:test (#263; they were in test/obsidian-live/).
 *
 * Why this file exists: a fresh install has no data.json. These tests start Hashi that
 * way, read the defaults, start the IDE bridge for the first time and put an old
 * data.json back. Each runs in plugin.withPatchedData(): afterwards data.json is what
 * it was and the plugin loads again, since the harness alone restores the file only.
 *
 * Deviation from the old checks: 4.5 closed Obsidian, put the old data.json back and
 * started Obsidian again. Here the plugin is disabled, the file put back and the
 * plugin enabled: it reads its settings from disk the same way, and the run keeps
 * its one Obsidian. 7.1 and 7.2 bind the default port 23027 and skip when it is taken
 * (on the Mac, your own Hashi may hold it). Titles start `[007 x.y]`: the checklist's
 * "Automated by" column names them.
 */

import { expect, onTestFinished, type TestContext } from "vitest";
import type { ObsidianClient, PluginHandle } from "obsidian-e2e";
import { DEFAULT_SETTINGS } from "../../src/types/index";
import { BRIDGE_COPY, bridgeStatus, controlMismatches, shownSettings, TOKEN_FORMAT, type ShownValue } from "../obsidian-live/checks";
import { hashiData } from "../obsidian-live/fixtures";
import { freePort, isPortBusy } from "../obsidian-live/standins";
import { SharedDriver } from "./driver";
import { test } from "./setup";

/** Hashi's default bridge port (7.1/7.2 bind it on a fresh install). */
const DEFAULT_PORT = DEFAULT_SETTINGS.ideBridgePort;

/** 007 4.2: the defaults of a fresh install, as the checklist lists them. */
const FRESH_DEFAULTS: ShownValue[] = [
	{ row: "Container component", value: "tomo" },
	{ row: "Enable", value: false },
	{ row: "Port", value: String(DEFAULT_PORT) },
	{ row: "Execution mode", value: "confirm", label: "Confirm before run" },
	{ row: "Run log retention", value: "always", label: "Always keep" },
	{ row: "Clean up after full apply", value: false },
	{ row: "Hooks directory", value: ".tomo-hashi/hooks" },
	{ row: "Hooks", value: "ask", label: "Ask" },
	{ row: "Debug logging", value: false },
];

/** 007 4.3: empty folders and the lists' empty states. */
const FRESH_EMPTY_FOLDERS: ShownValue[] = [
	{ row: "Tomo inbox folder", value: "" },
	{ row: "Template folder", value: "" },
];
const FRESH_EMPTY_LISTS = [
	{ intro: "Location folders", empty: "All folders are offered." },
	{ intro: "Tag filters", empty: "All tags are offered." },
];

/** Runs `run` on a fresh install: no settings in data.json, so Hashi starts on its defaults. */
function onFreshInstall<T>(plugin: PluginHandle, run: () => Promise<T>): Promise<T> {
	// null is what loadData() gives when there is no data.json.
	return plugin.withPatchedData(() => null as unknown as Record<string, unknown>, run);
}

/** Skips the test when the default port is taken (the owner's Obsidian may run its bridge there). */
async function skipIfDefaultPortBusy(skip: TestContext["skip"]): Promise<void> {
	if (await isPortBusy(DEFAULT_PORT)) skip(`port ${DEFAULT_PORT} in use`);
}

/** Turns Enable on and waits until the bridge runs on `port`; turns it off again when the test ends. */
async function startBridge(obsidian: ObsidianClient, d: SharedDriver, port: number): Promise<void> {
	onTestFinished(async () => {
		const off = new SharedDriver(obsidian);
		await off.openSettings();
		await off.setToggle("Enable", false);
		await off.untilSettingDesc("Status", BRIDGE_COPY.stopped);
		await off.closeSettings();
	});
	await d.setToggle("Enable", true);
	await d.untilSettingDesc("Status", bridgeStatus(port, 0));
}

test('[007 4.2] fresh install: Container component "tomo", Enable off, Port 23027, Confirm before run, Always keep, clean-up off, hooks directory and policy, debug off', async ({ obsidian, plugin }) =>
	onFreshInstall(plugin, async () => {
		const d = new SharedDriver(obsidian);
		await d.openSettings();
		expect(controlMismatches(FRESH_DEFAULTS, await d.controls(FRESH_DEFAULTS.map((r) => r.row))), "rows not showing their default").toEqual([]);
	}));

test("[007 4.3] fresh install: Tomo inbox folder and Template folder empty; both lists show their empty state", async ({ obsidian, plugin }) =>
	onFreshInstall(plugin, async () => {
		const d = new SharedDriver(obsidian);
		await d.openSettings();
		expect(controlMismatches(FRESH_EMPTY_FOLDERS, await d.controls(FRESH_EMPTY_FOLDERS.map((r) => r.row))), "folder rows not empty").toEqual([]);
		for (const { intro, empty } of FRESH_EMPTY_LISTS) {
			const list = await d.list(intro);
			expect(list?.entries, `entries of "${intro}"`).toEqual([]);
			expect(list?.empty, `empty state of "${intro}"`).toBe(empty);
		}
	}));

test("[007 7.2] while the bridge runs, Port is locked (read-only) and shows 23027", async ({ obsidian, plugin, skip }) => {
	await skipIfDefaultPortBusy(skip);
	await onFreshInstall(plugin, async () => {
		const d = new SharedDriver(obsidian);
		await d.openSettings();
		await startBridge(obsidian, d, DEFAULT_PORT);
		const port = await d.untilRow("Port", (r) => r.control.disabled, "the Port control to lock");
		expect(port.control.value).toBe(String(DEFAULT_PORT));
	});
});

test("[007 7.1] turning Enable on starts the bridge on 127.0.0.1:23027 and shows the new auth token without reopening the tab", async ({ obsidian, plugin, skip }) => {
	await skipIfDefaultPortBusy(skip);
	await onFreshInstall(plugin, async () => {
		const d = new SharedDriver(obsidian);
		await d.openSettings();
		const before = (await d.row("Auth token"))?.token ?? null;
		await startBridge(obsidian, d, DEFAULT_PORT);
		// Same open tab, no reopen: the token row must re-render with the minted token.
		const row = await d.untilRow("Auth token", (r) => r.token !== null && TOKEN_FORMAT.test(r.token), "the Auth token row to show a hashi_<UUID> token");
		expect(row.token).not.toBe(before);
	});
});

test("[007 4.5] closing Obsidian, putting the old data.json back and starting again brings the previous values back", async ({ obsidian, plugin }) =>
	onFreshInstall(plugin, async () => {
		const d = new SharedDriver(obsidian);
		await d.openSettings();
		const defaults = shownSettings(DEFAULT_SETTINGS).rows;
		expect(controlMismatches(defaults, await d.controls(defaults.map((r) => r.row))), "a fresh install shows the defaults").toEqual([]);
		await d.closeSettings();

		const old = hashiData("upgrade", { bridge: await freePort() });
		if (old === null) throw new Error("The upgrade seed has no data.json");
		// As closing and starting again: the plugin is off while the file is put back.
		await plugin.disable();
		await plugin.data<unknown>().write(old);
		await plugin.enable();
		await plugin.waitUntilReady();

		const expected = shownSettings(old);
		await d.openSettings();
		expect(controlMismatches(expected.rows, await d.controls(expected.rows.map((r) => r.row))), "rows not showing the restored value").toEqual([]);
		for (const list of expected.lists) {
			expect((await d.list(list.intro))?.entries, `entries of "${list.intro}"`).toEqual(list.entries);
		}
		expect((await d.row("Auth token"))?.token).toBe(old.ideBridgeAuthToken);
	}));
