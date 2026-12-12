/**
 * Settings lists — location folders and tag filters as declarative
 * `SettingDefinitionList`s (Obsidian 1.13+), editable entry by entry.
 *
 * Why this file exists: the two `string[]` settings used to be newline
 * textareas. As lists, every add, delete and reorder is one discrete edit
 * that is saved at once and followed by a tab `update()`, which rebuilds the
 * items so indices always match what the user sees. The lists carry no
 * heading — the searchable name+desc row placed before each list in the
 * definitions carries name, description and aliases.
 *
 * Index safety: `onDelete` gets the index of the row as rendered, but the
 * redraw only follows the async save — a second click in between would see
 * the array already shifted. Deletion therefore resolves the index against
 * the values that were rendered and removes that value (entries are unique);
 * an index whose value is already gone is ignored, never a neighbour removed.
 *
 * [ref: SDD/Runtime View/Complex Logic; PRD/F7 AC1–AC6, F6 AC3, F10 AC1–AC2;
 *  plan phase-2 T2.3]
 */

import type { App, SettingDefinition, SettingDefinitionList } from "obsidian";

import { LocationPicker } from "../ui/suggestions-view/pickers/LocationPicker";
import type { SettingsPersistence } from "./settingValues";
import { TextPromptModal } from "./TextPromptModal";

export interface ListDeps {
	app: App;
	persistence: SettingsPersistence;
	/** Re-renders the tab (`tab.update()`), rebuilding the list items. */
	refresh: () => void;
}

export interface SettingsLists {
	/** Built at definition time from the current settings. */
	locationFolders: () => SettingDefinitionList;
	tagFilters: () => SettingDefinitionList;
}

type ListKey = "suggestionsLocationFolders" | "suggestionsTagFilters";

export function buildSettingsLists(deps: ListDeps): SettingsLists {
	const { app, persistence, refresh } = deps;
	const entries = (key: ListKey): string[] => persistence.settings[key];

	// The array is already mutated when this runs, so the tab must re-render
	// even if the save fails — otherwise the stale items point at the wrong
	// indices. Errors are logged here because every caller is fire-and-forget.
	const persist = async (key: ListKey): Promise<void> => {
		try {
			await persistence.saveSettings();
		} catch (error) {
			console.error(`[hashi] saving settings list "${key}" failed`, error);
		} finally {
			refresh();
		}
	};

	const append = async (key: ListKey, value: string): Promise<void> => {
		entries(key).push(value);
		await persist(key);
	};

	const remove = async (key: ListKey, value: string | undefined): Promise<void> => {
		const arr = entries(key);
		const index = value === undefined ? -1 : arr.indexOf(value);
		if (index < 0) return;
		arr.splice(index, 1);
		await persist(key);
	};

	const move = async (key: ListKey, from: number, to: number): Promise<void> => {
		const arr = entries(key);
		if (from === to || from < 0 || from >= arr.length || to < 0 || to >= arr.length) return;
		const [item] = arr.splice(from, 1);
		// Unreachable after the bounds check; narrows for noUncheckedIndexedAccess.
		if (item === undefined) return;
		arr.splice(to, 0, item);
		await persist(key);
	};

	const buildList = (
		key: ListKey,
		emptyState: string,
		addItem: SettingDefinitionList["addItem"],
	): SettingDefinitionList => {
		const rendered = [...entries(key)];
		return {
			type: "list",
			// Stored values are shown as-is — including folders that no longer exist,
			// so they stay deletable.
			items: rendered.map((value): SettingDefinition => ({ name: value, searchable: false })),
			emptyState,
			addItem,
			onDelete: (index) => {
				void remove(key, rendered[index]);
			},
			onReorder: (from, to) => {
				void move(key, from, to);
			},
		};
	};

	const locationFolders = (): SettingDefinitionList =>
		buildList("suggestionsLocationFolders", "All folders are offered.", {
			name: "Add folder",
			action: () => {
				const onChoose = (path: string): void => {
					// The root ("") would mean "everything" — the empty list already says that.
					if (path === "" || entries("suggestionsLocationFolders").includes(path)) return;
					void append("suggestionsLocationFolders", path);
				};
				new LocationPicker(app, onChoose, []).open();
			},
		});

	const tagFilters = (): SettingDefinitionList =>
		buildList("suggestionsTagFilters", "All tags are offered.", {
			name: "Add tag filter",
			action: () => {
				new TextPromptModal(app, {
					title: "Add tag filter",
					placeholder: "topic/",
					submitLabel: "Add",
					isDuplicate: (value) => entries("suggestionsTagFilters").includes(value.trim()),
					onSubmit: (value) => {
						void append("suggestionsTagFilters", value.trim());
					},
				}).open();
			},
		});

	return { locationFolders, tagFilters };
}
