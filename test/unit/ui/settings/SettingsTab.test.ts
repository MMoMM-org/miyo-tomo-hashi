/**
 * SettingsTab — the thin declarative adapter (spec 007 T3.2).
 *
 * The tab owns no layout and no rules: the definition tree comes from
 * `buildSettingDefinitions`, the accept/reject rules from `applySettingValue`,
 * and the custom rows/lists from rows.ts/lists.ts. These tests pin the
 * adapter's own contract — the wiring between those pieces and the plugin:
 * definitions rebuilt on every call, refresh = `update()`, the write path
 * (validate → save once → bridge side effects), the icon, and the absence of
 * the imperative `display`/`hide` path.
 *
 * [ref: PRD/F2 AC1, F4 AC1–AC6, F5 AC3, F8 AC1; SDD "Write path"]
 */

import "obsidian";

import { App, Notice, PluginSettingTab } from "obsidian";
import type { SettingDefinition, SettingDefinitionItem, SettingDefinitionList } from "obsidian";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import type { TomoConnection } from "../../../../src/connection/TomoConnection";
import type TomoHashiPlugin from "../../../../src/main";
import { HASHI_ICON_ID } from "../../../../src/settings/hashiIcon";
import type { IdeBridgeController } from "../../../../src/settings/rows";
import { SettingsTab } from "../../../../src/settings/SettingsTab";
import { ConfirmModal } from "../../../../src/ui/ConfirmModal";
import { DEFAULT_SETTINGS, type PluginSettings } from "../../../../src/types/index";

// --- factories ---------------------------------------------------------------

interface PluginStub {
	settings: PluginSettings;
	saveSettings: Mock<() => Promise<void>>;
	manifest: { id: string; name: string; version: string; author?: string; authorUrl?: string };
}

function makePlugin(overrides: Partial<PluginSettings> = {}): PluginStub {
	return {
		settings: {
			...DEFAULT_SETTINGS,
			suggestionsLocationFolders: [...DEFAULT_SETTINGS.suggestionsLocationFolders],
			suggestionsTagFilters: [...DEFAULT_SETTINGS.suggestionsTagFilters],
			...overrides,
		},
		saveSettings: vi.fn<() => Promise<void>>(async () => {}),
		manifest: { id: "miyo-tomo-hashi", name: "MiYo Tomo Hashi", version: "0.0.0-test" },
	};
}

function makeBridge(): IdeBridgeController & {
	start: Mock<() => Promise<void>>;
	stop: Mock<() => Promise<void>>;
	isRunning: Mock<() => boolean>;
	regenerateToken: Mock<() => Promise<void>>;
	getToken: Mock<() => string>;
} {
	return {
		start: vi.fn<() => Promise<void>>(async () => {}),
		stop: vi.fn<() => Promise<void>>(async () => {}),
		isRunning: vi.fn<() => boolean>(() => false),
		regenerateToken: vi.fn<() => Promise<void>>(async () => {}),
		getToken: vi.fn<() => string>(() => "hashi_token"),
	};
}

function makeTab(stub = makePlugin(), bridge = makeBridge()) {
	const connection = { disconnect: vi.fn(async () => {}) } as unknown as TomoConnection;
	const tab = new SettingsTab(new App() as never, stub as unknown as TomoHashiPlugin, connection, bridge);
	const update = (tab as unknown as { update: Mock<() => void> }).update;
	const refreshDomState = (tab as unknown as { refreshDomState: Mock<() => void> }).refreshDomState;
	return { tab, stub, bridge, update, refreshDomState };
}

/** Depth-first flatten of the definition tree (groups and lists included). */
function flatten(items: SettingDefinitionItem[]): SettingDefinitionItem[] {
	return items.flatMap((item) =>
		"type" in item && (item.type === "group" || item.type === "list")
			? [item, ...flatten(item.items ?? [])]
			: [item],
	);
}

function listWithEmptyState(items: SettingDefinitionItem[], emptyState: string): SettingDefinitionList {
	const list = flatten(items).find(
		(item): item is SettingDefinitionList =>
			"type" in item && item.type === "list" && (item as SettingDefinitionList).emptyState === emptyState,
	);
	if (list === undefined) throw new Error(`no list with empty state "${emptyState}"`);
	return list;
}

