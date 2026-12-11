/**
 * lists — the two editable collections of the declarative settings tab
 * (location folders, tag filters) as `SettingDefinitionList`s.
 *
 * Spec refs: docs/XDD/specs/007-declarative-settings/plan/phase-2.md T2.3;
 *   PRD F7 AC1–AC6, F6 AC3, F10 AC1–AC2; SDD "Runtime View / Complex Logic".
 */

import "obsidian";
import { App, type SettingDefinitionList } from "obsidian";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { buildSettingsLists } from "../../../src/settings/lists";
import type { SettingsPersistence } from "../../../src/settings/settingValues";
import type { TextPromptOptions } from "../../../src/settings/TextPromptModal";
import { DEFAULT_SETTINGS, type PluginSettings } from "../../../src/types/index";

// --- collaborator doubles ----------------------------------------------------

const pickerState = vi.hoisted(() => ({
	opened: [] as { onChoose: (path: string) => void; limit: readonly string[] | undefined }[],
}));
const promptState = vi.hoisted(() => ({
	opened: [] as { options: unknown }[],
}));

vi.mock("../../../src/ui/suggestions-view/pickers/LocationPicker", () => ({
	LocationPicker: class {
		constructor(_app: unknown, onChoose: (path: string) => void, limit?: readonly string[]) {
			pickerState.opened.push({ onChoose, limit });
		}
		open(): void {}
	},
}));

vi.mock("../../../src/settings/TextPromptModal", () => ({
	TextPromptModal: class {
		constructor(_app: unknown, options: unknown) {
			promptState.opened.push({ options });
		}
		open(): void {}
	},
}));

// --- factories --------------------------------------------------------------

interface Harness {
	settings: PluginSettings;
	saveSettings: Mock<() => Promise<void>>;
	refresh: Mock<() => void>;
	locationFolders: () => SettingDefinitionList;
	tagFilters: () => SettingDefinitionList;
}

function makeHarness(overrides: Partial<PluginSettings> = {}): Harness {
	const settings: PluginSettings = { ...structuredClone(DEFAULT_SETTINGS), ...overrides };
	const saveSettings = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
	const refresh = vi.fn<() => void>();
	const persistence: SettingsPersistence = { settings, saveSettings };
	const lists = buildSettingsLists({ app: new App(), persistence, refresh });
	return { settings, saveSettings, refresh, ...lists };
}

function entryNames(list: SettingDefinitionList): string[] {
	return (list.items ?? []).map((item) => item.name);
}

function lastPicker(): { onChoose: (path: string) => void; limit: readonly string[] | undefined } {
	const picker = pickerState.opened.at(-1);
	if (picker === undefined) throw new Error("LocationPicker was not opened");
	return picker;
}

function lastPrompt(): TextPromptOptions {
	const prompt = promptState.opened.at(-1);
	if (prompt === undefined) throw new Error("TextPromptModal was not opened");
	return prompt.options as TextPromptOptions;
}

function clickAdd(list: SettingDefinitionList): void {
	if (list.addItem === undefined) throw new Error("list has no addItem");
	list.addItem.action(document.createElement("div"));
}

function deleteAt(list: SettingDefinitionList, index: number): void {
	if (list.onDelete === undefined) throw new Error("list has no onDelete");
	list.onDelete(index);
}

function reorder(list: SettingDefinitionList, from: number, to: number): void {
	if (list.onReorder === undefined) throw new Error("list has no onReorder");
	list.onReorder(from, to);
}

/** Handlers return void and save in the background; let that work finish. */
async function settle(h: Harness): Promise<void> {
	await vi.waitFor(() => {
		expect(h.refresh).toHaveBeenCalled();
	});
}

/**
 * Deterministic flush for negative assertions: a macrotask runs only after
 * every queued microtask (the whole async save chain) has drained.
 */
