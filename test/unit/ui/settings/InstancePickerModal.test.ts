/**
 * Unit tests for InstancePickerModal — the Tomo instance picker opened by the
 * settings tab's Connect button (spec 001 Phase-4 T4.1). Moved verbatim out of
 * SettingsTab.test.ts when the tab became declarative (spec 007 T3.2).
 *
 * Approach: TomoConnection is stubbed at the test-double level — a small
 * object that satisfies the subset of the surface the modal calls
 * (openPicker, connect).
 */

import "obsidian";

import { App } from "obsidian";
import { describe, expect, it, vi } from "vitest";

import { ConnectionFailure } from "../../../../src/connection/docker";
import type { ConnectionState } from "../../../../src/connection/state";
import type { TomoConnection } from "../../../../src/connection/TomoConnection";
import type { TomoInstance } from "../../../../src/connection/types";
import { InstancePickerModal } from "../../../../src/settings/InstancePickerModal";

// --- factories ---------------------------------------------------------------

let _instCounter = 0;
const inst = (overrides: Partial<TomoInstance> = {}): TomoInstance => {
	_instCounter += 1;
	const seed = `abcdef${_instCounter.toString().padStart(6, "0")}`;
	const containerId = seed.padEnd(64, "0");
	return {
		containerId,
		shortId: containerId.slice(0, 12),
		name: "test-instance",
		startedAt: new Date("2026-04-28T11:55:00Z"),
		image: "miyo/tomo:0.7.0",
		...overrides,
	};
};

interface FakeConnection {
	state: ConnectionState;
	openPicker: ReturnType<typeof vi.fn>;
	connect: ReturnType<typeof vi.fn>;
	disconnect: ReturnType<typeof vi.fn>;
}

function makeConnection(
	overrides: Partial<FakeConnection> = {},
): FakeConnection {
	return {
		state: { kind: "disconnected" },
		openPicker: vi.fn<() => Promise<TomoInstance[]>>(async () => []),
		connect: vi.fn<(target: TomoInstance) => Promise<void>>(async () => {}),
		disconnect: vi.fn<() => Promise<void>>(async () => {}),
		...overrides,
	};
}

function asConnection(fake: FakeConnection): TomoConnection {
	// Test double: only the surface the modal actually touches is
	// implemented. The real class is heavier than the UI needs.
	return fake as unknown as TomoConnection;
}

// --- InstancePickerModal -----------------------------------------------------

describe("InstancePickerModal", () => {
	it("list element has aria-live='polite' + aria-atomic for AT announcements (H6)", async () => {
		// Pre-fix: loading→list / loading→empty / loading→error swaps
		// happened via listEl.empty() + new child append. SR users heard
		// modal title then silence — no signal for any of the 3 outcomes.
		const conn = makeConnection({
			openPicker: vi.fn<() => Promise<TomoInstance[]>>(async () => []),
		});
		const app = new App();
		const modal = new InstancePickerModal(app, asConnection(conn));
		await modal.onOpen();

		const listEl = modal.contentEl.querySelector(".hashi-instance-picker-list");
		expect(listEl?.getAttribute("aria-live")).toBe("polite");
		expect(listEl?.getAttribute("aria-atomic")).toBe("true");
	});

	it("renders 'Loading…' before openPicker resolves", async () => {
		let release: (value: TomoInstance[]) => void = () => {};
		const pending = new Promise<TomoInstance[]>((resolve) => {
			release = resolve;
		});
		const conn = makeConnection({
			openPicker: vi.fn<() => Promise<TomoInstance[]>>(async () => pending),
		});
		const app = new App();
		const modal = new InstancePickerModal(app, asConnection(conn));

		const opening = modal.onOpen();
		expect(modal.contentEl.textContent).toContain("Loading");

		release([]);
		await opening;
	});

	it("renders one row per instance with name + uptime", async () => {
		const a = inst({ name: "alpha" });
		const b = inst({ name: "beta" });
		const conn = makeConnection({
			openPicker: vi.fn<() => Promise<TomoInstance[]>>(async () => [a, b]),
		});
		const app = new App();
		const modal = new InstancePickerModal(app, asConnection(conn));

		await modal.onOpen();

		const rows = modal.contentEl.querySelectorAll(
			".hashi-instance-picker-row",
		);
		expect(rows.length).toBe(2);
		expect(rows[0]?.textContent).toContain("alpha");
		expect(rows[0]?.textContent).toMatch(/ago/);
		expect(rows[1]?.textContent).toContain("beta");
	});

	it("falls back to shortId when instance.name is null", async () => {
		const anon = inst({ name: null, shortId: "deadbeef0001" });
		const conn = makeConnection({
			openPicker: vi.fn<() => Promise<TomoInstance[]>>(async () => [anon]),
		});
		const app = new App();
		const modal = new InstancePickerModal(app, asConnection(conn));

		await modal.onOpen();
		const row = modal.contentEl.querySelector(".hashi-instance-picker-row");
		expect(row?.textContent).toContain("deadbeef0001");
	});

	it("clicking a row calls connection.connect(instance) and closes modal", async () => {
		const target = inst({ name: "delta" });
		const conn = makeConnection({
			openPicker: vi.fn<() => Promise<TomoInstance[]>>(async () => [target]),
		});
		const app = new App();
		const modal = new InstancePickerModal(app, asConnection(conn));
		const closeSpy = vi.spyOn(modal, "close");

		await modal.onOpen();
		const row = modal.contentEl.querySelector(
			".hashi-instance-picker-row",
		) as HTMLButtonElement | null;
		row?.click();

		// `await` to let the async click handler resolve connection.connect
		await Promise.resolve();
		await Promise.resolve();

		expect(conn.connect).toHaveBeenCalledWith(target);
		expect(closeSpy).toHaveBeenCalledTimes(1);
	});

	it("renders empty-state message when picker returns []", async () => {
		const conn = makeConnection({
			openPicker: vi.fn<() => Promise<TomoInstance[]>>(async () => []),
		});
		const app = new App();
		const modal = new InstancePickerModal(app, asConnection(conn));

		await modal.onOpen();

		const empty = modal.contentEl.querySelector(
			".hashi-instance-picker-empty",
		);
		expect(empty).not.toBeNull();
		expect(empty?.textContent).toContain("No Tomo instance");
	});

	it("renders error inline when openPicker rejects with ConnectionFailure", async () => {
		const conn = makeConnection({
			openPicker: vi.fn<() => Promise<TomoInstance[]>>(async () => {
				throw new ConnectionFailure({
					code: "daemon-unreachable",
					detail: "Docker socket is not reachable.",
				});
			}),
		});
		const app = new App();
		const modal = new InstancePickerModal(app, asConnection(conn));

		await modal.onOpen();

		const err = modal.contentEl.querySelector(
			".hashi-instance-picker-error",
		);
		expect(err).not.toBeNull();
		expect(err?.textContent).toContain("Docker socket is not reachable");
	});
});
