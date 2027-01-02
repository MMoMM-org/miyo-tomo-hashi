/**
 * Ways into Hashi's own settings page and dialogs for the live tests (#263).
 *
 * Why this file exists: setup.ts is the part every plugin shares; what is here knows
 * Hashi's page, which is declarative (spec 007): a row is a `.setting-item` in a
 * `.setting-group`, found by its name as the user reads it. Each helper runs in
 * Obsidian's page through inObsidian() and returns plain data.
 */

import type { ObsidianClient } from "obsidian-e2e";
import { inObsidian } from "./setup";

/** What a settings row shows. */
export interface ShownRow {
	name: string;
	desc: string;
	buttons: string[];
}

/** What an open dialog shows, apart from the settings. */
export interface ShownDialog {
	title: string;
	text: string;
}

const code = JSON.stringify;

/** The row called `name` on Hashi's settings page, or null. The settings must be open. */
export function settingRow(obsidian: ObsidianClient, name: string): Promise<ShownRow | null> {
	return inObsidian<ShownRow | null>(obsidian, `
		const rows = [...app.setting.activeTab.containerEl.querySelectorAll(".setting-item")];
		const row = rows.find((each) => each.querySelector(".setting-item-name")?.textContent.trim() === ${code(name)});
		if (!row) return null;
		return {
			name: ${code(name)},
			desc: row.querySelector(".setting-item-description")?.textContent.trim() ?? "",
			buttons: [...row.querySelectorAll("button")].map((each) => each.textContent.trim()),
		};
	`);
}

/** Waits until the row called `name` exists and `isShown` holds for it, and returns it. */
export async function untilRow(
	obsidian: ObsidianClient,
	name: string,
	isShown: (row: ShownRow) => boolean,
	message: string,
): Promise<ShownRow> {
	let last: ShownRow | null = null;
	await obsidian.waitFor(async () => {
		last = await settingRow(obsidian, name);
		return last !== null && isShown(last);
	}, { message });
	// waitFor returned, so the last read was the one that held.
	return last as unknown as ShownRow;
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

/** The open dialogs apart from the settings, the last opened last. */
export function dialogs(obsidian: ObsidianClient): Promise<ShownDialog[]> {
	return inObsidian<ShownDialog[]>(obsidian, `
		return [...document.querySelectorAll(".modal-container .modal:not(.mod-settings)")].map((modal) => ({
			title: (modal.querySelector(".modal-title")?.textContent ?? "").trim(),
			text: modal.innerText,
		}));
	`);
}

/** Waits until a dialog titled `title` is open, and returns it. */
export async function untilDialog(obsidian: ObsidianClient, title: string): Promise<ShownDialog> {
	let found: ShownDialog | undefined;
	await obsidian.waitFor(async () => {
		found = (await dialogs(obsidian)).find((each) => each.title === title);
		return found !== undefined;
	}, { message: `the dialog "${title}"` });
	return found as unknown as ShownDialog;
}

/** Presses Escape, as a user closes the top dialog, and waits until the dialog titled `title` is gone. */
export async function escapeDialog(obsidian: ObsidianClient, title: string): Promise<void> {
	await inObsidian(obsidian, `
		const target = document.activeElement ?? document.body;
		for (const type of ["keydown", "keyup"]) {
			target.dispatchEvent(new KeyboardEvent(type, { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
		}
	`);
	await obsidian.waitFor(async () => !(await dialogs(obsidian)).some((each) => each.title === title), {
		message: `the dialog "${title}" to close after Escape`,
	});
}