const LOCATION_EMPTY = "All folders are offered.";

function entryNames(list: SettingDefinitionList): string[] {
	return (list.items ?? []).map((item) => (item as SettingDefinition).name);
}

function renderRow(items: SettingDefinitionItem[], name: string): HTMLElement {
	const def = flatten(items).find(
		(item): item is SettingDefinition => "name" in item && item.name === name,
	);
	if (def === undefined || def.render === undefined) throw new Error(`no render row "${name}"`);
	// Minimal Setting-shaped row: the auth token row only needs settingEl,
	// controlEl and addButton.
	const settingEl = document.createElement("div");
	const controlEl = settingEl.createDiv();
	const row = {
		settingEl,
		controlEl,
		addButton(cb: (btn: unknown) => void) {
			const buttonEl = controlEl.createEl("button");
			const btn = {
				buttonEl,
				setButtonText(text: string) {
					buttonEl.textContent = text;
					return btn;
				},
				onClick(fn: () => void) {
					buttonEl.addEventListener("click", fn);
					return btn;
				},
			};
			cb(btn);
			return row;
		},
	};
	def.render(row as never, {} as never);
	return settingEl;
}

// --- tests -------------------------------------------------------------------

beforeEach(() => {
	vi.mocked(Notice).mockClear();
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("SettingsTab — definitions", () => {
	it("getSettingDefinitions returns the definition tree with the header first", () => {
		const { tab } = makeTab();
		const defs = tab.getSettingDefinitions();

		const first = defs[0] as SettingDefinition | undefined;
		expect(first?.name).toBe("MiYo Tomo Hashi");
		expect(first?.render).toBeTypeOf("function");
		const headings = defs
			.filter((d): d is SettingDefinitionItem & { heading?: string } => "type" in d)
			.map((d) => d.heading)
			.filter((h) => h !== undefined);
		expect(headings).toEqual(["Tomo chat", "Tomo context", "Instruction executor", "Suggestions editor"]);
	});

	it("definitions are rebuilt on every call so list changes appear after update", async () => {
		const { tab, stub, update } = makeTab(makePlugin({ suggestionsLocationFolders: ["a", "b"] }));
		const before = listWithEmptyState(tab.getSettingDefinitions(), LOCATION_EMPTY);
		expect(entryNames(before)).toEqual(["a", "b"]);

		before.onDelete?.(0);
		await vi.waitFor(() => {
			expect(update).toHaveBeenCalledTimes(1);
		});

		expect(stub.settings.suggestionsLocationFolders).toEqual(["b"]);
		expect(stub.saveSettings).toHaveBeenCalledTimes(1);
		expect(entryNames(listWithEmptyState(tab.getSettingDefinitions(), LOCATION_EMPTY))).toEqual(["b"]);
	});

	it("lists read plugin.settings live, even after the plugin replaces the object", async () => {
		const { tab, stub } = makeTab(makePlugin({ suggestionsLocationFolders: ["old"] }));
		stub.settings = { ...stub.settings, suggestionsLocationFolders: ["new-1", "new-2"] };

		const list = listWithEmptyState(tab.getSettingDefinitions(), LOCATION_EMPTY);
		expect(entryNames(list)).toEqual(["new-1", "new-2"]);

		list.onReorder?.(0, 1);
		await vi.waitFor(() => {
			expect(stub.saveSettings).toHaveBeenCalledTimes(1);
		});
		expect(stub.settings.suggestionsLocationFolders).toEqual(["new-2", "new-1"]);
	});

	it("rows refresh via update and notify via Notice", async () => {
		const onOpen = vi.spyOn(ConfirmModal.prototype, "onOpen");
		const { tab, bridge, update } = makeTab();
		const row = renderRow(tab.getSettingDefinitions(), "Auth token");

		const regenerate = Array.from(row.querySelectorAll("button")).find((b) => b.textContent === "Regenerate");
		regenerate?.click();
		const modal = onOpen.mock.contexts[0] as ConfirmModal | undefined;
		const confirm = Array.from(modal?.contentEl.querySelectorAll("button") ?? []).find(
			(b) => b.textContent === "Confirm",
		);
		confirm?.click();

		await vi.waitFor(() => {
			expect(update).toHaveBeenCalledTimes(1);
		});
		expect(bridge.regenerateToken).toHaveBeenCalledTimes(1);
		expect(Notice).toHaveBeenCalledWith("IDE bridge token regenerated");
	});

	it("the port control is locked while the bridge runs", () => {
		const { tab, bridge } = makeTab();
		const port = flatten(tab.getSettingDefinitions()).find(
			(item): item is SettingDefinition => "name" in item && item.name === "Port",
		);
		const disabled = port?.control !== undefined && "disabled" in port.control ? port.control.disabled : undefined;
		expect(disabled).toBeTypeOf("function");
		bridge.isRunning.mockReturnValue(true);
		expect((disabled as () => boolean)()).toBe(true);
		bridge.isRunning.mockReturnValue(false);
		expect((disabled as () => boolean)()).toBe(false);
	});
});

describe("SettingsTab — getControlValue", () => {
	it("getControlValue returns stored values and defaults", () => {
		const { tab: fresh } = makeTab(makePlugin());
		expect(fresh.getControlValue("executionMode")).toBe(DEFAULT_SETTINGS.executionMode);
		expect(fresh.getControlValue("hooksDir")).toBe(DEFAULT_SETTINGS.hooksDir);
		expect(fresh.getControlValue("ideBridgePort")).toBe(DEFAULT_SETTINGS.ideBridgePort);
		expect(fresh.getControlValue("ideBridgeEnabled")).toBe(DEFAULT_SETTINGS.ideBridgeEnabled);

		const { tab: stored } = makeTab(makePlugin({ tomoInboxFolder: "Inbox/Tomo", hooksPolicy: "disabled" }));
		expect(stored.getControlValue("tomoInboxFolder")).toBe("Inbox/Tomo");
		expect(stored.getControlValue("hooksPolicy")).toBe("disabled");
	});

	it("fresh install shows the documented defaults", () => {
		const { tab, stub } = makeTab(makePlugin());
		expect(tab.getControlValue("containerComponent")).toBe("tomo");
		expect(tab.getControlValue("ideBridgeEnabled")).toBe(false);
		expect(tab.getControlValue("ideBridgePort")).toBe(23027);
		expect(tab.getControlValue("executionMode")).toBe("confirm");
		expect(tab.getControlValue("runLogRetention")).toBe("always");
		expect(tab.getControlValue("cleanupAfterFullApply")).toBe(false);
		expect(tab.getControlValue("hooksDir")).toBe(".tomo-hashi/hooks");
		expect(tab.getControlValue("hooksPolicy")).toBe("ask");
		expect(tab.getControlValue("debugLogging")).toBe(false);
		expect(tab.getControlValue("tomoInboxFolder")).toBe("");
		expect(tab.getControlValue("suggestionsTemplateFolder")).toBe("");
		expect(stub.settings.suggestionsLocationFolders).toEqual([]);
		expect(stub.settings.suggestionsTagFilters).toEqual([]);
	});
});

describe("SettingsTab — setControlValue", () => {
	it("setControlValue saves an accepted value once", async () => {
		const { tab, stub, bridge } = makeTab();

		await tab.setControlValue("tomoInboxFolder", "Inbox/Tomo");
		expect(stub.settings.tomoInboxFolder).toBe("Inbox/Tomo");
		expect(stub.saveSettings).toHaveBeenCalledTimes(1);

		await tab.setControlValue("ideBridgePort", 23055);
		expect(stub.settings.ideBridgePort).toBe(23055);
		expect(stub.saveSettings).toHaveBeenCalledTimes(2);
		expect(bridge.start).not.toHaveBeenCalled();
		expect(bridge.stop).not.toHaveBeenCalled();
	});

	it("setControlValue rejects unsafe path, bad port and bad enum without saving", async () => {
		const { tab, stub } = makeTab();

		await tab.setControlValue("hooksDir", "../outside");
		await tab.setControlValue("tomoInboxFolder", "/etc");
		await tab.setControlValue("ideBridgePort", 23026);
		await tab.setControlValue("ideBridgePort", 80);
		await tab.setControlValue("executionMode", "yolo");

		expect(stub.saveSettings).not.toHaveBeenCalled();
		expect(stub.settings.hooksDir).toBe(DEFAULT_SETTINGS.hooksDir);
		expect(stub.settings.tomoInboxFolder).toBe(DEFAULT_SETTINGS.tomoInboxFolder);
		expect(stub.settings.ideBridgePort).toBe(DEFAULT_SETTINGS.ideBridgePort);
		expect(stub.settings.executionMode).toBe(DEFAULT_SETTINGS.executionMode);
	});

	it("enabling the bridge saves, starts and updates", async () => {
		const { tab, stub, bridge, update, refreshDomState } = makeTab(makePlugin({ ideBridgeEnabled: false }));
		const order: string[] = [];
		stub.saveSettings.mockImplementation(async () => {
			order.push("save");
		});
		bridge.start.mockImplementation(async () => {
			order.push("start");
		});
		update.mockImplementation(() => {
			order.push("update");
		});

		await tab.setControlValue("ideBridgeEnabled", true);

		expect(stub.settings.ideBridgeEnabled).toBe(true);
		expect(order).toEqual(["save", "start", "update"]);
		expect(bridge.stop).not.toHaveBeenCalled();
		expect(refreshDomState).not.toHaveBeenCalled();
	});

	it("disabling the bridge saves, stops and updates", async () => {
		const { tab, stub, bridge, update } = makeTab(makePlugin({ ideBridgeEnabled: true }));
		const order: string[] = [];
		stub.saveSettings.mockImplementation(async () => {
			order.push("save");
		});
		bridge.stop.mockImplementation(async () => {
			order.push("stop");
		});
		update.mockImplementation(() => {
			order.push("update");
		});

		await tab.setControlValue("ideBridgeEnabled", false);

		expect(stub.settings.ideBridgeEnabled).toBe(false);
		expect(order).toEqual(["save", "stop", "update"]);
		expect(bridge.start).not.toHaveBeenCalled();
	});

	it("a failing save propagates and skips the bridge side effects", async () => {
		const { tab, stub, bridge, update } = makeTab(makePlugin({ ideBridgeEnabled: false }));
		stub.saveSettings.mockRejectedValue(new Error("disk full"));

		await expect(tab.setControlValue("ideBridgeEnabled", true)).rejects.toThrow("disk full");
		expect(bridge.start).not.toHaveBeenCalled();
		expect(update).not.toHaveBeenCalled();
	});

	it("a failing bridge start still updates the tab", async () => {
		const { tab, stub, bridge, update } = makeTab(makePlugin({ ideBridgeEnabled: false }));
		bridge.start.mockRejectedValue(new Error("port in use"));

		await expect(tab.setControlValue("ideBridgeEnabled", true)).rejects.toThrow("port in use");
		expect(stub.saveSettings).toHaveBeenCalledTimes(1);
		expect(update).toHaveBeenCalledTimes(1);
	});
});

describe("SettingsTab — shape", () => {
	it("icon is the Hashi icon id", () => {
		const { tab } = makeTab();
		expect(tab.icon).toBe(HASHI_ICON_ID);
	});

	it("the tab has no display or hide override", () => {
		expect(Object.prototype.hasOwnProperty.call(SettingsTab.prototype, "display")).toBe(false);
		expect(Object.prototype.hasOwnProperty.call(SettingsTab.prototype, "hide")).toBe(false);
		expect(SettingsTab.prototype).toBeInstanceOf(PluginSettingTab);
	});

	it("works without an IDE bridge controller (no-op fallback)", async () => {
		const stub = makePlugin({ ideBridgeEnabled: false });
		const tab = new SettingsTab(
			new App() as never,
			stub as unknown as TomoHashiPlugin,
			{} as TomoConnection,
		);
		await tab.setControlValue("ideBridgeEnabled", true);
		expect(stub.saveSettings).toHaveBeenCalledTimes(1);
	});
});
