/**
 * Settings tab — the thin adapter between Obsidian's declarative settings API
 * (1.13+) and Hashi's settings modules.
 *
 * Why this file exists: Obsidian asks a settings tab for three things — the
 * definition tree, a control's current value, and where a changed value goes.
 * This class answers each by delegating: `definitions.ts` owns the layout,
 * `rows.ts`/`lists.ts` the custom rows and list editors, `settingValues.ts`
 * the accept/reject rules. What stays here is the wiring to the plugin — the
 * live settings object, saving, the tab's `update()` as the refresh hook, and
 * starting/stopping the IDE bridge when its toggle flips. There is no
 * imperative `display`/`hide` override: render rows own and clean up their own
 * subscriptions.
 *
 * Spec: docs/XDD/specs/007-declarative-settings — PRD F2 AC1, F4, F5 AC3,
 * F8 AC1; SDD "Write path", ADR-7 (icon), ADR-9.
 */

import { type App, Notice, PluginSettingTab, type SettingDefinitionItem } from "obsidian";

import type { TomoConnection } from "../connection/TomoConnection";
import type TomoHashiPlugin from "../main";
import { buildSettingDefinitions } from "./definitions";
import { HASHI_ICON_ID } from "./hashiIcon";
import { buildSettingsLists, type SettingsLists } from "./lists";
import { buildSettingsRows, type IdeBridgeController, type SettingsRows } from "./rows";
import { applySettingValue, type SettingsPersistence } from "./settingValues";

export type { IdeBridgeController };

/** Defensive fallback when no controller is passed; production always passes one. */
const NOOP_BRIDGE: IdeBridgeController = {
	start: async () => { /* no-op */ },
	stop: async () => { /* no-op */ },
	isRunning: () => false,
	regenerateToken: async () => { /* no-op */ },
	getToken: () => "",
};

export class SettingsTab extends PluginSettingTab {
	plugin: TomoHashiPlugin;
	private readonly ideBridge: IdeBridgeController;
	private readonly rows: SettingsRows;
	private readonly lists: SettingsLists;

	constructor(
		app: App,
		plugin: TomoHashiPlugin,
		connection: TomoConnection,
		ideBridge?: IdeBridgeController,
	) {
		super(app, plugin);
		this.plugin = plugin;
		this.icon = HASHI_ICON_ID;
		this.ideBridge = ideBridge ?? NOOP_BRIDGE;

		const refresh = (): void => {
			this.update();
		};
		// Reads `plugin.settings` on every access: the lists must always edit
		// the object the plugin saves.
		const persistence: SettingsPersistence = {
			get settings() {
				return plugin.settings;
			},
			saveSettings: () => plugin.saveSettings(),
		};
		this.rows = buildSettingsRows({
			app,
			manifest: plugin.manifest,
			connection,
			ideBridge: this.ideBridge,
			refresh,
			notice: (msg) => {
				new Notice(msg);
			},
		});
		this.lists = buildSettingsLists({ app, persistence, refresh });
	}

	/** Rebuilt on every call: the lists snapshot their entries at build time. */
	override getSettingDefinitions(): SettingDefinitionItem[] {
		return buildSettingDefinitions({
			manifest: this.plugin.manifest,
			isBridgeRunning: () => this.ideBridge.isRunning(),
			rows: this.rows,
			lists: this.lists,
		});
	}

	override getControlValue(key: string): unknown {
		return (this.plugin.settings as unknown as Record<string, unknown>)[key];
	}

	override async setControlValue(key: string, value: unknown): Promise<void> {
		const result = applySettingValue(this.plugin.settings, key, value);
		// A rejected value leaves settings untouched; the control's validator
		// already showed the inline reason.
		if (!result.ok) return;
		await this.plugin.saveSettings();
		await this.afterWrite(key);
	}

	/**
	 * Side effects of a saved value. Enabling starts the bridge (a first start
	 * mints the token), then `update()` re-renders so the token row and the
	 * port lock follow. A start/stop rejection propagates like the pre-007
	 * toggle handler did; the Status row shows the bridge's error state.
	 */
	private async afterWrite(key: string): Promise<void> {
		if (key !== "ideBridgeEnabled") return;
		try {
			if (this.plugin.settings.ideBridgeEnabled) await this.ideBridge.start();
			else await this.ideBridge.stop();
		} finally {
			// A failed start/stop still propagates, but the Port lock and token
			// rows must re-render against the bridge's real state.
			this.update();
		}
	}
}
