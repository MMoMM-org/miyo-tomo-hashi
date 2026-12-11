/**
 * Driver-level helpers of the connection and IDE bridge checks (spec 008 T3.4;
 * 007 6.2, 7.1–7.9; ADR-8, PRD F3 AC2, F7 AC1/AC3).
 *
 * Why this file exists: several checks start Hashi's bridge, connect a client
 * stand-in or occupy the bridge port, and each must leave nothing behind for
 * the next check (PRD Rule 2). These helpers register the undo/stop with the
 * check's `onTestFinished` BEFORE making the change, so a failing check is
 * cleaned up too. Kept out of driver.ts (already over the size guideline).
 */
import { clientOf } from "./capture";
import { undoAfter, VITEST_ON_TEST_FINISHED, type OnTestFinished, type UndoSession } from "./checkHooks";
import { BRIDGE_COPY, bridgeStatus } from "./checks";
import type { Driver } from "./driver";
import { ESCAPE, pressKey } from "./input";
import { bridgeClient, holdPort, type BridgeClient } from "./standins";

/** What `startBridge` needs of a live session (a `LiveSession` fits). */
export interface BridgeSession extends UndoSession {
	readonly driver: Pick<Driver, "openSettings" | "closeSettings" | "setToggle" | "untilSettingDesc">;
}

/**
 * Turns the bridge on in the open Hashi tab and waits until it listens on
 * `port` with no clients; turns it off again (and waits for "Stopped") once the
 * check finished — registered first, so a failed start is undone as well.
 * `onFinished` is injectable for unit tests only.
 */
export async function startBridge(s: BridgeSession, port: number, onFinished?: OnTestFinished): Promise<void> {
	undoAfter(
		s,
		"turning the bridge off",
		async () => {
			const d = s.driver;
			await d.openSettings();
			await d.setToggle("Enable", false, "ideBridgeEnabled");
			await d.untilSettingDesc("Status", BRIDGE_COPY.stopped);
			await d.closeSettings();
		},
		onFinished,
	);
	await s.driver.setToggle("Enable", true, "ideBridgeEnabled");
	await s.driver.untilSettingDesc("Status", bridgeStatus(port, 0));
}

/**
 * Connects a bridge client stand-in to 127.0.0.1:`port` with `token` (007 7.4,
 * 7.8, 7.9) and closes it once the check finished. Throws when the bridge did
 * not accept it. `connect` is injectable for unit tests only.
 */
export async function connectStandIn(
	port: number,
	token: string,
	onFinished: OnTestFinished = VITEST_ON_TEST_FINISHED,
	connect: (port: number, token: string) => Promise<BridgeClient> = bridgeClient,
): Promise<BridgeClient> {
	const client = await connect(port, token);
	onFinished(() => client.close());
	if (!client.connected) throw new Error(`The bridge client stand-in could not connect to 127.0.0.1:${port} (refused, or the token was rejected)`);
	return client;
}

/**
 * Occupies `port` on loopback for the current check (007 7.5) and releases it
 * once the check finished. `hold` is injectable for unit tests only.
 */
export async function holdPortFor(
	port: number,
	onFinished: OnTestFinished = VITEST_ON_TEST_FINISHED,
	hold: (port: number) => Promise<{ release(): Promise<void> }> = holdPort,
): Promise<void> {
	const held = await hold(port);
	onFinished(() => held.release());
}

/** What `dismissModal` needs of the driver. */
export type ModalDriver = Pick<Driver, "main" | "lookup" | "modals" | "untilModal" | "until">;

/**
 * Closes the dialog titled `title` the way a user does — Escape, in the window
 * that shows it (007 6.2: the instance picker is closed, never picked from) —
 * and waits until it is gone.
 */
export async function dismissModal(d: ModalDriver, title: string): Promise<void> {
	const shown = await d.untilModal(title);
	await pressKey(await clientOf(d.main, d.lookup, shown.mainDocument), ESCAPE);
	await d.until(
		() => d.modals(),
		(ms) => !ms.some((m) => m.title === title),
		`the "${title}" dialog to close after Escape`,
	);
}
