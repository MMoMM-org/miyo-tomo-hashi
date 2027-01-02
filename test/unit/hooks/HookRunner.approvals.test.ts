/**
 * HookRunner — "Always enable" kept across restarts, and the policy read on every
 * run (issue #266).
 *
 * Why this file exists: an approval given in the disclosure dialog used to live in
 * memory only, so with the policy "Ask" every restart asked again; and the policy
 * itself was read once when the plugin loaded. These tests prove both directions:
 * a kept approval lets the hook run without asking (a new HookRunner stands for a
 * restart), and a changed hook file, a "Disable" or a switched policy takes it away.
 */
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";

import {
	HookRunner,
	type HookApprovals,
	type HookFingerprint,
	type HookKey,
	type HookLoader,
	type HookPolicy,
} from "../../../src/hooks/HookRunner.js";
import type { HookLogger } from "../../../src/hooks/HookContext.js";
import type { Action } from "../../../src/schema/types.js";

const requireFn = createRequire(import.meta.url);
const fixturesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../fixtures/hooks");
const HOOK = path.join(fixturesDir, "after-move_note-returns-info.cjs");
const KEY: HookKey = "after-move_note";
const fakeApp = { vault: { adapter: {} } } as unknown as App;
const logger: HookLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };

const moveNote: Action = { action: "move_note", id: "a2", source: "inbox/note.md", destination: "notes/note.md", title: "Note" };

/** A loader for the one hook, whose file can be changed between runs. */
function loaderWith(fingerprint: { current: HookFingerprint }): HookLoader {
	return {
		resolve: (key) => (key === KEY ? { absolutePath: HOOK, duplicates: [], fingerprint: { ...fingerprint.current } } : null),
	};
}

/** Kept approvals, as the plugin keeps them in its settings. */
function approvalStore(initial: Partial<Record<HookKey, HookFingerprint>> = {}): HookApprovals & { saved: Partial<Record<HookKey, HookFingerprint>> } {
	const saved: Partial<Record<HookKey, HookFingerprint>> = { ...initial };
	return {
		saved,
		get: (key) => saved[key],
		set: vi.fn(async (key: HookKey, fingerprint: HookFingerprint) => {
			saved[key] = fingerprint;
		}),
		delete: vi.fn(async (key: HookKey) => {
			delete saved[key];
		}),
	};
}

function runner(options: { policy: HookPolicy | (() => HookPolicy); approvals?: HookApprovals; ask: ReturnType<typeof vi.fn> }, fingerprint: { current: HookFingerprint }): HookRunner {
	return new HookRunner(fakeApp, loaderWith(fingerprint), logger, {
		policy: options.policy,
		approvals: options.approvals,
		askCallback: options.ask as never,
		requireFn,
	});
}

async function runOnce(hooks: HookRunner) {
	await hooks.preApprove(["move_note"]);
	return hooks.run("after", moveNote);
}

describe("HookRunner — Always enable is kept across restarts", () => {
	it("keeps the approval with the file's fingerprint", async () => {
		const fingerprint = { current: { size: 100, mtimeMs: 1000 } };
		const approvals = approvalStore();
		const ask = vi.fn().mockResolvedValue("enable-always");

		const outcome = await runOnce(runner({ policy: "ask", approvals, ask }, fingerprint));

		expect(outcome.kind).toBe("messages");
		expect(approvals.saved).toEqual({ [KEY]: { size: 100, mtimeMs: 1000 } });
	});

	it("after a restart the kept approval runs the hook without asking", async () => {
		const fingerprint = { current: { size: 100, mtimeMs: 1000 } };
		const approvals = approvalStore({ [KEY]: { size: 100, mtimeMs: 1000 } });
		const ask = vi.fn().mockResolvedValue("disable");

		const outcome = await runOnce(runner({ policy: "ask", approvals, ask }, fingerprint));

		expect(ask).not.toHaveBeenCalled();
		expect(outcome.kind).toBe("messages");
	});

	it("asks again when the hook file changed since the approval, and keeps the new one", async () => {
		const fingerprint = { current: { size: 200, mtimeMs: 2000 } };
		const approvals = approvalStore({ [KEY]: { size: 100, mtimeMs: 1000 } });
		const ask = vi.fn().mockResolvedValue("enable-always");

		await runOnce(runner({ policy: "ask", approvals, ask }, fingerprint));

		expect(ask).toHaveBeenCalledTimes(1);
		expect(approvals.saved).toEqual({ [KEY]: { size: 200, mtimeMs: 2000 } });
	});

	it("Disable on a changed file removes the kept approval, and the hook does not run", async () => {
		const fingerprint = { current: { size: 200, mtimeMs: 2000 } };
		const approvals = approvalStore({ [KEY]: { size: 100, mtimeMs: 1000 } });
		const ask = vi.fn().mockResolvedValue("disable");

		const outcome = await runOnce(runner({ policy: "ask", approvals, ask }, fingerprint));

		expect(outcome.kind).toBe("ok");
		expect(approvals.saved).toEqual({});
	});

	it("Enable once runs the hook but keeps nothing", async () => {
		const fingerprint = { current: { size: 100, mtimeMs: 1000 } };
		const approvals = approvalStore();
		const ask = vi.fn().mockResolvedValue("enable-once");

		const outcome = await runOnce(runner({ policy: "ask", approvals, ask }, fingerprint));

		expect(outcome.kind).toBe("messages");
		expect(approvals.saved).toEqual({});
	});

	it("a kept approval does not count when the policy is Disabled", async () => {
		const fingerprint = { current: { size: 100, mtimeMs: 1000 } };
		const approvals = approvalStore({ [KEY]: { size: 100, mtimeMs: 1000 } });
		const ask = vi.fn();

		const outcome = await runOnce(runner({ policy: "disabled", approvals, ask }, fingerprint));

		expect(outcome.kind).toBe("ok");
		expect(ask).not.toHaveBeenCalled();
	});
});

describe("HookRunner — the policy is read on every run (#266)", () => {
	it("a switch from Enabled to Disabled stops the next run's hook without a reload", async () => {
		const fingerprint = { current: { size: 100, mtimeMs: 1000 } };
		let policy: HookPolicy = "enabled";
		const hooks = runner({ policy: () => policy, ask: vi.fn() }, fingerprint);

		expect((await runOnce(hooks)).kind).toBe("messages");
		policy = "disabled";
		expect((await runOnce(hooks)).kind).toBe("ok");
	});

	it("a switch from Enabled to Ask asks on the next run", async () => {
		const fingerprint = { current: { size: 100, mtimeMs: 1000 } };
		let policy: HookPolicy = "enabled";
		const ask = vi.fn().mockResolvedValue("disable");
		const hooks = runner({ policy: () => policy, ask }, fingerprint);

		await runOnce(hooks);
		expect(ask).not.toHaveBeenCalled();
		policy = "ask";
		expect((await runOnce(hooks)).kind).toBe("ok");
		expect(ask).toHaveBeenCalledTimes(1);
	});
});
