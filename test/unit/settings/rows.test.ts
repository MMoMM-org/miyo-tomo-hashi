/**
 * Render rows (spec 007 T2.1) — the brand header and the live connection row
 * that the declarative settings tab mounts as `render` definitions. These
 * tests pin the leak-free contract: each render returns a cleanup, the
 * connection row reacts to `connectionStore` without re-rendering, one click
 * runs exactly one action, and cleanup leaves no store subscribers.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginManifest, Setting as SettingType, SettingGroup } from "obsidian";

// Side-effect import: installs the obsidian mock's HTMLElement shim.
import "obsidian";
import { App, Setting } from "../../__mocks__/obsidian";

import { connectionStore } from "../../../src/connection/connectionStore";
import type { ConnectionState } from "../../../src/connection/state";
import type { TomoConnection } from "../../../src/connection/TomoConnection";
import type { TomoInstance } from "../../../src/connection/types";
import { InstancePickerModal } from "../../../src/settings/InstancePickerModal";
import { buildSettingsRows, type IdeBridgeController } from "../../../src/settings/rows";

const instance = (name: string | null): TomoInstance => ({
	containerId: "abcdef1234567890".padEnd(64, "0"),
	shortId: "abcdef123456",
	name,
	startedAt: new Date("2026-04-28T11:55:00Z"),
	image: "miyo/tomo:0.7.0",
});

const manifest = {
	id: "miyo-tomo-hashi",
	name: "MiYo Tomo Hashi",
	version: "1.2.3",
	minAppVersion: "1.13.0",
	description: "test",
	author: "Marcus Breiden <marcus@mmomm.org>",
	authorUrl: "https://www.mmomm.org",
} as PluginManifest;

function makeDeps() {
	const connection = { disconnect: vi.fn<() => Promise<void>>(async () => {}) };
	const ideBridge: IdeBridgeController = {
		start: vi.fn(async () => {}),
		stop: vi.fn(async () => {}),
		isRunning: vi.fn(() => false),
		regenerateToken: vi.fn(async () => {}),
		getToken: vi.fn(() => "token"),
	};
	return {
		app: new App() as never,
		manifest,
		connection: connection as unknown as TomoConnection,
		disconnect: connection.disconnect,
		ideBridge,
		refresh: vi.fn(),
		notice: vi.fn(),
	};
}

type ButtonCallback = Parameters<Setting["addButton"]>[0];

function freshRow(): Setting {
	const row = new Setting(document.createElement("div"));
	// The shared mock builds the button element without attaching it; real
	// Obsidian places it in controlEl. Attach it so tests can click it.
	const original = row.addButton.getMockImplementation();
	if (original === undefined) throw new Error("mock addButton has no implementation");
	row.addButton.mockImplementation((cb: ButtonCallback) =>
		original((component) => {
			row.controlEl.appendChild(component.buttonEl);
			cb(component);
		}),
	);
	return row;
}

function render(
	fn: (setting: SettingType, group: SettingGroup) => void | (() => void),
	row: Setting,
): void | (() => void) {
	return fn(row as unknown as SettingType, {} as SettingGroup);
}

function cleanupOf(result: void | (() => void)): () => void {
	if (typeof result !== "function") throw new Error("expected a cleanup function");
	return result;
}

function button(row: Setting): HTMLButtonElement {
	const btn = row.settingEl.querySelector("button");
	if (btn === null) throw new Error("no button rendered");
	return btn;
}

/** Number of live listeners on the store (private field, test-only peek). */
function subscriberCount(): number {
	return (connectionStore as unknown as { listeners: Set<unknown> }).listeners.size;
}

beforeEach(() => {
	connectionStore.set({ kind: "disconnected" });
});

afterEach(() => {
	connectionStore.set({ kind: "disconnected" });
	vi.restoreAllMocks();
});

describe("header row", () => {
	it("header row renders the brand header and hides the row info area", () => {
		const rows = buildSettingsRows(makeDeps());
		const row = freshRow();

		render(rows.header, row);

		const text = row.settingEl.textContent ?? "";
		expect(text).toContain("MiYo Tomo Hashi v1.2.3");
		expect(text).toContain("Marcus Breiden");
		expect(text).toContain("Documentation");
		expect(row.settingEl.querySelector(".hashi-tagline")).not.toBeNull();
		expect(row.settingEl.querySelector("img.hashi-header-hanko")).not.toBeNull();
		expect(row.settingEl.classList.contains("hashi-settings-header")).toBe(true);
		expect(row.infoEl.hidden).toBe(true);
	});

	it("header row returns undefined or a cleanup function", () => {
		const rows = buildSettingsRows(makeDeps());
		const result = render(rows.header, freshRow());
		expect(result === undefined || typeof result === "function").toBe(true);
	});

	it("header row renders exactly one header per fresh row", () => {
		const rows = buildSettingsRows(makeDeps());
		const first = freshRow();
		const second = freshRow();

		const r1 = render(rows.header, first);
		if (typeof r1 === "function") r1();
		render(rows.header, second);

		expect(first.settingEl.querySelectorAll(".hashi-header-identity")).toHaveLength(1);
		expect(second.settingEl.querySelectorAll(".hashi-header-identity")).toHaveLength(1);
		expect(second.settingEl.querySelectorAll("img.hashi-header-hanko")).toHaveLength(1);
	});
});

