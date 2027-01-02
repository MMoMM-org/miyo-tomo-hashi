/**
 * The driver of the old harness, rebuilt on obsidian-e2e for the shared live tests (#263).
 *
 * Why this file exists: the checks moved from test/obsidian-live/ use helpers that take
 * a small part of that harness's Driver (`eval`, `until`, `search`, …). This class is
 * that part, on the ObsidianClient of a shared test, so the helpers and the page code
 * of page.ts / pageActions.ts work unchanged in both suites. What it cannot do the old
 * way it does as a user would see it: a click lands on the element at the point the
 * old harness sent its mouse to (document.elementFromPoint), and the settings always
 * open as a dialog in the main window (settingsPopoutWindow off, as setup.ts does).
 * It grows with the files that move; when the old harness goes, it is the only driver.
 */

import type { ObsidianClient } from "obsidian-e2e";
import { searchSettler, type SearchSettle } from "../obsidian-live/checks";
import {
	closeSettingsSnippet,
	listSnippet,
	modalsSnippet,
	openSettingsSnippet,
	searchHitsSnippet,
	setSearchQuerySnippet,
	settingRowSnippet,
	settingsStateSnippet,
	type ControlState,
	type ListState,
	type ModalState,
	type SearchHits,
	type SettingRow,
	type SettingsState,
} from "../obsidian-live/page";
import { rowPartPointSnippet, searchHitPointSnippet, type ActionPoint } from "../obsidian-live/pageActions";
import { sidebarEntryPoint } from "../obsidian-live/sidebar";
import { inObsidian } from "./setup";

/** How long a wait for the page may take, as in the old harness. */
export const UI_TIMEOUT_MS = 10_000;

const code = JSON.stringify;

export class SharedDriver {
	constructor(readonly obsidian: ObsidianClient) {}

	/** The value of a page-code expression (page.ts snippets), awaited if it is a promise. */
	eval<T>(expression: string): Promise<T> {
		return inObsidian<T>(this.obsidian, `return await (${expression});`);
	}

	/** Reads `probe` until `accept` holds and returns that value; a timeout names `what` and the last value. */
	async until<T>(probe: () => Promise<T>, accept: (value: T) => boolean, what: string, timeoutMs = UI_TIMEOUT_MS): Promise<T> {
		// A holder, not a variable: the callback below sets it, which narrowing cannot see.
		const last: { read?: { value: T } | { error: unknown } } = {};
		try {
			await this.obsidian.waitFor(async () => {
				try {
					const value = await probe();
					last.read = { value };
					return accept(value);
				} catch (error) {
					last.read = { error };
					return false;
				}
			}, { timeoutMs, message: what });
		} catch {
			const { read } = last;
			const seen = read === undefined ? "nothing" : "value" in read ? JSON.stringify(read.value) : String(read.error);
			throw new Error(`Timed out waiting for ${what}. Last seen: ${seen}`);
		}
		if (last.read === undefined || !("value" in last.read)) throw new Error(`No value read for ${what}`);
		return last.read.value;
	}

	settingsState(): Promise<SettingsState> {
		return this.eval<SettingsState>(settingsStateSnippet());
	}

	/** Opens the settings as a dialog in the main window, on Hashi's tab or wherever they open, and waits for them. */
	async openSettings(tab: "hashi" | "first" = "hashi"): Promise<SettingsState> {
		await this.eval(`(app.vault.setConfig("settingsPopoutWindow", false), true)`);
		if (!(await this.eval<boolean>(openSettingsSnippet(tab)))) throw new Error("app.setting is missing: cannot open the settings");
		return this.until(() => this.settingsState(), (s) => s.open && (tab === "first" || s.hashiTab), tab === "hashi" ? "Hashi's settings tab" : "the settings");
	}

	async closeSettings(): Promise<void> {
		await this.eval(closeSettingsSnippet());
		await this.until(() => this.settingsState(), (s) => !s.open, "the settings to close");
	}

