/**
 * Live checks of the IDE bridge rows (spec 008 T3.4; spec 007 checklist rows
 * 7.3–7.9). Host only — skips where Obsidian is not installed (container, CI).
 *
 * Why this file exists: these rows need a running bridge and conditions the
 * owner's machine must not provide — a connected client (7.4, 7.8, 7.9) and an
 * occupied port (7.5). The stand-ins (standins.ts `bridgeClient`, `holdPort`)
 * are started inside the check and stopped once it finished (ADR-8). The
 * harness bridge listens on a `freePort()` — never 23026 (Kado) or 23027 (the
 * owner's own Hashi bridge), so the owner's bridge is undisturbed (PRD F7 AC1).
 *
 * Independence (PRD Rule 2):
 *   - bridge rows (7.3, 7.4, 7.6–7.9), one launch: each check that starts the
 *     bridge turns it off again after it (bridgeActions `startBridge`), and
 *     every client stand-in is closed after it. 7.8 leaves a new token behind;
 *     every check reads the token when it needs it, so none depends on its value.
 *   - port taken (7.5), its own launch: after a failed start Hashi's Status row
 *     keeps "Error: …" even once Enable is off again (IdeBridge.stop() is a
 *     no-op without a server), so no check may run after it in that Obsidian.
 *
 * Titles start `[007 x.y]` (ADR-6); the expected values are the checklist's
 * "Expected" column.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectStandIn, holdPortFor, startBridge } from "./bridgeActions";
import { undoAfter } from "./checkHooks";
import { BRIDGE_COPY, bridgeStatus, DIALOG_COPY, listenErrorEntries, TOKEN_FORMAT } from "./checks";
import { openSwitchCloseCycles, otherSettingsTab } from "./cycles";
import type { Driver } from "./driver";
import { buildVault } from "./fixtures";
import { installCheckHooks, launch, liveConfig, type LiveSession } from "./harness";
import { rowPartPointSnippet, type ActionPoint } from "./pageActions";
import { freePort } from "./standins";
import { sleep } from "./wait";

/** 007 7.6: "Copied!" shows for about 1.5 s (src/settings/rows.ts COPIED_RESET_MS) — measured from the click. */
const COPIED_MIN_MS = 1_400;
const COPIED_MAX_MS = 3_000;

/** 007 7.9: open/switch/close cycles with the bridge running and a client attached. */
const CYCLES = 10;

/** 007 7.5: past Hashi's single EADDRINUSE re-listen (src/ide-bridge/wsServer.ts, 500 ms). */
const RETRY_SETTLE_MS = 1_500;

const skipNote = liveConfig.available ? "" : ` — skipped: ${liveConfig.skipReason ?? "Obsidian unavailable"}`;

/** The token Hashi holds right now (in memory — what the bridge authorizes). */
async function currentToken(d: Driver): Promise<string> {
	const token = (await d.savedSetting("ideBridgeAuthToken")).memory;
	if (typeof token !== "string" || !TOKEN_FORMAT.test(token)) throw new Error(`Hashi holds no hashi_<UUID> token: ${JSON.stringify(token)}`);
	return token;
}

/** A setting row's region, for its review shot. */
async function rowRegion(d: Driver, name: string): Promise<ActionPoint> {
	const p = await d.eval<ActionPoint | null>(rowPartPointSnippet(name, { kind: "row" }));
	if (p === null) throw new Error(`Cannot find the "${name}" row for its review shot`);
	return p;
}

const labels = (row: { buttons: { label: string }[] }): string[] => row.buttons.map((b) => b.label);