async function flush(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

let unhandled: unknown[] = [];
const onUnhandled = (reason: unknown): void => {
	unhandled.push(reason);
};

beforeEach(() => {
	pickerState.opened.length = 0;
	promptState.opened.length = 0;
	unhandled = [];
	process.on("unhandledRejection", onUnhandled);
});

afterEach(() => {
	process.off("unhandledRejection", onUnhandled);
	vi.restoreAllMocks();
});

// --- tests ------------------------------------------------------------------

describe("buildSettingsLists — entries", () => {
	it("locationFolders lists one unsearchable entry per stored folder in order", () => {
		const h = makeHarness({ suggestionsLocationFolders: ["Projects", "Areas/Health", "Gone/Folder"] });
		const list = h.locationFolders();

		expect(list.type).toBe("list");
		expect(entryNames(list)).toEqual(["Projects", "Areas/Health", "Gone/Folder"]);
		for (const item of list.items ?? []) {
			expect(item).toMatchObject({ searchable: false });
			expect("control" in item && item.control !== undefined).toBe(false);
			expect("action" in item && item.action !== undefined).toBe(false);
		}
	});

	it("tagFilters lists one unsearchable entry per stored prefix in order", () => {
		const h = makeHarness({ suggestionsTagFilters: ["topic/", "project/"] });
		const list = h.tagFilters();

		expect(list.type).toBe("list");
		expect(entryNames(list)).toEqual(["topic/", "project/"]);
		for (const item of list.items ?? []) {
			expect(item).toMatchObject({ searchable: false });
		}
	});

	it("lists have no heading and the documented empty-state texts", () => {
		const h = makeHarness({ suggestionsLocationFolders: [], suggestionsTagFilters: [] });

		const folders = h.locationFolders();
		const tags = h.tagFilters();

		expect(folders.heading).toBeUndefined();
		expect(tags.heading).toBeUndefined();
		expect(folders.items ?? []).toEqual([]);
		expect(tags.items ?? []).toEqual([]);
		expect(folders.emptyState).toBe("All folders are offered.");
		expect(tags.emptyState).toBe("All tags are offered.");
		expect(folders.addItem?.name).toBe("Add folder");
		expect(tags.addItem?.name).toBe("Add tag filter");
	});
});

describe("buildSettingsLists — add", () => {
	it("location add appends a new folder, saves and refreshes", async () => {
		const h = makeHarness({ suggestionsLocationFolders: ["Projects"] });

		clickAdd(h.locationFolders());
		const picker = lastPicker();
		expect(picker.limit ?? []).toEqual([]);
		picker.onChoose("Areas");
		await settle(h);

		expect(h.settings.suggestionsLocationFolders).toEqual(["Projects", "Areas"]);
		expect(h.saveSettings).toHaveBeenCalledTimes(1);
		expect(h.refresh).toHaveBeenCalledTimes(1);
	});

	it("location add ignores the root and duplicates", async () => {
		const h = makeHarness({ suggestionsLocationFolders: ["Projects"] });

		clickAdd(h.locationFolders());
		lastPicker().onChoose("");
		clickAdd(h.locationFolders());
		lastPicker().onChoose("Projects");
		await flush();

		expect(h.settings.suggestionsLocationFolders).toEqual(["Projects"]);
		expect(h.saveSettings).not.toHaveBeenCalled();
		expect(h.refresh).not.toHaveBeenCalled();
	});

	it("tag add appends the trimmed prefix, saves and refreshes", async () => {
		const h = makeHarness({ suggestionsTagFilters: ["topic/"] });

		clickAdd(h.tagFilters());
		const prompt = lastPrompt();
		expect(prompt.title).toBe("Add tag filter");
		expect(prompt.submitLabel).toBe("Add");
		prompt.onSubmit("  project/  ");
		await settle(h);

		expect(h.settings.suggestionsTagFilters).toEqual(["topic/", "project/"]);
		expect(h.saveSettings).toHaveBeenCalledTimes(1);
		expect(h.refresh).toHaveBeenCalledTimes(1);
	});

	it("tag add rejects duplicates via isDuplicate", () => {
		const h = makeHarness({ suggestionsTagFilters: ["topic/"] });

		clickAdd(h.tagFilters());
		const prompt = lastPrompt();

		expect(prompt.isDuplicate("topic/")).toBe(true);
		expect(prompt.isDuplicate(" topic/ ")).toBe(true);
		expect(prompt.isDuplicate("project/")).toBe(false);
	});
});

describe("buildSettingsLists — delete", () => {
	it("delete removes exactly the entry at the index and saves", async () => {
		const h = makeHarness({ suggestionsTagFilters: ["a/", "b/", "c/"] });

		deleteAt(h.tagFilters(), 1);
		await settle(h);

		expect(h.settings.suggestionsTagFilters).toEqual(["a/", "c/"]);
		expect(h.saveSettings).toHaveBeenCalledTimes(1);
	});

	it("delete ignores an out-of-range index", async () => {
		const h = makeHarness({ suggestionsLocationFolders: ["A", "B"] });

		deleteAt(h.locationFolders(), 2);
		deleteAt(h.locationFolders(), -1);
		await flush();

		expect(h.settings.suggestionsLocationFolders).toEqual(["A", "B"]);
		expect(h.saveSettings).not.toHaveBeenCalled();
		expect(h.refresh).not.toHaveBeenCalled();
	});

	it("two sequential deletes remove the clicked entries", async () => {
		const h = makeHarness({ suggestionsLocationFolders: ["A", "B", "C"] });

		// User deletes B (index 1); refresh rebuilds the list, so C now sits at 1.
		deleteAt(h.locationFolders(), 1);
		await settle(h);
		const rebuilt = h.locationFolders();
		expect(entryNames(rebuilt)).toEqual(["A", "C"]);

		h.refresh.mockClear();
		deleteAt(rebuilt, 1);
		await settle(h);

		expect(h.settings.suggestionsLocationFolders).toEqual(["A"]);
	});

	it("a quick double delete on one entry before the redraw spares its neighbour", async () => {
		const h = makeHarness({ suggestionsLocationFolders: ["A", "B", "C"] });
		const rendered = h.locationFolders();

		// Both clicks land before the save resolves and the tab redraws.
		deleteAt(rendered, 1);
		deleteAt(rendered, 1);
		await settle(h);
		await flush();

		expect(h.settings.suggestionsLocationFolders).toEqual(["A", "C"]);
	});

	it("two deletes before the redraw remove the two clicked entries", async () => {
		const h = makeHarness({ suggestionsTagFilters: ["a/", "b/", "c/"] });
		const rendered = h.tagFilters();

		deleteAt(rendered, 1);
		deleteAt(rendered, 2);
		await settle(h);
		await flush();

		expect(h.settings.suggestionsTagFilters).toEqual(["a/"]);
	});

	it("tag delete ignores a stale index past the end", async () => {
		const h = makeHarness({ suggestionsTagFilters: ["a/", "b/"] });
		const stale = h.tagFilters();

		deleteAt(stale, 1);
		await settle(h);
		h.refresh.mockClear();
		h.saveSettings.mockClear();
		// Same stale list object, index 1 no longer exists.
		deleteAt(stale, 1);
		await flush();

		expect(h.settings.suggestionsTagFilters).toEqual(["a/"]);
		expect(h.saveSettings).not.toHaveBeenCalled();
		expect(h.refresh).not.toHaveBeenCalled();
	});
});

describe("buildSettingsLists — reorder", () => {
	it("reorder moves the entry and saves", async () => {
		const h = makeHarness({ suggestionsTagFilters: ["a/", "b/", "c/"] });

		reorder(h.tagFilters(), 0, 2);
		await settle(h);

		expect(h.settings.suggestionsTagFilters).toEqual(["b/", "c/", "a/"]);
		expect(h.saveSettings).toHaveBeenCalledTimes(1);
	});

	it("reorder of a one-entry list changes nothing", async () => {
		const h = makeHarness({ suggestionsLocationFolders: ["Only"] });

		reorder(h.locationFolders(), 0, 0);
		await flush();

		expect(h.settings.suggestionsLocationFolders).toEqual(["Only"]);
		expect(h.saveSettings).not.toHaveBeenCalled();
	});

	it("reorder with from === to on a multi-entry list changes nothing", async () => {
		const h = makeHarness({ suggestionsTagFilters: ["a/", "b/", "c/"] });

		reorder(h.tagFilters(), 1, 1);
		await flush();

		expect(h.settings.suggestionsTagFilters).toEqual(["a/", "b/", "c/"]);
		expect(h.saveSettings).not.toHaveBeenCalled();
		expect(h.refresh).not.toHaveBeenCalled();
	});

	it("reorder ignores an out-of-range from or to", async () => {
		const h = makeHarness({ suggestionsTagFilters: ["a/", "b/"] });

		reorder(h.tagFilters(), 2, 0);
		reorder(h.tagFilters(), -1, 0);
		reorder(h.tagFilters(), 0, 2);
		reorder(h.tagFilters(), 0, -1);
		await flush();

		expect(h.settings.suggestionsTagFilters).toEqual(["a/", "b/"]);
		expect(h.saveSettings).not.toHaveBeenCalled();
		expect(h.refresh).not.toHaveBeenCalled();
	});
});

describe("buildSettingsLists — save failure", () => {
	function failingSave(h: Harness): Mock<(...args: unknown[]) => void> {
		h.saveSettings.mockRejectedValue(new Error("disk full"));
		return vi.spyOn(console, "error").mockImplementation(() => undefined);
	}

	it("delete still refreshes and logs when the save rejects", async () => {
		const h = makeHarness({ suggestionsLocationFolders: ["A", "B", "C"] });
		const consoleError = failingSave(h);

		deleteAt(h.locationFolders(), 1);
		await settle(h);
		await flush();

		expect(h.refresh).toHaveBeenCalledTimes(1);
		expect(entryNames(h.locationFolders())).toEqual(h.settings.suggestionsLocationFolders);
		expect(h.settings.suggestionsLocationFolders).toEqual(["A", "C"]);
		expect(consoleError).toHaveBeenCalledTimes(1);
		expect(unhandled).toEqual([]);
	});

	it("add still refreshes and logs when the save rejects", async () => {
		const h = makeHarness({ suggestionsTagFilters: ["topic/"] });
		const consoleError = failingSave(h);

		clickAdd(h.tagFilters());
		lastPrompt().onSubmit("project/");
		await settle(h);
		await flush();

		expect(h.refresh).toHaveBeenCalledTimes(1);
		expect(entryNames(h.tagFilters())).toEqual(h.settings.suggestionsTagFilters);
		expect(h.settings.suggestionsTagFilters).toEqual(["topic/", "project/"]);
		expect(consoleError).toHaveBeenCalledTimes(1);
		expect(unhandled).toEqual([]);
	});

	it("reorder still refreshes when the save rejects", async () => {
		const h = makeHarness({ suggestionsTagFilters: ["a/", "b/"] });
		failingSave(h);

		reorder(h.tagFilters(), 0, 1);
		await settle(h);
		await flush();

		expect(entryNames(h.tagFilters())).toEqual(["b/", "a/"]);
		expect(unhandled).toEqual([]);
	});
});
