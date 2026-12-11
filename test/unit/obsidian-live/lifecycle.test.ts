// @vitest-environment node
/**
 * Launch lifecycle decisions of the live harness (spec 008 T2.3, lifecycle.ts):
 * the quit ladder (SIGTERM → 10 s → SIGKILL), the restart order, the version
 * gate applied to the user agent, and the readiness-timeout message carrying
 * the diagnose state.
 */
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { appVersionFrom, gateVersion, hasExited, readinessFailure, restartSequence, stopProcess, TIMEOUTS, type ChildLike } from "../../obsidian-live/lifecycle";

/** A child process that exits on the signals listed in `exitsOn`. */
/** `spawned: false` = a failed spawn (ENOENT/EACCES): no pid. */
function fakeChild(exitsOn: readonly string[], running = true, spawned = true) {
	const events = new EventEmitter();
	const signals: string[] = [];
	const child: ChildLike & { signals: string[] } = {
		signals,
		pid: spawned ? 4242 : undefined,
		exitCode: running ? null : 0,
		signalCode: null,
		kill(signal) {
			signals.push(String(signal));
			if (exitsOn.includes(String(signal))) {
				child.signalCode = String(signal);
				queueMicrotask(() => events.emit("exit"));
			}
			return true;
		},
		once(event, cb) {
			events.once(event, cb);
			return child;
		},
	};
	return child;
}

describe("stopProcess", () => {
	it("sends SIGTERM first and stops there when Obsidian quits", async () => {
		const child = fakeChild(["SIGTERM"]);
		expect(await stopProcess(child, { quitMs: 50, killMs: 50 })).toBe("terminated");
		expect(child.signals).toEqual(["SIGTERM"]);
	});

	it("escalates to SIGKILL only after the quit timeout", async () => {
		vi.useFakeTimers();
		try {
			const child = fakeChild(["SIGKILL"]);
			const stopped = stopProcess(child, { quitMs: 10_000, killMs: 5_000 });
			await vi.advanceTimersByTimeAsync(9_999);
			expect(child.signals).toEqual(["SIGTERM"]);
			await vi.advanceTimersByTimeAsync(1);
			expect(await stopped).toBe("killed");
			expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("reports a process that survives SIGKILL", async () => {
		expect(await stopProcess(fakeChild([]), { quitMs: 5, killMs: 5 })).toBe("unkillable");
	});

	it("does nothing for a process that already exited", async () => {
		const child = fakeChild([], false);
		expect(await stopProcess(child)).toBe("not-running");
		expect(child.signals).toEqual([]);
	});

	it("treats a child that never spawned (ENOENT/EACCES: no pid, never exits) as not running", async () => {
		vi.useFakeTimers();
		try {
			const child = fakeChild(["SIGTERM", "SIGKILL"], true, false);
			const stopped = stopProcess(child, { quitMs: 10_000, killMs: 5_000 });
			// Resolves without any timer running down: no 10 s wait, no SIGKILL, no "unkillable".
			await vi.advanceTimersByTimeAsync(0);
			expect(await stopped).toBe("not-running");
			expect(child.signals).toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("defaults to the SDD ladder: 10 s quit", () => {
		expect(TIMEOUTS.quit).toBe(10_000);
	});
});

describe("hasExited", () => {
	it("is false for a spawned, running child", () => {
		expect(hasExited(fakeChild([]))).toBe(false);
	});

	it("is true once the child exited or was killed by a signal", () => {
		expect(hasExited(fakeChild([], false))).toBe(true);
		const killed = fakeChild([]);
		killed.signalCode = "SIGKILL";
		expect(hasExited(killed)).toBe(true);
	});

	it("is true for a child that never spawned (pid undefined, exit/signal code still null)", () => {
		expect(hasExited(fakeChild([], true, false))).toBe(true);
	});
});

describe("restartSequence", () => {
	it("quits, detaches, drops the old profile, rewrites files, then relaunches — in that order", async () => {
		const order: string[] = [];
		const step = (name: string) => async () => void order.push(name);
		await restartSequence({ stop: step("stop"), detach: step("detach"), dropProfile: step("dropProfile"), mutate: step("mutate"), start: step("start") });
		expect(order).toEqual(["stop", "detach", "dropProfile", "mutate", "start"]);
	});

	it("does not relaunch when rewriting the files fails", async () => {
		const start = vi.fn<() => Promise<void>>(async () => undefined);
		const noop = async () => undefined;
		await expect(
			restartSequence({ stop: noop, detach: noop, dropProfile: noop, mutate: async () => Promise.reject(new Error("disk full")), start }),
		).rejects.toThrow(/disk full/);
		expect(start).not.toHaveBeenCalled();
	});
});

describe("appVersionFrom / gateVersion", () => {
	const UA = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 obsidian/1.15.2 Chrome/138.0 Electron/37.1.0 Safari/537.36";
	const bin = "/Applications/Obsidian.app/Contents/MacOS/Obsidian";

	it("reads the version from the user agent", () => {
		expect(appVersionFrom(UA)).toBe("1.15.2");
		expect(appVersionFrom("Chrome/138")).toBe("unknown");
	});

	it("passes a usable version through", () => {
		expect(gateVersion({ userAgent: UA, minAppVersion: "1.14.4", bin })).toBe("1.15.2");
	});

	it("aborts below minAppVersion, naming both versions and the installer", () => {
		expect(() => gateVersion({ userAgent: UA.replace("1.15.2", "1.13.0"), minAppVersion: "1.14.4", bin })).toThrow(/1\.13\.0.*1\.14\.4[\s\S]*installer: \/Applications/);
	});

	it("aborts when the asar was ignored (runs the installer's version instead)", () => {
		expect(() => gateVersion({ userAgent: UA, minAppVersion: "1.14.4", asar: "/c/obsidian-1.16.0.asar", bin })).toThrow(/Expected Obsidian 1\.16\.0.*runs 1\.15\.2/);
	});

	it("aborts when the version cannot be read", () => {
		expect(() => gateVersion({ userAgent: "Chrome/138", minAppVersion: "1.14.4", bin })).toThrow(/Could not read/);
	});
});

describe("readinessFailure", () => {
	it("names what timed out, the diagnose state, the evidence folder and the Obsidian log", () => {
		const text = readinessFailure({
			error: new Error("Timed out after 30000 ms waiting for plugin"),
			state: { layoutReady: true, pluginsEnabled: true, loaded: ["other"] },
			logFile: "/out/obsidian-bridge-1.log",
			evidenceDir: "/out/failures/launch-bridge",
		});
		expect(text).toContain("Timed out after 30000 ms waiting for plugin");
		expect(text).toContain('"loaded":["other"]');
		expect(text).toContain("/out/failures/launch-bridge");
		expect(text).toContain("/out/obsidian-bridge-1.log");
	});

	it("still reports when no evidence could be written", () => {
		expect(readinessFailure({ error: "boom", state: "(no answer)", logFile: "/l" })).toMatch(/boom[\s\S]*no evidence/);
	});
});
