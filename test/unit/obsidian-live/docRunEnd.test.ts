// @vitest-environment node
/**
 * Ending an executor run in a docs shot's undo step (spec 008 T4.3, docRunEnd.ts): the vault restore
 * must run whatever happened before it — a run that never finishes, a failing in-page step — or the
 * next shot starts on a changed vault (edited notes, extra run logs) and its image is silently wrong.
 */
import { describe, expect, it } from "vitest";
import { endRunThenRestore, type RunEndDeps, type RunStep } from "../../obsidian-live/docRunEnd";

/** Fake page: answers `steps` in order (the last one repeats); a step may be an Error to throw. */
function fakeRun(steps: ReadonlyArray<RunStep | Error>, overrides: Partial<RunEndDeps> = {}) {
	const calls: string[] = [];
	let clock = 0;
	let i = 0;
	const deps: RunEndDeps = {
		timeoutMs: 1_000,
		pollMs: 100,
		now: () => clock,
		sleep: (ms) => {
			clock += ms;
			return Promise.resolve();
		},
		step: () => {
			const next = steps[Math.min(i++, steps.length - 1)] as RunStep | Error;
			calls.push(next instanceof Error ? "step:throw" : `step:${next}`);
			return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
		},
		release: () => {
			calls.push("release");
			return Promise.resolve();
		},
		restore: () => {
			calls.push("restore");
			return Promise.resolve();
		},
		...overrides,
	};
	return { deps, calls };
}

describe("endRunThenRestore", () => {
	it("steps until two reads in a row say done, then restores the vault", async () => {
		const { deps, calls } = fakeRun(["running", "closing", "done", "running", "done", "done"]);
		await endRunThenRestore(deps);
		expect(calls).toEqual(["step:running", "step:closing", "step:done", "step:running", "step:done", "step:done", "restore"]);
	});

	it("restores the vault (after a last gate release) when the run never finishes, then rethrows the timeout", async () => {
		const { deps, calls } = fakeRun(["running"]);
		await expect(endRunThenRestore(deps)).rejects.toThrow(/did not finish within 1000 ms \(last step: running\)/);
		expect(calls.slice(-2)).toEqual(["release", "restore"]);
	});

	it("keeps stepping through failing in-page steps and still finishes the run", async () => {
		const { deps, calls } = fakeRun([new Error("Execution context was destroyed"), "closing", "done", "done"]);
		await endRunThenRestore(deps);
		expect(calls).toEqual(["step:throw", "step:closing", "step:done", "step:done", "restore"]);
	});

	it("names the last step error when only failing steps happened until the deadline, and restores", async () => {
		const { deps, calls } = fakeRun([new Error("target closed")]);
		await expect(endRunThenRestore(deps)).rejects.toThrow(/did not finish within 1000 ms[^]*last error: target closed/);
		expect(calls[calls.length - 1]).toBe("restore");
	});

	it("a failing gate release does not skip the restore, and the original error is the one thrown", async () => {
		const { deps, calls } = fakeRun(["running"], { release: () => Promise.reject(new Error("release broke")) });
		await expect(endRunThenRestore(deps)).rejects.toThrow(/did not finish/);
		expect(calls[calls.length - 1]).toBe("restore");
	});

	it("rethrows a restore failure when the run itself ended", async () => {
		const { deps } = fakeRun(["done"], { restore: () => Promise.reject(new Error("disk full")) });
		await expect(endRunThenRestore(deps)).rejects.toThrow("disk full");
	});

	it("reports both when the run did not end and the restore failed too, the run error first", async () => {
		const { deps } = fakeRun(["running"], { restore: () => Promise.reject(new Error("disk full")) });
		await expect(endRunThenRestore(deps)).rejects.toThrow(/^the executor run did not finish[^]*; the vault restore failed too: disk full$/);
	});
});
