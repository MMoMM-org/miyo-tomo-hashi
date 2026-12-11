/**
 * Render rows (spec 007 T2.1/T2.2) — the brand header, the live connection
 * row, the live IDE status row and the auth-token row that the declarative
 * settings tab mounts as `render` definitions. These tests pin the leak-free
 * contract: each render returns a cleanup, live rows react to their store
 * without re-rendering, one click runs exactly one action, and cleanup leaves
 * no store subscribers or pending timers.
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
import { ideBridgeStore } from "../../../src/ide-bridge/ideBridgeStore";
import type { IdeBridgeState } from "../../../src/ide-bridge/state";
import { buildSettingsRows, type IdeBridgeController } from "../../../src/settings/rows";
import { ConfirmModal } from "../../../src/ui/ConfirmModal";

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

function freshRow(): Setting {
	return new Setting(document.createElement("div"));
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

function buttons(row: Setting): HTMLButtonElement[] {
	return Array.from(row.controlEl.querySelectorAll("button"));
}

function buttonLabelled(row: Setting, label: string): HTMLButtonElement {
	const btn = buttons(row).find((b) => b.textContent === label);
	if (btn === undefined) throw new Error(`no button labelled ${label}`);
	return btn;
}

function button(row: Setting): HTMLButtonElement {
	const btn = row.settingEl.querySelector("button");
	if (btn === null) throw new Error("no button rendered");
	return btn;
}

/** Number of live listeners on a store (private field, test-only peek). */
function subscriberCount(store: object = connectionStore): number {
	return (store as unknown as { listeners: Set<unknown> }).listeners.size;
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
	const spy = vi.fn(writeText);
	Object.defineProperty(navigator, "clipboard", { value: { writeText: spy }, configurable: true });
	return spy;
}

/** Own `navigator.clipboard` descriptor before each test, restored afterwards. */
let originalClipboard: PropertyDescriptor | undefined;

beforeEach(() => {
	originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
	connectionStore.set({ kind: "disconnected" });
	ideBridgeStore.set({ kind: "stopped" });
});

