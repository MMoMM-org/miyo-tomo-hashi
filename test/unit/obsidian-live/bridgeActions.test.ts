// @vitest-environment node
/**
 * Driver-level helpers of the connection and IDE bridge checks (spec 008 T3.4,
 * bridgeActions.ts; 007 6.2, 7.1–7.9, ADR-8): the bridge is turned off again
 * after the check, stand-ins are stopped after it, and a dialog is dismissed
 * with Escape in the window that shows it.
 */
import { describe, expect, it } from "vitest";
import { connectStandIn, dismissModal, holdPortFor, startBridge, type BridgeSession, type ModalDriver } from "../../obsidian-live/bridgeActions";
import type { OnTestFinished } from "../../obsidian-live/checkHooks";
import type { ConsoleEntry } from "../../obsidian-live/consoleTap";
import type { ModalState } from "../../obsidian-live/page";
import type { BridgeClient } from "../../obsidian-live/standins";
import { fakeCdp } from "./fakeCdp";

/** Collects onTestFinished handlers; `run()` runs them like vitest's default stack order (last first). */
function finished() {
	const handlers: (() => Promise<void>)[] = [];
	const onFinished: OnTestFinished = (fn) => void handlers.push(fn);
	return {
		onFinished,
		handlers,
		run: async () => {
			for (const fn of handlers.slice().reverse()) await fn();
		},
	};
}

function bridgeSession(raised: ConsoleEntry[] = []) {
	const calls: string[] = [];
	const entries: ConsoleEntry[] = [];
	const s: BridgeSession = {
		console: {
			mark: () => entries.length,
			collect: async () => void entries.push(...raised.splice(0)),
			since: (m) => entries.slice(m),
		},
		driver: {
			openSettings: async () => (calls.push("open"), { open: true, tab: "hashi", mainDocument: true, via: "x" }) as never,
			closeSettings: async () => void calls.push("close"),
			setToggle: async (name: string, on: boolean) => (calls.push(`toggle ${name} ${on}`), {}) as never,
			untilSettingDesc: async (name: string, expected: string | RegExp) => (calls.push(`desc ${name} ${String(expected)}`), {}) as never,
		},
	};
	return { s, calls };
}

describe("startBridge", () => {
	it("turns Enable on and waits for the running status on the given port with no clients", async () => {
		const { s, calls } = bridgeSession();
		const f = finished();
		await startBridge(s, 40123, f.onFinished);
		expect(calls).toEqual(["toggle Enable true", "desc Status Running on 127.0.0.1:40123 — 0 client(s)"]);
	});

	it("registers turning the bridge off BEFORE starting it, so a failed start is undone too", async () => {
		const { s, calls } = bridgeSession();
		const f = finished();
		s.driver.setToggle = async () => {
			throw new Error("no toggle");
		};
		await expect(startBridge(s, 40123, f.onFinished)).rejects.toThrow(/no toggle/);
		expect(f.handlers).toHaveLength(1);
		s.driver.setToggle = async (name: string, on: boolean) => (calls.push(`toggle ${name} ${on}`), {}) as never;
		await f.run();
		expect(calls).toEqual(["open", "toggle Enable false", "desc Status Stopped", "close"]);
	});

	it("fails the check when turning the bridge off logs a console error", async () => {
		const { s } = bridgeSession([{ window: "main", kind: "error", text: "stop failed", at: 0 }]);
		const f = finished();
		await startBridge(s, 40123, f.onFinished);
		await expect(f.run()).rejects.toThrow(/turning the bridge off[\s\S]*stop failed/);
	});
});

const fakeClient = (connected: boolean, log: string[]): BridgeClient => ({
	connected,
	pingsAnswered: 0,
	close: async () => void log.push("close"),
});

describe("connectStandIn", () => {
	it("connects with the token and closes the client once the check finished", async () => {
		const log: string[] = [];
		const f = finished();
		const client = await connectStandIn(40123, "hashi_t", f.onFinished, async (port, token) => (log.push(`connect ${port} ${token}`), fakeClient(true, log)));
		expect(client.connected).toBe(true);
		expect(log).toEqual(["connect 40123 hashi_t"]);
		await f.run();
		expect(log).toEqual(["connect 40123 hashi_t", "close"]);
	});

	it("throws when the bridge refused the stand-in, and still closes it", async () => {
		const log: string[] = [];
		const f = finished();
		await expect(connectStandIn(40123, "bad", f.onFinished, async () => fakeClient(false, log))).rejects.toThrow(/127\.0\.0\.1:40123/);
		await f.run();
		expect(log).toEqual(["close"]);
	});
});

describe("holdPortFor", () => {
	it("occupies the port and releases it once the check finished", async () => {
		const log: string[] = [];
		const f = finished();
		await holdPortFor(40123, f.onFinished, async (port) => (log.push(`hold ${port}`), { release: async () => void log.push("release") }));
		expect(log).toEqual(["hold 40123"]);
		await f.run();
		expect(log).toEqual(["hold 40123", "release"]);
	});

	it("registers nothing when the port cannot be held", async () => {
		const f = finished();
		await expect(holdPortFor(40123, f.onFinished, async () => Promise.reject(new Error("EADDRINUSE")))).rejects.toThrow(/EADDRINUSE/);
		expect(f.handlers).toEqual([]);
	});
});

const modal = (title: string, mainDocument: boolean): ModalState => ({ kind: "modal", title, text: "", items: [], selected: null, hints: [], buttons: [], input: null, mainDocument });

function modalDriver(states: ModalState[][], settingsWindow: boolean) {
	const main = fakeCdp("main");
	const settings = fakeCdp("settings");
	let read = 0;
	const d: ModalDriver = {
		main,
		lookup: { settings: async () => (settingsWindow ? settings : null), release: () => undefined },
		modals: async () => states[Math.min(read++, states.length - 1)] ?? [],
		untilModal: async (title) => {
			const m = (states[0] ?? []).find((x) => x.title === title);
			if (m === undefined) throw new Error(`no dialog ${String(title)}`);
			return m;
		},
		until: async (probe, accept, what) => {
			for (let i = 0; i < 5; i++) {
				const v = await probe();
				if (accept(v)) return v;
			}
			throw new Error(`timed out: ${what}`);
		},
	};
	return { d, main, settings };
}

describe("dismissModal", () => {
	it("presses Escape in the settings window that shows the dialog and waits until it is gone", async () => {
		const { d, main, settings } = modalDriver([[modal("Tomo instance", false)], [modal("Tomo instance", false)], []], true);
		await dismissModal(d, "Tomo instance");
		const keys = settings.commands("Input.dispatchKeyEvent") as { key?: string }[];
		expect(keys.map((k) => k.key)).toContain("Escape");
		expect(main.commands("Input.dispatchKeyEvent")).toEqual([]);
	});

	it("presses Escape in the main window for a dialog in the main document", async () => {
		const { d, main } = modalDriver([[modal("Tomo instance", true)], []], false);
		await dismissModal(d, "Tomo instance");
		expect((main.commands("Input.dispatchKeyEvent") as { key?: string }[]).map((k) => k.key)).toContain("Escape");
	});

	it("fails naming the dialog when Escape did not close it", async () => {
		const { d } = modalDriver([[modal("Tomo instance", true)]], false);
		await expect(dismissModal(d, "Tomo instance")).rejects.toThrow(/"Tomo instance" dialog to close/);
	});
});
