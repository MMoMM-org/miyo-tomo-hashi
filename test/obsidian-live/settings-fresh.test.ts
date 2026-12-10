/**
 * Live checks of a fresh install (spec 008 T3.2; spec 007 checklist rows 4.2,
 * 4.3 defaults, 4.5 restoring an old data.json, 7.1/7.2 the bridge on the
 * default port). Host only — skips where Obsidian is not installed (container, CI).
 *
 * Why this file exists: these rows start Obsidian on the `fresh` seed — no
 * data.json, as after a first install — and read what the tab shows by default.
 *
 * Independence (PRD Rule 2), one launch per block:
 *   - defaults (4.2, 4.3, 7.2): 4.2/4.3 only read. 7.2 turns the bridge on and
 *     off again (undoAfter); what stays behind is the token the first start
 *     created, which neither 4.2 nor 4.3 looks at.
 *   - first bridge start (7.1): it must see the token being CREATED, so no other
 *     check may have started the bridge in its vault before — its own launch.
 *   - restore (4.5): it replaces data.json and restarts, so nothing fresh is
 *     left afterwards — its own launch.
 * 7.1/7.2 bind the default port 23027, which the owner's own Obsidian may hold:
 * they probe it first and skip, not fail, when it is busy (ADR-8, PRD F7 AC2).
 *
 * Titles start `[007 x.y]` (ADR-6); the expected values are the checklist's
 * "Expected" column.
 */
import { afterAll, beforeAll, describe, expect, it, type TestContext } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/types/index";
import { undoAfter } from "./checkHooks";
import { controlMismatches, shownSettings, type ShownValue } from "./checks";
import { buildVault, DATA_JSON, hashiData } from "./fixtures";
import { installCheckHooks, launch, liveConfig, type LiveSession } from "./harness";
import { RESTART_TEST_TIMEOUT_MS } from "./lifecycle";
import { freePort, isPortBusy } from "./standins";

/** Hashi's default bridge port (7.1/7.2 bind it on a fresh install). */
const DEFAULT_PORT = DEFAULT_SETTINGS.ideBridgePort;

/** 007 7.1: the Status row once the bridge listens on the default port. */
const RUNNING_STATUS = `Running on 127.0.0.1:${DEFAULT_PORT} — 0 client(s)`;

/** Hashi's token format (src/ide-bridge/token.ts: `hashi_${randomUUID()}`). */
const TOKEN_FORMAT = /^hashi_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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

const skipNote = liveConfig.available ? "" : ` — skipped: ${liveConfig.skipReason ?? "Obsidian unavailable"}`;

/** Launches Obsidian on the fresh seed (no data.json) for one describe block. */
function freshLaunch(label: string): () => LiveSession {
	let s: LiveSession;
	beforeAll(async () => {
		s = await launch({ label, files: buildVault("fresh", { bridge: await freePort() }) });
	});
	afterAll(async () => {
		await s?.close();
	});
	installCheckHooks(() => s);
	return () => s;
}

/** Skips the check when the default port is taken (the owner's Obsidian may run its bridge there). */
async function skipIfDefaultPortBusy(ctx: TestContext): Promise<void> {
	if (await isPortBusy(DEFAULT_PORT)) ctx.skip(`port ${DEFAULT_PORT} in use`);
}

/** Turns the bridge on in the open tab and waits for it to listen; turns it off again after the check. */
async function startBridge(s: LiveSession): Promise<void> {
	const d = s.driver;
	undoAfter(s, "turning the bridge off", async () => {
		await d.openSettings();
		await d.setToggle("Enable", false);
		await d.untilSettingDesc("Status", "Stopped");
		await d.closeSettings();
	});
	await d.setToggle("Enable", true);
	await d.untilSettingDesc("Status", RUNNING_STATUS);
}

describe.skipIf(!liveConfig.available)(`007 fresh install: defaults${skipNote}`, () => {
	const session = freshLaunch("settings-fresh");

	it('[007 4.2] fresh install: Container component "tomo", Enable off, Port 23027, Confirm before run, Always keep, clean-up off, hooks directory and policy, debug off', async () => {
		const d = session().driver;
		await d.openSettings();
		expect(controlMismatches(FRESH_DEFAULTS, await d.controls(FRESH_DEFAULTS.map((r) => r.row))), "rows not showing their default").toEqual([]);
	});

	it("[007 4.3] fresh install: Tomo inbox folder and Template folder empty; both lists show their empty state", async () => {
		const d = session().driver;
		await d.openSettings();
		expect(controlMismatches(FRESH_EMPTY_FOLDERS, await d.controls(FRESH_EMPTY_FOLDERS.map((r) => r.row))), "folder rows not empty").toEqual([]);
		for (const { intro, empty } of FRESH_EMPTY_LISTS) {
			const list = await d.list(intro);
			expect(list?.entries, `entries of "${intro}"`).toEqual([]);
			expect(list?.empty, `empty state of "${intro}"`).toBe(empty);
		}
	});

	it("[007 7.2] while the bridge runs, Port is locked (read-only) and shows 23027", async (ctx) => {
		await skipIfDefaultPortBusy(ctx);
		const s = session();
		await s.driver.openSettings();
		await startBridge(s);
		const port = await s.driver.untilRow("Port", (r) => r.control.disabled, "the Port control to lock");
		expect(port.control.value).toBe(String(DEFAULT_PORT));
	});
});

describe.skipIf(!liveConfig.available)(`007 fresh install: first bridge start${skipNote}`, () => {
	const session = freshLaunch("settings-fresh-bridge");

	it("[007 7.1] turning Enable on starts the bridge on 127.0.0.1:23027 and shows the new auth token without reopening the tab", async (ctx) => {
		await skipIfDefaultPortBusy(ctx);
		const s = session();
		const d = s.driver;
		await d.openSettings();
		const before = (await d.row("Auth token"))?.token ?? null;
		await startBridge(s);
		// Same open tab, no reopen: the token row must re-render with the minted token.
		const row = await d.untilRow("Auth token", (r) => r.token !== null && TOKEN_FORMAT.test(r.token), "the Auth token row to show a hashi_<UUID> token");
		expect(row.token).not.toBe(before);
	});
});

describe.skipIf(!liveConfig.available)(`007 fresh install: restoring an old data.json${skipNote}`, () => {
	const session = freshLaunch("settings-fresh-restore");

	it(
		"[007 4.5] closing Obsidian, putting the old data.json back and starting again brings the previous values back",
		async () => {
			const s = session();
			await s.driver.openSettings();
			const defaults = shownSettings(DEFAULT_SETTINGS).rows;
			expect(controlMismatches(defaults, await s.driver.controls(defaults.map((r) => r.row))), "a fresh install shows the defaults").toEqual([]);
			await s.driver.closeSettings();

			const old = hashiData("upgrade", { bridge: await freePort() });
			if (old === null) throw new Error("The upgrade seed has no data.json");
			await s.restart((v) => v.write(DATA_JSON, JSON.stringify(old, null, "\t")));

			const d = s.driver; // replaced by the restart
			const expected = shownSettings(old);
			await d.openSettings();
			expect(controlMismatches(expected.rows, await d.controls(expected.rows.map((r) => r.row))), "rows not showing the restored value").toEqual([]);
			for (const list of expected.lists) {
				expect((await d.list(list.intro))?.entries, `entries of "${list.intro}"`).toEqual(list.entries);
			}
			expect((await d.row("Auth token"))?.token).toBe(old.ideBridgeAuthToken);
		},
		RESTART_TEST_TIMEOUT_MS,
	);
});
