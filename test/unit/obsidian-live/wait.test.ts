// @vitest-environment node
/**
 * Polling helper of the live harness (spec 008 T1.2): resolves with the first
 * truthy probe value, times out with a message naming what it waited for, and
 * stops at once when the probe throws.
 */
import { describe, expect, it } from "vitest";
import { until } from "../../obsidian-live/wait";

describe("until", () => {
	it("resolves with the first truthy probe value", async () => {
		let calls = 0;
		const value = await until(async () => (++calls >= 3 ? { ready: true } : null), {
			timeoutMs: 1_000,
			intervalMs: 1,
			what: "plugin ready",
		});

		expect(value).toEqual({ ready: true });
		expect(calls).toBe(3);
	});

	it("accepts a synchronous probe", async () => {
		await expect(until(() => 7, { timeoutMs: 100, what: "a number" })).resolves.toBe(7);
	});

	it("times out with a message naming what it waited for and the timeout", async () => {
		await expect(until(async () => false, { timeoutMs: 30, intervalMs: 5, what: "workspace layout ready" })).rejects.toThrow(
			"Timed out after 30 ms waiting for workspace layout ready",
		);
	});

	it("probes at least once even with a zero timeout", async () => {
		let calls = 0;
		await expect(until(() => (++calls, "done"), { timeoutMs: 0, what: "x" })).resolves.toBe("done");
		expect(calls).toBe(1);
	});

	it("stops at once when the probe throws", async () => {
		let calls = 0;
		const failure = until(
			() => {
				calls++;
				throw new Error("Obsidian exited");
			},
			{ timeoutMs: 1_000, intervalMs: 1, what: "x" },
		);

		await expect(failure).rejects.toThrow("Obsidian exited");
		expect(calls).toBe(1);
	});
});
