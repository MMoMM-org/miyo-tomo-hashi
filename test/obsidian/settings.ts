/**
 * Ways into Hashi's own settings page and dialogs for the live tests (#263).
 *
 * Why this file exists: setup.ts is the part every plugin shares; what is here knows
 * Hashi's page, which is declarative (spec 007). The readers are the page code of
 * test/obsidian-live/page.ts and pageActions.ts, which unit tests cover and which
 * import nothing: one way to read a row, a list or a dialog for both suites. When the
 * old harness goes, those files move here.
 */

import type { ObsidianClient, PluginHandle } from "obsidian-e2e";
import { listSnippet, modalsSnippet, settingRowSnippet, type ListState, type ModalState, type SettingRow } from "../obsidian-live/page";
import { listEntryPointSnippet, type ActionPoint } from "../obsidian-live/pageActions";
import { inObsidian } from "./setup";

export type { ListState, ModalState, SettingRow };

const code = JSON.stringify;

/** The row called `name` on Hashi's settings page, or null. The settings must be open. */
export function settingRow(obsidian: ObsidianClient, name: string): Promise<SettingRow | null> {
	return inObsidian<SettingRow | null>(obsidian, `return ${settingRowSnippet(name)};`);
}

/** The list that follows the intro row `intro` ("Location folders", "Tag filters"), or null. */
export function settingList(obsidian: ObsidianClient, intro: string): Promise<ListState | null> {
	return inObsidian<ListState | null>(obsidian, `return ${listSnippet(intro)};`);
}

/** Waits until `read` gives a value for which `holds` is true, and returns it. */
export async function until<T>(obsidian: ObsidianClient, read: () => Promise<T>, holds: (value: T) => boolean, message: string): Promise<T> {
	let last: T | undefined;
	await obsidian.waitFor(async () => {
		last = await read();
		return holds(last);
	}, { message });
	return last as T;
}

/** Waits until the row called `name` exists and `isShown` holds for it, and returns it. */
export function untilRow(obsidian: ObsidianClient, name: string, isShown: (row: SettingRow) => boolean, message: string): Promise<SettingRow> {
	return until(obsidian, () => settingRow(obsidian, name), (row) => row !== null && isShown(row), message) as Promise<SettingRow>;
}

/** Clicks the button labelled `label` in the row called `name`. */
export async function clickRowButton(obsidian: ObsidianClient, name: string, label: string): Promise<void> {
	await inObsidian(obsidian, `
		const rows = [...app.setting.activeTab.containerEl.querySelectorAll(".setting-item")];
		const row = rows.find((each) => each.querySelector(".setting-item-name")?.textContent.trim() === ${code(name)});
		const button = [...(row?.querySelectorAll("button") ?? [])].find((each) => each.textContent.trim() === ${code(label)});
		if (!button) throw new Error("There is no button " + ${code(label)} + " in a row " + ${code(name)});
		button.click();
	`);
}

/** Clicks the button `label` (its text or aria-label) of the entry `entry` in the list after `intro`. */
export async function clickListEntryButton(obsidian: ObsidianClient, intro: string, entry: string, label: string): Promise<void> {
	await inObsidian(obsidian, `
		const point = ${listEntryPointSnippet(intro, entry, { kind: "button", label })};
		if (!point) throw new Error("There is no button " + ${code(label)} + " of the entry " + ${code(entry)} + " in " + ${code(intro)});
		// Where a user would click, so what lies on the button gets the click, as it would.
		const target = document.elementFromPoint(point.x, point.y);
		if (!target) throw new Error("Nothing at the button " + ${code(label)});
		target.click();
	`);
}

/** The open dialogs and prompts, apart from the settings. */
export function dialogs(obsidian: ObsidianClient): Promise<ModalState[]> {
	return inObsidian<ModalState[]>(obsidian, `return ${modalsSnippet()};`);
}

/** Waits until a dialog titled `title` is open, and returns it. */
export async function untilDialog(obsidian: ObsidianClient, title: string): Promise<ModalState> {
	const open = await until(obsidian, () => dialogs(obsidian), (all) => all.some((each) => each.title === title), `the dialog "${title}"`);
	return open.find((each) => each.title === title) as ModalState;
}

/** Presses Escape, as a user closes the top dialog, and waits until the dialog titled `title` is gone. */
export async function escapeDialog(obsidian: ObsidianClient, title: string): Promise<void> {
	await inObsidian(obsidian, `
		const target = document.activeElement ?? document.body;
		for (const type of ["keydown", "keyup"]) {
			target.dispatchEvent(new KeyboardEvent(type, { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
		}
	`);
	await until(obsidian, () => dialogs(obsidian), (all) => !all.some((each) => each.title === title), `the dialog "${title}" to close after Escape`);
}

export type { ActionPoint };

/**
 * Runs `run` with Hashi started on a seed of test/obsidian-live/fixtures.ts: its notes
 * go to the vault paths it names (a note that is there already stays), data.json is
 * replaced and the plugin loads again. Afterwards data.json is put back and the plugin
 * loads again, also when `run` failed: the harness restores the file only, so the
 * plugin would keep the seed's settings in memory for the tests after this one.
 */
export async function withSeed<T>(
	obsidian: ObsidianClient,
	plugin: PluginHandle,
	files: Readonly<Record<string, string | Uint8Array>>,
	data: object,
	run: () => Promise<T>,
): Promise<T> {
	const notes = Object.entries(files).filter(([path, content]) => typeof content === "string" && !path.startsWith(".obsidian/"));
	await inObsidian(obsidian, `
		for (const [path, content] of ${code(notes)}) {
			const folder = path.split("/").slice(0, -1).join("/");
			if (folder && !app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
			if (!app.vault.getAbstractFileByPath(path)) await app.vault.create(path, content);
		}
	`);
	return plugin.withPatchedData(() => structuredClone(data), run);
}