describe.skipIf(!liveConfig.available)(`007 IDE bridge${skipNote}`, () => {
	let s: LiveSession;
	let port: number;

	beforeAll(async () => {
		port = await freePort();
		s = await launch({ label: "settings-bridge", files: buildVault("standard", { bridge: port }) });
	});

	afterAll(async () => {
		await s?.close();
	});

	installCheckHooks(() => s);

	it('[007 7.3] turning Enable off shows Status "Stopped" and makes Port editable again', async () => {
		const d = s.driver;
		await d.openSettings();
		await startBridge(s, port);
		await d.untilRow("Port", (r) => r.control.disabled, "the Port control to lock while the bridge runs");
		await d.setToggle("Enable", false, "ideBridgeEnabled");
		await d.untilSettingDesc("Status", BRIDGE_COPY.stopped);
		await d.untilRow("Port", (r) => !r.control.disabled, "the Port control to be editable again");
	});

	it("[007 7.4] with the tab open, Status counts a connected client live and returns to 0 after it disconnects", async () => {
		const d = s.driver;
		await d.openSettings();
		await startBridge(s, port);
		const client = await connectStandIn(port, await currentToken(d));
		await d.untilSettingDesc("Status", bridgeStatus(port, 1));
		await d.reviewShot("7.4", "status", { region: await rowRegion(d, "Status") });
		await client.close();
		await d.untilSettingDesc("Status", bridgeStatus(port, 0));
		expect((await d.settingsState()).open, "the tab stayed open (no reopen)").toBe(true);
	});

	it('[007 7.6] Copy on the Auth token row reads "Copied!" for about 1.5 s, then "Copy"; the clipboard holds the token', async (ctx) => {
		const d = s.driver;
		await d.openSettings();
		const row = await d.untilRow("Auth token", (r) => r.token !== null && labels(r).includes(BRIDGE_COPY.copy), "the Auth token row with its Copy button");
		await d.reviewShot("7.6", "auth-token", { region: await rowRegion(d, "Auth token") });
		const copied = await d.withClipboard(async () => {
			const clicked = Date.now();
			await d.clickButton("Auth token", BRIDGE_COPY.copy);
			await d.untilRow("Auth token", (r) => labels(r).includes(BRIDGE_COPY.copied), `the button to read "${BRIDGE_COPY.copied}"`);
			const clipboard = await d.readClipboard();
			await d.untilRow("Auth token", (r) => labels(r).includes(BRIDGE_COPY.copy), `the button to read "${BRIDGE_COPY.copy}" again`, 5_000);
			return { clipboard, ms: Date.now() - clicked };
		});
		if (!copied.available) {
			ctx.skip(copied.reason);
			return;
		}
		expect(copied.value.clipboard.text, `clipboard (read via ${copied.value.clipboard.via ?? "nothing"})`).toBe(row.token);
		expect(copied.value.ms, '"Copied!" back to "Copy" after (ms)').toBeGreaterThanOrEqual(COPIED_MIN_MS);
		expect(copied.value.ms, '"Copied!" back to "Copy" after (ms)').toBeLessThanOrEqual(COPIED_MAX_MS);
	});

	it('[007 7.7] Regenerate, then Cancel in "Regenerate token?" leaves the token unchanged', async () => {
		const d = s.driver;
		await d.openSettings();
		const before = await currentToken(d);
		await d.untilRow("Auth token", (r) => r.token === before, "the Auth token row to show the current token");
		await d.clickButton("Auth token", BRIDGE_COPY.regenerate);
		await d.untilModal(BRIDGE_COPY.regenerateTitle);
		await d.clickModalButton(DIALOG_COPY.cancel, BRIDGE_COPY.regenerateTitle);
		await d.until(() => d.modals(), (ms) => !ms.some((m) => m.title === BRIDGE_COPY.regenerateTitle), "the confirm dialog to close");
		await sleep(500); // a (wrong) regeneration would save and re-render within this
		expect((await d.row("Auth token"))?.token, "shown token").toBe(before);
		expect(await d.savedSetting("ideBridgeAuthToken"), "saved token").toEqual({ disk: before, memory: before });
	});

	it('[007 7.8] Regenerate, then Confirm: notice "IDE bridge token regenerated", the new token shows at once, connected clients are dropped', async () => {
		const d = s.driver;
		await d.openSettings();
		await startBridge(s, port);
		const before = await currentToken(d);
		const client = await connectStandIn(port, before);
		await d.untilSettingDesc("Status", bridgeStatus(port, 1));
		await d.clickButton("Auth token", BRIDGE_COPY.regenerate);
		await d.untilModal(BRIDGE_COPY.regenerateTitle);
		await d.clickModalButton(DIALOG_COPY.confirm, BRIDGE_COPY.regenerateTitle);
		await d.until(() => d.notices(), (n) => n.notices.some((x) => x.text === BRIDGE_COPY.regenerated), `the notice "${BRIDGE_COPY.regenerated}"`);
		const row = await d.untilRow("Auth token", (r) => r.token !== null && r.token !== before && TOKEN_FORMAT.test(r.token), "the Auth token row to show a new token");
		expect(row.token, "the shown token is the one Hashi holds").toBe(await currentToken(d));
		await d.until(async () => client.connected, (connected) => !connected, "the connected client to be dropped");
		await d.untilSettingDesc("Status", bridgeStatus(port, 0));
	});

	it(
		"[007 7.9] 10 open, switch tab, back, close cycles with the bridge running and a client attached: no console errors, Status still updates",
		async () => {
			const d = s.driver;
			const other = await otherSettingsTab(d);
			await d.openSettings();
			await startBridge(s, port);
			const first = await connectStandIn(port, await currentToken(d));
			await d.untilSettingDesc("Status", bridgeStatus(port, 1));
			await d.closeSettings();
			await openSwitchCloseCycles(s, {
				cycles: CYCLES,
				other,
				probe: async () => void (await d.untilSettingDesc("Status", bridgeStatus(port, 1))),
			});
			await d.openSettings();
			await first.close();
			await d.untilSettingDesc("Status", bridgeStatus(port, 0));
			await connectStandIn(port, await currentToken(d));
			await d.untilSettingDesc("Status", bridgeStatus(port, 1));
		},
		240_000,
	);
});

