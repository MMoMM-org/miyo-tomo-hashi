// @vitest-environment node
/**
 * In-page probes of the live self-test (spec 008 T2.4, SDD ADR-11, Implementation
 * Gotchas): the "no Docker contact" precondition (Hashi's dial is Node `http` on
 * a socket, invisible to CDP) and the executor's time source (the frozen clock of
 * the docs run, ADR-9, needs it to read time through Date or performance).
 * Evaluated here against a fake `app` on globalThis, as CDP evaluates them in the
 * Obsidian window.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
	executorClockSnippet,
	hashiPreconditionSnippet,
	type ExecutorClockProbe,
	type HashiPrecondition,
} from "../../obsidian-live/discoveryProbes";

type Global = typeof globalThis & { app?: unknown };
const g = globalThis as Global;
const run = <T>(expression: string): T => JSON.parse(JSON.stringify((0, eval)(expression))) as T;

const RealDate = Date;
const realNow = performance.now.bind(performance);

function withPlugin(plugin: unknown): void {
	g.app = { vault: { adapter: { basePath: "/tmp/hashi-live-vault-1" } }, plugins: { plugins: { "miyo-tomo-hashi": plugin } } };
}

afterEach(() => {
	delete g.app;
});

describe("hashiPreconditionSnippet", () => {
	it("reads chosenInstanceName and the connection state of the loaded plugin", () => {
		withPlugin({ settings: { chosenInstanceName: null }, connection: { state: { kind: "disconnected" } } });
		expect(run<HashiPrecondition>(hashiPreconditionSnippet())).toEqual({
			loaded: true,
			hasSettings: true,
			chosenInstanceName: null,
			connection: "disconnected",
			connectionReason: null,
			vaultPath: "/tmp/hashi-live-vault-1",
		});
	});

	it("reports a remembered instance and a connection attempt, so the self-test can fail on them", () => {
		withPlugin({ settings: { chosenInstanceName: "tomo-1" }, connection: { state: { kind: "attaching", target: {} } } });
		expect(run<HashiPrecondition>(hashiPreconditionSnippet())).toMatchObject({ chosenInstanceName: "tomo-1", connection: "attaching" });
	});

	it("names a failed attach's reason code", () => {
		withPlugin({ settings: { chosenInstanceName: null }, connection: { state: { kind: "disconnected", reason: { code: "daemon-unreachable" } } } });
		expect(run<HashiPrecondition>(hashiPreconditionSnippet())).toMatchObject({ connection: "disconnected", connectionReason: "daemon-unreachable" });
	});

	it("tolerates a missing plugin or app", () => {
		withPlugin(undefined);
		expect(run<HashiPrecondition>(hashiPreconditionSnippet())).toMatchObject({ loaded: false, hasSettings: false, connection: null });
		delete g.app;
		expect(run<HashiPrecondition>(hashiPreconditionSnippet())).toMatchObject({ loaded: false, vaultPath: null });
	});
});

describe("executorClockSnippet", () => {
	const clockOf = (now: () => Date) => withPlugin({ executor: { clock: { now } } });

	it("detects an executor that reads time through Date and restores Date afterwards", () => {
		clockOf(() => new Date());
		expect(run<ExecutorClockProbe>(executorClockSnippet())).toMatchObject({ source: "Date" });
		expect(Date).toBe(RealDate);
		expect(Math.abs(Date.now() - new RealDate().getTime())).toBeLessThan(1000);
	});

	it("detects an executor that reads time through performance and restores it", () => {
		clockOf(() => new Date(performance.timeOrigin + performance.now()));
		expect(run<ExecutorClockProbe>(executorClockSnippet())).toMatchObject({ source: "performance" });
		expect(performance.now()).toBeGreaterThan(0);
		expect(Math.abs(performance.now() - realNow())).toBeLessThan(1000);
	});

	it("reports another source when neither shim moves the clock", () => {
		const fixed = new Date(1_700_000_000_000);
		clockOf(() => fixed);
		expect(run<ExecutorClockProbe>(executorClockSnippet())).toMatchObject({ source: "other" });
	});

	it("reports unknown with a reason when the executor clock is unreachable or throws", () => {
		withPlugin({});
		expect(run<ExecutorClockProbe>(executorClockSnippet())).toMatchObject({ source: "unknown", reason: "executor.clock.now not reachable" });
		clockOf(() => {
			throw new Error("tick");
		});
		expect(run<ExecutorClockProbe>(executorClockSnippet())).toMatchObject({ source: "unknown", reason: "tick" });
		expect(Date).toBe(RealDate);
	});

	it("restores performance.now when the clock throws during the performance read", () => {
		const ownBefore = Object.prototype.hasOwnProperty.call(performance, "now");
		let calls = 0;
		clockOf(() => {
			calls += 1;
			if (calls === 1) return new RealDate(1_700_000_000_000); // the Date read: not frozen, so the probe moves on
			throw new Error("tock");
		});
		expect(run<ExecutorClockProbe>(executorClockSnippet())).toMatchObject({ source: "unknown", reason: "tock" });
		expect(calls).toBe(2);
		expect(Object.prototype.hasOwnProperty.call(performance, "now")).toBe(ownBefore);
		expect(Math.abs(performance.now() - realNow())).toBeLessThan(1000);
	});
});