describe("connection row", () => {
	const cases: Array<[string, ConnectionState, string, string]> = [
		["disconnected", { kind: "disconnected" }, "Disconnected", "Connect"],
		["attaching", { kind: "attaching", target: instance("alpha") }, "Attaching to alpha…", "Connect"],
		[
			"reconnecting",
			{ kind: "reconnecting", target: instance("beta"), attempt: 3, nextDelayMs: 1000 },
			"Reconnecting to beta (attempt 3)…",
			"Connect",
		],
		["connected", { kind: "connected", instance: instance("gamma") }, "Connected to gamma", "Disconnect"],
		[
			"connected without name",
			{ kind: "connected", instance: instance(null) },
			"Connected to abcdef123456",
			"Disconnect",
		],
	];

	it.each(cases)(
		"connection row shows the status text for each connection state (%s)",
		(_label, state, desc, label) => {
			connectionStore.set(state);
			const rows = buildSettingsRows(makeDeps());
			const row = freshRow();

			cleanupOf(render(rows.connection, row))();

			expect(row.descEl.textContent).toBe(desc);
			expect(button(row).textContent).toBe(label);
		},
	);

	it("connection row shows 'Connection error' for an unknown state kind", () => {
		connectionStore.set({ kind: "error" } as unknown as ConnectionState);
		const rows = buildSettingsRows(makeDeps());
		const row = freshRow();

		cleanupOf(render(rows.connection, row))();

		expect(row.descEl.textContent).toBe("Connection error");
	});

	it("connection row updates desc and button label on store change without re-render", () => {
		const rows = buildSettingsRows(makeDeps());
		const row = freshRow();
		const cleanup = cleanupOf(render(rows.connection, row));

		connectionStore.set({ kind: "attaching", target: instance("alpha") });
		expect(row.descEl.textContent).toBe("Attaching to alpha…");
		expect(button(row).textContent).toBe("Connect");

		connectionStore.set({ kind: "connected", instance: instance("alpha") });
		expect(row.descEl.textContent).toBe("Connected to alpha");
		expect(button(row).textContent).toBe("Disconnect");

		expect(row.addButton).toHaveBeenCalledTimes(1);
		expect(row.settingEl.querySelectorAll("button")).toHaveLength(1);
		cleanup();
	});

	it("Connect opens the instance picker", () => {
		const onOpen = vi
			.spyOn(InstancePickerModal.prototype, "onOpen")
			.mockImplementation(async () => {});
		const deps = makeDeps();
		const row = freshRow();
		const cleanup = cleanupOf(render(buildSettingsRows(deps).connection, row));

		button(row).click();

		expect(onOpen).toHaveBeenCalledTimes(1);
		expect(deps.disconnect).not.toHaveBeenCalled();
		cleanup();
	});

	it("Disconnect calls connection.disconnect", () => {
		connectionStore.set({ kind: "connected", instance: instance("gamma") });
		const onOpen = vi
			.spyOn(InstancePickerModal.prototype, "onOpen")
			.mockImplementation(async () => {});
		const deps = makeDeps();
		const row = freshRow();
		const cleanup = cleanupOf(render(buildSettingsRows(deps).connection, row));

		button(row).click();

		expect(deps.disconnect).toHaveBeenCalledTimes(1);
		expect(onOpen).not.toHaveBeenCalled();
		cleanup();
	});

	it("one click after several state changes runs exactly one action", () => {
		const onOpen = vi
			.spyOn(InstancePickerModal.prototype, "onOpen")
			.mockImplementation(async () => {});
		const deps = makeDeps();
		const row = freshRow();
		const cleanup = cleanupOf(render(buildSettingsRows(deps).connection, row));

		connectionStore.set({ kind: "attaching", target: instance("alpha") });
		connectionStore.set({ kind: "connected", instance: instance("alpha") });
		button(row).click();

		expect(deps.disconnect).toHaveBeenCalledTimes(1);
		expect(onOpen).not.toHaveBeenCalled();
		cleanup();
	});

	it("connection cleanup unsubscribes from the store", () => {
		const rows = buildSettingsRows(makeDeps());
		const row = freshRow();
		const before = subscriberCount();
		const cleanup = cleanupOf(render(rows.connection, row));
		expect(subscriberCount()).toBe(before + 1);

		cleanup();
		row.setDesc.mockClear();
		connectionStore.set({ kind: "connected", instance: instance("gamma") });

		expect(subscriberCount()).toBe(before);
		expect(row.setDesc).not.toHaveBeenCalled();
		expect(row.descEl.textContent).toBe("Disconnected");
		expect(button(row).textContent).toBe("Connect");
	});

	it("repeated render/cleanup cycles leave no subscribers", () => {
		const rows = buildSettingsRows(makeDeps());
		const before = subscriberCount();

		for (let i = 0; i < 5; i++) {
			cleanupOf(render(rows.connection, freshRow()))();
		}

		expect(subscriberCount()).toBe(before);
	});
});