afterEach(() => {
	connectionStore.set({ kind: "disconnected" });
	ideBridgeStore.set({ kind: "stopped" });
	vi.useRealTimers();
	vi.restoreAllMocks();
	if (originalClipboard === undefined) Reflect.deleteProperty(navigator, "clipboard");
	else Object.defineProperty(navigator, "clipboard", originalClipboard);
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

describe("ideStatus row", () => {
	const cases: Array<[string, IdeBridgeState, string]> = [
		["stopped", { kind: "stopped" }, "Stopped"],
		["listening", { kind: "listening", port: 23027 }, "Running on 127.0.0.1:23027 — 0 client(s)"],
		[
			"connected",
			{ kind: "connected", port: 23027, clientCount: 2 },
			"Running on 127.0.0.1:23027 — 2 client(s)",
		],
		["error", { kind: "error", reason: "port 23027 in use" }, "Error: port 23027 in use"],
	];

	it.each(cases)("ideStatus shows the status text for each bridge state (%s)", (_label, state, desc) => {
		ideBridgeStore.set(state);
		const row = freshRow();

		cleanupOf(render(buildSettingsRows(makeDeps()).ideStatus, row))();

		expect(row.descEl.textContent).toBe(desc);
	});

	it("ideStatus updates live on ideBridgeStore change", () => {
		const row = freshRow();
		const cleanup = cleanupOf(render(buildSettingsRows(makeDeps()).ideStatus, row));
		expect(row.descEl.textContent).toBe("Stopped");

		ideBridgeStore.set({ kind: "listening", port: 4000 });
		expect(row.descEl.textContent).toBe("Running on 127.0.0.1:4000 — 0 client(s)");

		ideBridgeStore.set({ kind: "error", reason: "boom" });
		expect(row.descEl.textContent).toBe("Error: boom");
		cleanup();
	});

	it("ideStatus cleanup unsubscribes", () => {
		const row = freshRow();
		const before = subscriberCount(ideBridgeStore);
		const cleanup = cleanupOf(render(buildSettingsRows(makeDeps()).ideStatus, row));
		expect(subscriberCount(ideBridgeStore)).toBe(before + 1);

		cleanup();
		ideBridgeStore.set({ kind: "listening", port: 4000 });

		expect(subscriberCount(ideBridgeStore)).toBe(before);
		expect(row.descEl.textContent).toBe("Stopped");
	});
});

describe("authToken row", () => {
	function renderToken(deps = makeDeps()) {
		const row = freshRow();
		const cleanup = cleanupOf(render(buildSettingsRows(deps).authToken, row));
		return { deps, row, cleanup };
	}

	/** Captures the ConfirmModal instance opened by Regenerate. */
	function spyConfirm() {
		const onOpen = vi.spyOn(ConfirmModal.prototype, "onOpen");
		return () => {
			const modal = onOpen.mock.contexts[0] as ConfirmModal | undefined;
			if (modal === undefined) throw new Error("no confirm modal opened");
			return modal;
		};
	}

	function modalButton(modal: ConfirmModal, label: string): HTMLButtonElement {
		const btn = Array.from(modal.contentEl.querySelectorAll("button")).find(
			(b) => b.textContent === label,
		);
		if (btn === undefined) throw new Error(`no modal button ${label}`);
		return btn;
	}

	it("authToken shows the current token", () => {
		const deps = makeDeps();
		vi.mocked(deps.ideBridge.getToken).mockReturnValue("secret-token-123");
		const { row, cleanup } = renderToken(deps);

		const span = row.settingEl.querySelector("span.hashi-ide-bridge-token");
		expect(span?.textContent).toBe("secret-token-123");
		expect(row.settingEl.classList.contains("hashi-ide-bridge-token-row")).toBe(true);
		expect(buttons(row).map((b) => b.textContent)).toEqual(["Copy", "Regenerate"]);
		cleanup();
	});

	it("re-rendering the same row keeps exactly one token span with the current token", () => {
		const deps = makeDeps();
		const rows = buildSettingsRows(deps);
		const row = freshRow();
		vi.mocked(deps.ideBridge.getToken).mockReturnValue("old-token");
		const first = cleanupOf(render(rows.authToken, row));

		// Regenerate → refresh() → update() re-runs render on the same row.
		vi.mocked(deps.ideBridge.getToken).mockReturnValue("new-token");
		const second = cleanupOf(render(rows.authToken, row));

		const spans = row.settingEl.querySelectorAll("span.hashi-ide-bridge-token");
		expect(Array.from(spans).map((s) => s.textContent)).toEqual(["new-token"]);
		// A late cleanup of the earlier render must not take the new span with it.
		first();
		expect(row.settingEl.querySelector("span.hashi-ide-bridge-token")?.textContent).toBe("new-token");
		second();
	});

	it("authToken cleanup removes the token span", () => {
		const { row, cleanup } = renderToken();

		cleanup();

		expect(row.settingEl.querySelector("span.hashi-ide-bridge-token")).toBeNull();
	});

	it("Copy writes the token and shows Copied! then Copy after 1500 ms", async () => {
		vi.useFakeTimers();
		const writeText = stubClipboard(async () => {});
		const { row, cleanup } = renderToken();
		const copy = buttonLabelled(row, "Copy");

		copy.click();
		await vi.advanceTimersByTimeAsync(0);

		expect(writeText).toHaveBeenCalledWith("token");
		expect(copy.textContent).toBe("Copied!");
		await vi.advanceTimersByTimeAsync(1499);
		expect(copy.textContent).toBe("Copied!");
		await vi.advanceTimersByTimeAsync(1);
		expect(copy.textContent).toBe("Copy");
		cleanup();
	});

	it("Copy failure shows a notice", async () => {
		stubClipboard(async () => {
			throw new Error("denied");
		});
		const { deps, row, cleanup } = renderToken();
		const copy = buttonLabelled(row, "Copy");

		copy.click();
		await vi.waitFor(() => {
			expect(deps.notice).toHaveBeenCalledWith("Failed to copy to clipboard");
		});
		expect(copy.textContent).toBe("Copy");
		cleanup();
	});

	it("Copy button keeps aria-live polite", () => {
		const { row, cleanup } = renderToken();
		expect(buttonLabelled(row, "Copy").getAttribute("aria-live")).toBe("polite");
		cleanup();
	});

	it("Regenerate opens a confirm modal with today's title and body", () => {
		const modalOf = spyConfirm();
		const { row, cleanup } = renderToken();

		buttonLabelled(row, "Regenerate").click();

		const text = modalOf().contentEl.textContent ?? "";
		expect(text).toContain("Regenerate token?");
		expect(text).toContain("Connected clients will be disconnected and must use the new token.");
		cleanup();
	});

	it("confirming Regenerate regenerates, notifies and refreshes", async () => {
		const modalOf = spyConfirm();
		const { deps, row, cleanup } = renderToken();

		buttonLabelled(row, "Regenerate").click();
		modalButton(modalOf(), "Confirm").click();

		await vi.waitFor(() => {
			expect(deps.refresh).toHaveBeenCalledTimes(1);
		});
		expect(deps.ideBridge.regenerateToken).toHaveBeenCalledTimes(1);
		expect(deps.notice).toHaveBeenCalledWith("IDE bridge token regenerated");
		cleanup();
	});

	it("cancelling Regenerate does nothing", async () => {
		const modalOf = spyConfirm();
		const { deps, row, cleanup } = renderToken();

		buttonLabelled(row, "Regenerate").click();
		modalButton(modalOf(), "Cancel").click();
		await Promise.resolve();

		expect(deps.ideBridge.regenerateToken).not.toHaveBeenCalled();
		expect(deps.notice).not.toHaveBeenCalled();
		expect(deps.refresh).not.toHaveBeenCalled();
		cleanup();
	});

	it("authToken cleanup clears a pending Copied! timer", async () => {
		vi.useFakeTimers();
		stubClipboard(async () => {});
		const clearTimeout = vi.spyOn(window, "clearTimeout");
		const { row, cleanup } = renderToken();
		const copy = buttonLabelled(row, "Copy");

		copy.click();
		await vi.advanceTimersByTimeAsync(0);
		expect(copy.textContent).toBe("Copied!");
		expect(vi.getTimerCount()).toBe(1);

		cleanup();

		expect(clearTimeout).toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(2000);
		expect(copy.textContent).toBe("Copied!");
	});

	it("a second Copy re-arms the reset timer", async () => {
		vi.useFakeTimers();
		stubClipboard(async () => {});
		const { row, cleanup } = renderToken();
		const copy = buttonLabelled(row, "Copy");

		copy.click();
		await vi.advanceTimersByTimeAsync(1000);
		copy.click();
		await vi.advanceTimersByTimeAsync(1000);

		expect(copy.textContent).toBe("Copied!");
		expect(vi.getTimerCount()).toBe(1);
		await vi.advanceTimersByTimeAsync(500);
		expect(copy.textContent).toBe("Copy");
		cleanup();
	});

	it("a copy resolving after cleanup arms no timer and changes nothing", async () => {
		vi.useFakeTimers();
		let resolveWrite: () => void = () => {};
		stubClipboard(
			() =>
				new Promise<void>((resolve) => {
					resolveWrite = resolve;
				}),
		);
		const { deps, row, cleanup } = renderToken();
		const copy = buttonLabelled(row, "Copy");

		copy.click();
		cleanup();
		resolveWrite();
		await vi.advanceTimersByTimeAsync(0);

		expect(vi.getTimerCount()).toBe(0);
		expect(copy.textContent).toBe("Copy");
		expect(deps.notice).not.toHaveBeenCalled();
	});

	it("a copy failing after cleanup shows no notice", async () => {
		let rejectWrite: (err: Error) => void = () => {};
		stubClipboard(
			() =>
				new Promise<void>((_resolve, reject) => {
					rejectWrite = reject;
				}),
		);
		const { deps, row, cleanup } = renderToken();

		buttonLabelled(row, "Copy").click();
		cleanup();
		rejectWrite(new Error("denied"));
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(deps.notice).not.toHaveBeenCalled();
	});

	it("a failed Regenerate logs the error and neither notifies nor refreshes", async () => {
		const modalOf = spyConfirm();
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		const deps = makeDeps();
		const failure = new Error("regenerate failed");
		vi.mocked(deps.ideBridge.regenerateToken).mockRejectedValue(failure);
		vi.mocked(deps.ideBridge.getToken).mockReturnValue("secret-token-123");
		const { row, cleanup } = renderToken(deps);

		buttonLabelled(row, "Regenerate").click();
		modalButton(modalOf(), "Confirm").click();

		await vi.waitFor(() => {
			expect(consoleError).toHaveBeenCalled();
		});
		expect(consoleError.mock.calls[0]).toContain(failure);
		expect(consoleError.mock.calls.flat().map(String).join(" ")).not.toContain("secret-token-123");
		expect(deps.notice).not.toHaveBeenCalled();
		expect(deps.refresh).not.toHaveBeenCalled();
		cleanup();
	});
});

describe("render row contract", () => {
	it("ideStatus and authToken return undefined or a cleanup function", () => {
		const rows = buildSettingsRows(makeDeps());
		for (const fn of [rows.ideStatus, rows.authToken]) {
			const result = render(fn, freshRow());
			expect(result === undefined || typeof result === "function").toBe(true);
			if (typeof result === "function") result();
		}
	});
});
