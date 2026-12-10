// @vitest-environment node
// Ported from MMoMM-org/obsidian-manabi test/live-unit/emergency.test.ts (MIT). Changes: once-only
// cleanup across a signal followed by exit, removeTempDirSync against a real temp folder.
/**
 * Last-resort cleanup of the live harness (spec 008 T1.2, PRD F1 AC3): Ctrl-C or
 * an exiting worker must not orphan Obsidian or temp folders. A fake process is
 * injected, so no real signal handler is ever installed by these tests.
 */
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createEmergencyCleanup, removeTempDirSync, type ProcessLike } from "../../obsidian-live/emergency";

function fakeProcess() {
	const emitter = new EventEmitter();
	const raised: string[] = [];
	const proc: ProcessLike = {
		pid: 4242,
		on: (event, listener) => emitter.on(event, listener),
		off: (event, listener) => emitter.off(event, listener),
		kill: (pid, signal) => raised.push(`${pid}:${signal ?? ""}`),
	};
	const count = () => ["exit", "SIGINT", "SIGTERM"].reduce((n, e) => n + emitter.listenerCount(e), 0);
	return { proc, emitter, raised, count };
}

describe("createEmergencyCleanup", () => {
	it("on SIGINT kills each open launch, removes only its dirs and re-raises the signal", () => {
		const fake = fakeProcess();
		const removed: string[] = [];
		const killed: string[] = [];
		const cleanup = createEmergencyCleanup(fake.proc, (dir) => removed.push(dir));
		cleanup.register({ kill: () => killed.push("a"), dirs: ["/tmp/profile-a", "/tmp/vault-a"] });
		cleanup.register({ kill: () => killed.push("b"), dirs: ["/tmp/profile-b"] });

		fake.emitter.emit("SIGINT", "SIGINT");

		expect(killed).toEqual(["a", "b"]);
		expect(removed).toEqual(["/tmp/profile-a", "/tmp/vault-a", "/tmp/profile-b"]);
		expect(fake.raised).toEqual(["4242:SIGINT"]);
		expect(fake.count()).toBe(0);
	});

	it("cleans up on exit without re-raising", () => {
		const fake = fakeProcess();
		const removed: string[] = [];
		const cleanup = createEmergencyCleanup(fake.proc, (dir) => removed.push(dir));
		cleanup.register({ kill: () => undefined, dirs: ["/tmp/p"] });

		fake.emitter.emit("exit", 0);

		expect(removed).toEqual(["/tmp/p"]);
		expect(fake.raised).toEqual([]);
		expect(fake.count()).toBe(0);
	});

	it("cleans up only once when the signal is followed by exit", () => {
		const fake = fakeProcess();
		let kills = 0;
		const removed: string[] = [];
		const cleanup = createEmergencyCleanup(fake.proc, (dir) => removed.push(dir));
		cleanup.register({ kill: () => kills++, dirs: ["/tmp/p"] });

		fake.emitter.emit("SIGINT", "SIGINT");
		fake.emitter.emit("exit", 130);
		fake.emitter.emit("SIGINT", "SIGINT");

		expect(kills).toBe(1);
		expect(removed).toEqual(["/tmp/p"]);
		expect(fake.raised).toEqual(["4242:SIGINT"]);
	});

	it("installs listeners once and removes them when the last launch closes", () => {
		const fake = fakeProcess();
		const cleanup = createEmergencyCleanup(fake.proc, () => undefined);
		const closeA = cleanup.register({ kill: () => undefined, dirs: [] });
		const closeB = cleanup.register({ kill: () => undefined, dirs: [] });
		expect(fake.count()).toBe(3);
		expect(cleanup.listenerCount()).toBe(3);

		closeA();
		expect(fake.count()).toBe(3);
		closeB();
		expect(fake.count()).toBe(0);
		expect(cleanup.listenerCount()).toBe(0);

		for (let i = 0; i < 5; i++) cleanup.register({ kill: () => undefined, dirs: [] })();
		expect(fake.count()).toBe(0);
	});

	it("a closed launch is not touched by a later signal", () => {
		const fake = fakeProcess();
		const removed: string[] = [];
		const cleanup = createEmergencyCleanup(fake.proc, (dir) => removed.push(dir));
		cleanup.register({ kill: () => undefined, dirs: ["/tmp/closed"] })();
		cleanup.register({ kill: () => undefined, dirs: ["/tmp/open"] });

		fake.emitter.emit("SIGTERM", "SIGTERM");

		expect(removed).toEqual(["/tmp/open"]);
		expect(fake.raised).toEqual(["4242:SIGTERM"]);
	});

	it("keeps cleaning when a kill or a removal throws", () => {
		const fake = fakeProcess();
		const removed: string[] = [];
		const cleanup = createEmergencyCleanup(fake.proc, (dir) => {
			if (dir === "/tmp/locked") throw new Error("EBUSY");
			removed.push(dir);
		});
		cleanup.register({
			kill: () => {
				throw new Error("ESRCH");
			},
			dirs: ["/tmp/locked", "/tmp/next"],
		});

		fake.emitter.emit("SIGINT", "SIGINT");

		expect(removed).toEqual(["/tmp/next"]);
		expect(fake.raised).toEqual(["4242:SIGINT"]);
	});
});

describe("removeTempDirSync", () => {
	it("removes a folder with nested content and tolerates one that is already gone", () => {
		const root = mkdtempSync(path.join(tmpdir(), "hashi-emergency-"));
		mkdirSync(path.join(root, "vault", ".obsidian"), { recursive: true });
		writeFileSync(path.join(root, "vault", ".obsidian", "app.json"), "{}");

		removeTempDirSync(root);
		removeTempDirSync(root);

		expect(existsSync(root)).toBe(false);
	});
});
