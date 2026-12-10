/**
 * The open / switch tab / back / close cycle of the live checks (spec 008;
 * 007 1.5 on the plain tab, 7.9 with the bridge running and a client attached).
 *
 * Why this file exists: both rows repeat the same cycle and read the console
 * after each one, so a leaked listener or timer shows as an error in the cycle
 * that raised it — one implementation for both suites.
 */
import { unexpectedEntries } from "./checkHooks";
import type { ConsoleTap } from "./consoleTap";
import type { Driver } from "./driver";
import { formatConsole } from "./evidence";
import { HASHI_TAB_NAME, navItemsSnippet, type NavItemState } from "./page";

/** What the cycle needs of a live session (a `LiveSession` fits). */
export interface CycleSession {
	readonly console: Pick<ConsoleTap, "mark" | "since" | "collect">;
	readonly driver: Pick<Driver, "openSettings" | "switchTab" | "closeSettings">;
	syncWindows(): Promise<unknown>;
}

export interface CycleOptions {
	cycles: number;
	/** The settings tab to switch to and back from (`otherSettingsTab`). */
	other: string;
	/** Runs after opening and after switching back (e.g. "one header"). */
	probe?: (cycle: number, when: string) => Promise<void>;
}

/**
 * Runs `cycles` × open Hashi's tab → switch to `other` → back → close, and
 * throws naming the cycle when its console collected an error (ADR-7 kinds).
 */
export async function openSwitchCloseCycles(s: CycleSession, { cycles, other, probe }: CycleOptions): Promise<void> {
	for (let cycle = 1; cycle <= cycles; cycle++) {
		const mark = s.console.mark();
		const d = s.driver;
		await d.openSettings();
		await probe?.(cycle, "after opening");
		await d.switchTab(other);
		await d.switchTab(HASHI_TAB_NAME);
		await probe?.(cycle, `after switching to "${other}" and back`);
		await d.closeSettings();
		await s.syncWindows();
		await s.console.collect();
		const raised = unexpectedEntries(s.console.since(mark));
		if (raised.length > 0) throw new Error(`Console errors in cycle ${cycle}:\n${formatConsole(raised)}`);
	}
}

/** The first settings tab that is not Hashi's (opens the settings to read the sidebar, closes them again). */
export async function otherSettingsTab(d: Pick<Driver, "openSettings" | "closeSettings" | "eval">): Promise<string> {
	await d.openSettings();
	const items = await d.eval<NavItemState[]>(navItemsSnippet());
	await d.closeSettings();
	const other = items.find((i) => i.name !== HASHI_TAB_NAME)?.name;
	if (other === undefined) throw new Error(`No other settings tab to switch to: ${items.map((i) => i.name).join(", ")}`);
	return other;
}
