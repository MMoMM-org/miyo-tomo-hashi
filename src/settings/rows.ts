/**
 * Render rows for the declarative settings tab (spec 007, ADR-3).
 *
 * Why this file exists: the declarative API covers plain controls, but a few
 * rows need custom DOM or live state — the brand header, the Tomo connection
 * status, the IDE bridge status and the auth token. Each is a `render`
 * callback that owns its subscriptions and timers; a callback that subscribes
 * or arms a timer returns a cleanup function (the static header returns
 * `undefined`), so Obsidian's row teardown leaves no store listeners or
 * pending timers behind. `definitions.ts` decides where the rows go.
 */

import type { App, PluginManifest, SettingDefinitionRender } from "obsidian";

import { connectionStore, displayInstanceName } from "../connection/connectionStore";
import type { ConnectionState } from "../connection/state";
import type { TomoConnection } from "../connection/TomoConnection";
import { ideBridgeStore } from "../ide-bridge/ideBridgeStore";
import type { IdeBridgeState } from "../ide-bridge/state";
import { ConfirmModal } from "../ui/ConfirmModal";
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

/** Status line for the IDE status row — copy matches the pre-007 tab. */
function ideBridgeStatusText(state: IdeBridgeState): string {
	switch (state.kind) {
		case "stopped":
			return "Stopped";
		case "listening":
			return `Running on 127.0.0.1:${state.port} — 0 client(s)`;
		case "connected":
			return `Running on 127.0.0.1:${state.port} — ${state.clientCount} client(s)`;
		case "error":
			return `Error: ${state.reason}`;
		default: {
			const _exhaustive: never = state;
			return _exhaustive;
		}
	}
}

const COPIED_RESET_MS = 1500;

export function buildSettingsRows(deps: RowDeps): SettingsRows {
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

		ideStatus: (setting) => {
			// Fires immediately with the current state, then on every change.
			const unsubscribe = ideBridgeStore.subscribe((state) => {
				setting.setDesc(ideBridgeStatusText(state));
			});
			return () => {
				unsubscribe();
			};
		},

		authToken: (setting) => {
			setting.settingEl.addClass("hashi-ide-bridge-token-row");
			// Read at render time: Enable and Regenerate re-render via refresh().
			const token = deps.ideBridge.getToken();
			// update() re-runs render on the same row: drop a span a previous
			// render left behind so Regenerate never stacks token lines (row 7.8).
			setting.settingEl.querySelectorAll(":scope > .hashi-ide-bridge-token").forEach((el) => el.remove());
			const tokenEl = setting.settingEl.createSpan({ cls: "hashi-ide-bridge-token", text: token });

			let resetTimer: number | null = null;
			// A write can settle after teardown; it must then arm nothing.
			let disposed = false;
			setting.addButton((btn) => {
				btn.setButtonText("Copy");
				btn.buttonEl.setAttribute("aria-live", "polite");
				btn.onClick(() => {
					void navigator.clipboard.writeText(token).then(
						() => {
							if (disposed) return;
							btn.setButtonText("Copied!");
							if (resetTimer !== null) window.clearTimeout(resetTimer);
							resetTimer = window.setTimeout(() => {
								resetTimer = null;
								btn.setButtonText("Copy");
							}, COPIED_RESET_MS);
						},
						() => {
							if (disposed) return;
							deps.notice("Failed to copy to clipboard");
						},
					);
				});
			});

			setting.addButton((btn) => {
				btn.setButtonText("Regenerate");
				btn.onClick(() => {
					new ConfirmModal(
						deps.app,
						"Regenerate token?",
						"Connected clients will be disconnected and must use the new token.",
						async () => {
							// ConfirmModal voids this promise: catch here so a
							// failure is logged (never the token), not unhandled.
							try {
								await deps.ideBridge.regenerateToken();
							} catch (err) {
								console.error("[hashi] IDE bridge token regeneration failed:", err);
								return;
							}
							deps.notice("IDE bridge token regenerated");
							deps.refresh();
						},
					).open();
				});
			});

			return () => {
				disposed = true;
				if (resetTimer !== null) window.clearTimeout(resetTimer);
				resetTimer = null;
				tokenEl.remove();
			};
		},
	};
}