describe.skipIf(!liveConfig.available)(`007 IDE bridge: port taken${skipNote}`, () => {
	let s: LiveSession;
	let port: number;

	beforeAll(async () => {
		port = await freePort();
		s = await launch({ label: "settings-bridge-port-taken", files: buildVault("standard", { bridge: port }) });
	});

	afterAll(async () => {
		await s?.close();
	});

	const hooks = installCheckHooks(() => s);

	it('[007 7.5] with the port taken, Enable stays on, Status shows "Error: <reason>", Port stays editable, the console shows the error once', async () => {
		const d = s.driver;
		// onTestFinished runs last-registered first: Enable goes off, then the port is released.
		await holdPortFor(port);
		undoAfter(s, "turning Enable off", async () => {
			await d.openSettings();
			await d.setToggle("Enable", false, "ideBridgeEnabled");
			await d.untilSaved("ideBridgeEnabled", false);
			await d.closeSettings();
		});
		hooks.expectConsole((e) => listenErrorEntries([e], port).length > 0);
		await d.openSettings();
		const mark = s.console.mark();
		await d.setToggle("Enable", true, "ideBridgeEnabled");
		await d.untilSettingDesc("Status", /^Error: \S/);
		await sleep(RETRY_SETTLE_MS);
		expect((await d.row("Status"))?.desc, "Status after the re-listen").toMatch(/^Error: \S/);
		expect((await d.row("Enable"))?.control.value, "Enable stays on").toBe(true);
		expect((await d.row("Port"))?.control.disabled, "Port stays editable").toBe(false);
		await s.syncWindows();
		await s.console.collect();
		const shown = listenErrorEntries(s.console.since(mark), port);
		expect(shown.map((e) => `${e.window} ${e.kind}: ${e.text}`), "the port error in the console").toHaveLength(1);
	});
});
