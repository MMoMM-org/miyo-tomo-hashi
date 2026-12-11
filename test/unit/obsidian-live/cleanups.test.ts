// @vitest-environment node
/**
 * Undo stack of the live harness (spec 008 T1.2, PRD F1 AC3): a check that fails
 * half-way is still undone, newest step first, and one failing undo step does not
 * stop the others.
 */
import { describe, expect, it } from "vitest";
import { CleanupStack, runScenario } from "../../obsidian-live/cleanups";

describe("CleanupStack", () => {
	it("runs the undo steps newest first and empties the stack", async () => {
		const stack = new CleanupStack();
		const order: string[] = [];
		stack.add(() => void order.push("first"));
		stack.add(async () => {
			await Promise.resolve();
			order.push("second");
		});
		stack.add(() => void order.push("third"));
		expect(stack.size).toBe(3);

		await expect(stack.drain()).resolves.toEqual([]);

		expect(order).toEqual(["third", "second", "first"]);
		expect(stack.size).toBe(0);
	});

	it("continues after a failing step and reports every failure", async () => {
		const stack = new CleanupStack();
		const order: string[] = [];
		stack.add(() => void order.push("first"));
		stack.add(() => {
			throw new Error("settings did not close");
		});
		stack.add(() => Promise.reject(new Error("file locked")));
		stack.add(() => void order.push("last"));

		const failures = await stack.drain();

		expect(order).toEqual(["last", "first"]);
		expect(failures).toEqual(["file locked", "settings did not close"]);
	});

	it("does not run a drained step again", async () => {
		const stack = new CleanupStack();
		let runs = 0;
		stack.add(() => void runs++);

		await stack.drain();
		await stack.drain();

		expect(runs).toBe(1);
	});
});

describe("runScenario", () => {
	it("captures and drains after a successful scenario", async () => {
		const stack = new CleanupStack();
		const order: string[] = [];
		stack.add(() => void order.push("undo"));

		const outcome = await runScenario(
			async () => void order.push("scenario"),
			async () => {
				order.push("capture");
				return ["a.png"];
			},
			stack,
		);

		expect(order).toEqual(["scenario", "capture", "undo"]);
		expect(outcome).toEqual({ error: null, cleanupErrors: [], files: ["a.png"] });
	});

	it("still captures and drains after a setup error, and never throws", async () => {
		const stack = new CleanupStack();
		stack.add(() => {
			throw new Error("undo failed");
		});

		const outcome = await runScenario(
			() => Promise.reject(new Error("setup failed")),
			() => Promise.reject(new Error("no window")),
			stack,
		);

		expect(outcome).toEqual({ error: "setup failed", cleanupErrors: ["undo failed"], files: [] });
	});

	it("reports a capture failure when the scenario itself succeeded", async () => {
		const outcome = await runScenario(
			() => Promise.resolve(),
			() => Promise.reject(new Error("no window")),
			new CleanupStack(),
		);

		expect(outcome.error).toBe("capture failed: no window");
	});
});