	/** Clicks the element at `point`, where the old harness sent its mouse. */
	async clickAt(point: ActionPoint, what: string): Promise<void> {
		await inObsidian(this.obsidian, `
			const target = document.elementFromPoint(${point.x}, ${point.y});
			if (!target) throw new Error("Nothing on the screen at " + ${code(what)});
			for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
				target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: ${point.x}, clientY: ${point.y}, button: 0 }));
			}
			target.click();
		`);
	}

	/** Clicks the settings sidebar entry `name` and waits until it is the active tab. */
	async switchTab(name: string): Promise<void> {
		await this.clickAt(await sidebarEntryPoint(this, name), `the settings tab "${name}"`);
		await this.until(() => this.settingsState(), (s) => s.activeTab === name, `the "${name}" tab to be active`);
	}

	row(name: string): Promise<SettingRow | null> {
		return this.eval<SettingRow | null>(settingRowSnippet(name));
	}

	/** The controls of these rows, by row name (null where the row or its control is missing). */
	async controls(names: readonly string[]): Promise<Record<string, ControlState | null>> {
		const read: Record<string, ControlState | null> = {};
		for (const name of names) read[name] = (await this.row(name))?.control ?? null;
		return read;
	}

	untilRow(name: string, accept: (row: SettingRow) => boolean, what: string, timeoutMs = UI_TIMEOUT_MS): Promise<SettingRow> {
		return this.until(() => this.row(name), (row): row is SettingRow => row !== null && accept(row), what, timeoutMs) as Promise<SettingRow>;
	}

	/** Waits until row `name`'s description is `expected` (exact text or pattern). */
	untilSettingDesc(name: string, expected: string | RegExp, timeoutMs = UI_TIMEOUT_MS): Promise<SettingRow> {
		const matches = (desc: string) => (typeof expected === "string" ? desc === expected : expected.test(desc));
		return this.untilRow(name, (row) => matches(row.desc), `the description of "${name}" to be ${String(expected)}`, timeoutMs);
	}

	/**
	 * Sets row `name`'s toggle to `on` with a click on it (none when it shows `on`
	 * already) and returns the row once it shows the new value. A second click covers
	 * one lost to a re-render, as in the old harness.
	 */
	async setToggle(name: string, on: boolean): Promise<SettingRow> {
		const start = await this.row(name);
		if (start?.control.kind !== "toggle") throw new Error(`Row "${name}" has no toggle: ${JSON.stringify(start)}`);
		if (start.control.value === on) return start;
		for (let click = 1; ; click++) {
			const point = await this.eval<ActionPoint | null>(rowPartPointSnippet(name, { kind: "toggle" }));
			if (point === null) throw new Error(`Cannot find the toggle of row "${name}" to click`);
			await this.clickAt(point, `the toggle of "${name}"`);
			try {
				return await this.untilRow(name, (row) => row.control.value === on, `the "${name}" toggle to be ${on ? "on" : "off"}`, 5_000);
			} catch (error) {
				if (click >= 2) throw error;
			}
		}
	}

	list(intro: string): Promise<ListState | null> {
		return this.eval<ListState | null>(listSnippet(intro));
	}

	modals(): Promise<ModalState[]> {
		return this.eval<ModalState[]>(modalsSnippet());
	}

	/** Types `query` into the settings search and waits until its hits have settled. */
	async search(query: string, settle: SearchSettle = {}): Promise<SearchHits> {
		const changedFrom = settle.changedFrom ?? (await this.eval<SearchHits>(searchHitsSnippet()));
		if (!(await this.eval<boolean>(setSearchQuerySnippet(query)))) throw new Error("No settings search input found");
		return this.until(
			() => this.eval<SearchHits>(searchHitsSnippet()),
			searchSettler({ ...settle, changedFrom, query }),
			`settings search hits for ${JSON.stringify(query)} to settle`,
		);
	}

	/** Clicks the search hit for Hashi's row `name`. */
	async clickSearchHit(name: string): Promise<void> {
		const hit = await this.eval<{ point: ActionPoint | null; seen: string[] }>(searchHitPointSnippet(name));
		if (hit.point === null) throw new Error(`No settings search hit for ${JSON.stringify(name)}; hits: ${hit.seen.join(" | ") || "(none)"}`);
		await this.clickAt(hit.point, `the search hit "${name}"`);
	}
}
