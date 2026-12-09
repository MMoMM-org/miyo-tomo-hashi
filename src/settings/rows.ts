/**
 * Render rows for the declarative settings tab (spec 007, ADR-3).
 *
 * Why this file exists: the declarative API covers plain controls, but a few
 * rows need custom DOM or live state — the brand header and the Tomo
 * connection status. Each is a `render` callback that owns its subscriptions
 * and always returns a cleanup function, so Obsidian's row teardown leaves no
 * store listeners behind. `definitions.ts` decides where the rows go.
 */

import type { App, PluginManifest, SettingDefinitionRender } from "obsidian";

import { connectionStore, displayInstanceName } from "../connection/connectionStore";
import type { ConnectionState } from "../connection/state";
import type { TomoConnection } from "../connection/TomoConnection";
import { HeaderSection } from "./HeaderSection";
import { InstancePickerModal } from "./InstancePickerModal";

/**
 * Structural interface for the IdeBridge controller as seen by the settings
 * rows. IdeBridge (src/ide-bridge/IdeBridge.ts) satisfies it without
 * importing it; tests inject a fake.
 */
export interface IdeBridgeController {
	start(): Promise<void>;
	stop(): Promise<void>;
	isRunning(): boolean;
	regenerateToken(): Promise<void>;
	getToken(): string;
}

export interface RowDeps {
	app: App;
	manifest: PluginManifest;
	connection: TomoConnection;
	ideBridge: IdeBridgeController;
	/** Re-renders the tab (`tab.update()`). */
	refresh: () => void;
	/** Injectable so tests can observe notices. */
	notice: (msg: string) => void;
}

type RenderRow = SettingDefinitionRender["render"];

export interface SettingsRows {
	header: RenderRow;
	connection: RenderRow;
	ideStatus: RenderRow;
	authToken: RenderRow;
}

/** Status line for the connection row — copy matches the pre-007 tab. */
function connectionStatusText(state: ConnectionState): string {
	const label = displayInstanceName(state) ?? "Tomo";
	switch (state.kind) {
		case "disconnected":
			return "Disconnected";
		case "attaching":
			return `Attaching to ${label}…`;
		case "reconnecting":
			return `Reconnecting to ${label} (attempt ${state.attempt})…`;
		case "connected":
			return `Connected to ${label}`;
		default:
			return "Connection error";
	}
}

// T2.1 delivers header + connection; T2.2 adds ideStatus/authToken and widens
// the return type to the full `SettingsRows`.
export function buildSettingsRows(deps: RowDeps): Pick<SettingsRows, "header" | "connection"> {
	return {
		header: (setting) => {
			// HeaderSection already shows the plugin name; the row's own
			// name/desc area would repeat it.
			setting.infoEl.hidden = true;
			setting.settingEl.addClass("hashi-settings-header");
			new HeaderSection({ plugin: { manifest: deps.manifest } }).render(setting.settingEl);
		},

		connection: (setting) => {
			let current: ConnectionState = connectionStore.get();
			let cleanup: (() => void) | null = null;
			setting.addButton((button) => {
				// Registered ONCE: onClick adds a listener, so registering it
				// inside the subscription would stack handlers (one click →
				// disconnect AND picker). The action follows the click-time state.
				button.onClick(() => {
					if (current.kind === "connected") void deps.connection.disconnect();
					else new InstancePickerModal(deps.app, deps.connection).open();
				});
				// Fires immediately with the current state, then on every change.
				cleanup = connectionStore.subscribe((state) => {
					current = state;
					setting.setDesc(connectionStatusText(state));
					button.setButtonText(state.kind === "connected" ? "Disconnect" : "Connect");
				});
			});
			return () => {
				cleanup?.();
			};
		},
	};
}
