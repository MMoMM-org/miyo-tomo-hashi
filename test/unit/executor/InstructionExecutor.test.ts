/**
 * T4.5 — InstructionExecutor + executionStore tests (RED phase)
 *
 * Scenarios:
 *   1. Single-file invocation runs the right action set and writes applied:true per success
 *   2. Batch invocation merges across files in alphabetical order
 *   3. Single-run lock: second execute() while running → rejects fast with right message
 *   4. Halt-on-dependency: create_moc I03 fails → link_to_moc depending on I03 = skipped-dependency; others run
 *   5. Halt-on-independent-failure does NOT propagate
 *   6. Cancellation: cancel() between actions → in-flight commits; remaining = skipped-cancelled
 *   7. Validation-only failure for a file in batch: that file skipped; others proceed
 *   8. Run log written before lock release
 *   9. Pre-hook throw → action skipped, applied stays false
 *  10. Post-hook throw → action committed (applied:true), hook failure logged separately
 *  11. Mode silent → no proceed() required; executionStore still updates
 *  12. executionStore transitions traced (normal confirm-mode: idle→preparing→previewing→running→summary)
 *  12b. executionStore validation-failed branch: idle→preparing→validation-failed→idle
 *
 * [ref: PRD/F1, F3, F4, F5, F6, F7, F8; SDD/InstructionExecutor Service Surface; SDD/Runtime View]
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Mock } from "vitest";

import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { InstructionExecutor } from "../../../src/executor/InstructionExecutor.js";
import { executionStore, selectKind, selectProgress } from "../../../src/executor/executionStore.js";
import { Store } from "../../../src/util/store.js";
import type { ActionOutcome, RunState, Clock, ValidationOutcome } from "../../../src/executor/state.js";
import type { InstructionSet, Action } from "../../../src/schema/types.js";
import { DEFAULT_SETTINGS, type PluginSettings } from "../../../src/types/index.js";
import type { HookOutcome } from "../../../src/hooks/HookRunner.js";
import {
	PERMANENT_DELETE_WARNING,
	type PermanentDeleteWarningDeps,
} from "../../../src/executor/permanentDeleteWarning.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const FIXED_DATE = new Date("2026-04-29T10:00:00");
const INBOX = "tomo-inbox";

const fixedClock: Clock = { now: () => FIXED_DATE };

const defaultSettings: PluginSettings = {
	chosenInstanceName: null,
	containerComponent: "tomo",
	zoomLevel: 1,
	tomoInboxFolder: INBOX,
	executionMode: "silent",
	runLogRetention: "always",
	hooksDir: ".tomo-hashi/hooks",
	hooksPolicy: "enabled",
	hookApprovals: {},
	debugLogging: false,
	permanentDeleteWarningShown: false,
	cleanupAfterFullApply: false,
	ideBridgeEnabled: false,
	ideBridgePort: 23027,
	ideBridgeAuthToken: "",
	suggestionsTemplateFolder: "",
	suggestionsLocationFolders: [],
	suggestionsTagFilters: [],
};

function makeSettings(overrides?: Partial<PluginSettings>): PluginSettings {
	return { ...defaultSettings, ...overrides };
}

function makeOkValidator(set: InstructionSet): { validate: (raw: unknown) => ValidationOutcome } {
	return { validate: (_raw: unknown): ValidationOutcome => ({ ok: true, data: set }) };
}

function makeFailValidator(message: string): { validate: (raw: unknown) => ValidationOutcome } {
	return { validate: (_raw: unknown): ValidationOutcome => ({ ok: false, message }) };
}

function makeHookRunner(
	outcome: HookOutcome = { kind: "ok" },
): { run: Mock; preApprove: Mock } {
	return {
		run: vi.fn().mockResolvedValue(outcome),
		preApprove: vi.fn().mockResolvedValue(undefined),
	};
}

function makeInstructionSet(actions: Action[]): InstructionSet {
	return {
		schema_version: "3",
		type: "tomo-instructions",
		generated: "2026-04-29T10:00:00Z",
		profile: null,
		actions,
	};
}

function makeCreateMoc(id: string, destination: string, applied?: boolean): Action {
	return {
		action: "create_moc",
		id,
		source: `inbox/note-${id}.md`,
		destination,
		title: `MOC ${id}`,
		...(applied !== undefined ? { applied } : {}),
	};
}

function makeMoveNote(id: string, source: string, destination: string, applied?: boolean): Action {
	return {
		action: "move_note",
		id,
		source,
		destination,
		title: `Note ${id}`,
		...(applied !== undefined ? { applied } : {}),
	};
}

function makeLinkToMoc(id: string, targetMoc: string, targetMocPath: string, applied?: boolean): Action {
	return {
		action: "link_to_moc",
		id,
		target_moc: targetMoc,
		line_to_add: `- [[note-${id}]]`,
		target_moc_path: targetMocPath,
		anchor: { type: "callout", value: "[!blocks] Key Concepts" },
		placement: "inside",
		...(applied !== undefined ? { applied } : {}),
	};
}

function makeAddRelationship(
	id: string,
	targetMocPath: string,
	marker: string,
	line: string,
	applied?: boolean,
): Action {
	return {
		action: "add_relationship",
		id,
		target_moc_path: targetMocPath,
		marker,
		line,
		...(applied !== undefined ? { applied } : {}),
	};
}

function makeDeleteSource(
	id: string,
	sourcePath: string,
	applied?: boolean,
	dependsOn: readonly string[] = [],
): Action {
	return {
		action: "delete_source",
		id,
		source_path: sourcePath,
		reason: "user approved deletion in Tomo review",
		depends_on: dependsOn,
		...(applied !== undefined ? { applied } : {}),
	};
}

// ---------------------------------------------------------------------------
// Helpers to make tests concise
// ---------------------------------------------------------------------------

function makeSingleFileExecutor(
	vault: FakeVaultFS,
	set: InstructionSet,
	overrides?: {
		settings?: Partial<PluginSettings>;
		hookRunner?: { run: Mock; preApprove: Mock };
		store?: Store<RunState>;
	},
): { executor: InstructionExecutor; notify: Mock; store: Store<RunState> } {
	const notify = vi.fn();
	const store = overrides?.store ?? new Store<RunState>({ kind: "idle" });
	const executor = new InstructionExecutor({
		vault,
		validator: makeOkValidator(set),
		hookRunner: overrides?.hookRunner ?? makeHookRunner(),
		settings: makeSettings(overrides?.settings),
		clock: fixedClock,
		store,
		notify,
	});
	return { executor, notify, store };
}

// ---------------------------------------------------------------------------
// Scenario 1: Single-file invocation
// ---------------------------------------------------------------------------

describe("InstructionExecutor — single-file invocation", () => {
	it("runs actions and writes applied:true on success", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/2026-04-29_instructions.json`;
		const set = makeInstructionSet([
			makeCreateMoc("I01", `${INBOX}/moc-I01.md`),
			makeMoveNote("I02", "inbox/note-I02.md", "notes/note-I02.md"),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		// Create source files that handlers need
		await vault.createFolder("inbox");
		await vault.create(`inbox/note-I01.md`, "# Note I01");
		await vault.create(`inbox/note-I02.md`, "# Note I02");
		await vault.createFolder("notes");

		const { executor } = makeSingleFileExecutor(vault, set);
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts.applied).toBe(2);
		expect(counts.failed).toBe(0);
		expect(counts["skipped-already"]).toBe(0);

		// Verify applied:true written to source JSON
		const updated = await vault.readJSON<InstructionSet>(sourcePath);
		expect(updated.actions.every((a) => a.applied === true)).toBe(true);
	});

	it("writes applied:true for a skipped-already outcome so it graduates next run", async () => {
		// Footgun fix: `skipped-already` means the desired end-state is already
		// present — functionally identical to `applied` for "mark as done". The
		// pre-fix code only wrote applied:true for `applied`, so a note whose
		// marker was already correct returned skipped-already every run, kept
		// applied:false, and was never filtered out by the planner — nagging
		// forever. Already-correct must graduate like just-applied.
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/2026-04-29_skip_instructions.json`;
		const mocPath = "Atlas/Quote.md";
		const set = makeInstructionSet([
			makeAddRelationship("I01", mocPath, "up::", "up:: [[Quotes (MOC)]]"),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("Atlas");
		// Note already carries the exact target line → handler → skipped-already.
		await vault.create(mocPath, "# Quote\n\nup:: [[Quotes (MOC)]]\n");

		const { executor } = makeSingleFileExecutor(vault, set);
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts["skipped-already"]).toBe(1);
		expect(counts.applied).toBe(0);

		// The fix: applied:true is written so the planner filters it out next run.
		const updated = await vault.readJSON<InstructionSet>(sourcePath);
		expect(updated.actions.find((a) => a.id === "I01")?.applied).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Scenario 2: Batch invocation
// ---------------------------------------------------------------------------

describe("InstructionExecutor — batch invocation", () => {
	it("merges actions across files in alphabetical order", async () => {
		const vault = new FakeVaultFS();
		const fileA = `${INBOX}/a_instructions.json`;
		const fileB = `${INBOX}/b_instructions.json`;
		const setA = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-I01.md`)]);
		const setB = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-I01-b.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(fileA, JSON.stringify(setA, null, 2) + "\n");
		await vault.create(fileB, JSON.stringify(setB, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create(`inbox/note-I01.md`, "# Note");

		const notify = vi.fn();
		const store = new Store<RunState>({ kind: "idle" });
		// Use a validator that accepts all inputs and returns the right set per path
		const executor = new InstructionExecutor({
			vault,
			validator: {
				validate: (raw: unknown): ValidationOutcome => {
					const s = raw as InstructionSet;
					return { ok: true, data: s };
				},
			},
			hookRunner: makeHookRunner(),
			settings: makeSettings(),
			clock: fixedClock,
			store,
			notify,
		});

		const counts = await executor.execute({ kind: "batch" });

		expect(counts.applied + counts.failed + counts["skipped-already"]).toBe(2);
		// Both source files should have actions updated
		const updatedA = await vault.readJSON<InstructionSet>(fileA);
		const updatedB = await vault.readJSON<InstructionSet>(fileB);
		expect(updatedA.actions.some((a) => a.applied === true || a.applied === undefined)).toBe(true);
		expect(updatedB.actions.some((a) => a.applied === true || a.applied === undefined)).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Scenario 3: Single-run lock
// ---------------------------------------------------------------------------

describe("InstructionExecutor — single-run lock", () => {
	it("second execute() while running rejects fast with a notice", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/lock_test_instructions.json`;

		// Use a deferred validator to hold the first run open
		let resolveFirstRun!: () => void;
		const blockPromise = new Promise<void>((res) => { resolveFirstRun = res; });

		await vault.createFolder(INBOX);

		const notify = vi.fn();
		const store = new Store<RunState>({ kind: "idle" });

		// Use a hook that blocks the first run via the blockPromise gate
		const blockingHookRunner = {
			run: vi.fn().mockImplementation(async () => {
				await blockPromise;
				return { kind: "ok" as const };
			}),
			preApprove: vi.fn().mockResolvedValue(undefined),
		};

		// The first set has one action so the hook runs
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc.md`)]);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const executor = new InstructionExecutor({
			vault,
			validator: makeOkValidator(set),
			hookRunner: blockingHookRunner,
			settings: makeSettings(),
			clock: fixedClock,
			store,
			notify,
		});

		// Start first run (won't finish until blockPromise resolves).
		// L13: execute() sets `this.running = true` synchronously before
		// its first await, so the lock is held by the time this call
		// returns its pending promise. No setTimeout sleep needed — the
		// previous 10ms wait was a flake source on loaded CI.
		const firstRunPromise = executor.execute({ kind: "single-file", sourcePath });

		// Second run should reject fast
		const secondRunCounts = await executor.execute({ kind: "single-file", sourcePath });

		// Second run returns immediately with 0 applied
		expect(secondRunCounts.applied).toBe(0);
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("already in progress"));

		// Unblock first run
		resolveFirstRun();
		await firstRunPromise;
	});
});

// ---------------------------------------------------------------------------
// Scenario 4: Halt-on-dependency
// ---------------------------------------------------------------------------

describe("InstructionExecutor — halt-on-dependency", () => {
	it("create_moc failure marks dependent link_to_moc as skipped-dependency; others still run", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/dep_test_instructions.json`;
		const mocPath = `${INBOX}/moc-I03.md`;

		// create_moc I03: source does NOT exist → handler will return failed
		// link_to_moc I04: depends on create_moc I03 (same destination as target_moc_path)
		// move_note I05: independent, should still succeed
		const set = makeInstructionSet([
			makeCreateMoc("I03", mocPath),               // will fail (source missing)
			makeLinkToMoc("I04", mocPath, mocPath),       // depends on I03
			makeMoveNote("I05", "inbox/note-I05.md", "notes/note-I05.md"),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		// Note: do NOT create source for I03 so it fails
		// Create source for I05 so it succeeds
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I05.md", "# Note I05");
		await vault.createFolder("notes");

		const { executor } = makeSingleFileExecutor(vault, set);
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		// review round 2 / L13: tightened from toBeGreaterThanOrEqual to
		// toBe — the exact counts are knowable from the fixture (one
		// failed, one skipped-dependency, one applied), and the loose
		// bound would silently accept a regression that double-counts.
		expect(counts.failed).toBe(1);                        // I03 failed
		expect(counts["skipped-dependency"]).toBe(1);         // I04 skipped-dependency
		expect(counts.applied).toBe(1);                       // I05 applied

		// applied:true written for I05 only
		const updated = await vault.readJSON<InstructionSet>(sourcePath);
		const i05 = updated.actions.find((a) => a.id === "I05");
		expect(i05?.applied).toBe(true);
		const i04 = updated.actions.find((a) => a.id === "I04");
		expect(i04?.applied).not.toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Scenario 5: Independent failure does NOT propagate
// ---------------------------------------------------------------------------

describe("InstructionExecutor — independent failure does not propagate", () => {
	it("one action outcome (failed or skipped) does not stop subsequent independent actions", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/indep_fail_instructions.json`;

		// create_moc I01: source does NOT exist → handler returns failed
		// move_note I02: independent, no dependency on I01 → should still run
		const set = makeInstructionSet([
			makeCreateMoc("I01", `${INBOX}/moc-I01-indep.md`),  // source inbox/note-I01.md missing → failed
			makeMoveNote("I02", "inbox/note-I02-indep.md", "notes/note-I02-indep.md"),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		// Do NOT create inbox/note-I01.md (so create_moc I01 fails)
		await vault.create("inbox/note-I02-indep.md", "# Note");
		await vault.createFolder("notes");

		const { executor } = makeSingleFileExecutor(vault, set);
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		// I01 failed, I02 still runs → applied (exact counts knowable;
		// review round 2 / L13).
		expect(counts.failed).toBe(1);
		expect(counts.applied).toBe(1);

		const updated = await vault.readJSON<InstructionSet>(sourcePath);
		const i02 = updated.actions.find((a) => a.id === "I02");
		expect(i02?.applied).toBe(true);
		const i01 = updated.actions.find((a) => a.id === "I01");
		expect(i01?.applied).not.toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Scenario 6: Cancellation
// ---------------------------------------------------------------------------

describe("InstructionExecutor — cancellation", () => {
	it("cancel() between actions: in-flight commits; remaining marked skipped-cancelled", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/cancel_instructions.json`;

		// Use multiple actions; cancel after first
		const set = makeInstructionSet([
			makeCreateMoc("I01", `${INBOX}/moc-I01.md`),
			makeCreateMoc("I02", `${INBOX}/moc-I02.md`),
			makeCreateMoc("I03", `${INBOX}/moc-I03.md`),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note I01");
		await vault.create("inbox/note-I02.md", "# Note I02");
		await vault.create("inbox/note-I03.md", "# Note I03");

		let callCount = 0;
		let executorRef!: InstructionExecutor;
		const cancellingHookRunner = {
			run: vi.fn().mockImplementation(async (): Promise<HookOutcome> => {
				callCount++;
				if (callCount === 1) {
					// Cancel after first action's after-hook fires
					executorRef.cancel();
				}
				return { kind: "ok" };
			}),
			preApprove: vi.fn().mockResolvedValue(undefined),
		};

		const notify = vi.fn();
		const store = new Store<RunState>({ kind: "idle" });
		executorRef = new InstructionExecutor({
			vault,
			validator: makeOkValidator(set),
			hookRunner: cancellingHookRunner,
			settings: makeSettings(),
			clock: fixedClock,
			store,
			notify,
		});

		const counts = await executorRef.execute({ kind: "single-file", sourcePath });

		expect(counts["skipped-cancelled"]).toBeGreaterThanOrEqual(1);
		// The in-flight I01 should have committed
		const updated = await vault.readJSON<InstructionSet>(sourcePath);
		const i01 = updated.actions.find((a) => a.id === "I01");
		expect(i01?.applied).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Scenario 7: Validation-only failure in batch
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// M4 — settings can be passed as a getter so in-session changes take effect
// ---------------------------------------------------------------------------

describe("InstructionExecutor — settings as getter (M4)", () => {
	it("uses the latest settings on each execute when constructed with a getter", async () => {
		// Pre-fix the executor froze settings at construction. The getter form
		// binds late so the executor always reads the current settings — this
		// test flips the backing reference mid-run to prove late binding,
		// independent of how main.ts's persist() updates the object.
		const vault = new FakeVaultFS();
		await vault.createFolder(INBOX);
		await vault.createFolder("inbox");

		// Two separate inbox folders; we'll flip the getter mid-test.
		const inboxA = `${INBOX}/A`;
		const inboxB = `${INBOX}/B`;
		await vault.createFolder(inboxA);
		await vault.createFolder(inboxB);

		// Each has its own batch source so we can tell which one ran.
		const setA = makeInstructionSet([makeCreateMoc("I01", `${inboxA}/m1.md`)]);
		const setB = makeInstructionSet([makeCreateMoc("I02", `${inboxB}/m2.md`)]);
		await vault.create(`${inboxA}/a_instructions.json`, JSON.stringify(setA, null, 2) + "\n");
		await vault.create(`${inboxB}/b_instructions.json`, JSON.stringify(setB, null, 2) + "\n");
		await vault.create("inbox/note-I01.md", "# Note");
		await vault.create("inbox/note-I02.md", "# Note");

		// Mutable settings object the test can reassign.
		let liveSettings: PluginSettings = makeSettings({ tomoInboxFolder: inboxA });

		const executor = new InstructionExecutor({
			vault,
			validator: {
				validate: (raw: unknown): ValidationOutcome => {
					const s = raw as { schema_version?: string };
					if (s?.schema_version === "3") {
						return { ok: true, data: raw as InstructionSet };
					}
					return { ok: false, message: "invalid" };
				},
			},
			hookRunner: makeHookRunner(),
			// Pass a getter — executor must read settings on each run.
			settings: () => liveSettings,
			clock: fixedClock,
			store: new Store<RunState>({ kind: "idle" }),
		});

		await executor.execute({ kind: "batch" });
		// After first run: inboxA's I01 must be applied
		const afterFirstA = await vault.readJSON<InstructionSet>(
			`${inboxA}/a_instructions.json`,
		);
		expect(afterFirstA.actions.find((a) => a.id === "I01")?.applied).toBe(true);
		const afterFirstB = await vault.readJSON<InstructionSet>(
			`${inboxB}/b_instructions.json`,
		);
		expect(afterFirstB.actions.find((a) => a.id === "I02")?.applied).toBeUndefined();

		// Flip the backing settings reference the getter reads from.
		liveSettings = makeSettings({ tomoInboxFolder: inboxB });

		await executor.execute({ kind: "batch" });
		// Second run must read the NEW inbox folder
		const afterSecondB = await vault.readJSON<InstructionSet>(
			`${inboxB}/b_instructions.json`,
		);
		expect(afterSecondB.actions.find((a) => a.id === "I02")?.applied).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// H5 — Batched applied-flag writes (one processJSON per source, not N)
// ---------------------------------------------------------------------------

describe("InstructionExecutor — batched applied-flag writes (H5)", () => {
	it("one processJSON call against the source for N applied actions", async () => {
		// Pre-fix code called markActionApplied per applied action — each
		// triggered its own atomic read+parse+serialize+write cycle through
		// Obsidian's per-path queue. The batched write path consolidates them.
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/batch_apply_instructions.json`;
		const set = makeInstructionSet([
			makeCreateMoc("I01", `${INBOX}/m1.md`),
			makeCreateMoc("I02", `${INBOX}/m2.md`),
			makeCreateMoc("I03", `${INBOX}/m3.md`),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note I01");
		await vault.create("inbox/note-I02.md", "# Note I02");
		await vault.create("inbox/note-I03.md", "# Note I03");

		const processJSONSpy = vi.spyOn(vault, "processJSON");

		const { executor } = makeSingleFileExecutor(vault, set);
		await executor.execute({ kind: "single-file", sourcePath });

		// Filter out any processJSON calls against non-source files (e.g.
		// none expected at present, but the assertion is path-scoped).
		const sourceWrites = processJSONSpy.mock.calls.filter(
			(c) => c[0] === sourcePath,
		);
		expect(sourceWrites.length).toBe(1);

		// Outcome unchanged: all three actions are applied.
		const after = await vault.readJSON<InstructionSet>(sourcePath);
		expect(after.actions.every((a) => a.applied === true)).toBe(true);
	});

	it("peer .md is ticked AFTER source JSON applied flag is written (review round 2 / M3)", async () => {
		// Pre-fix ordering: tickPeerCheckbox fired inside the action loop,
		// then markActionsApplied flushed after the loop. A crash between
		// the tick and the flush left peer .md showing `[x] Applied` while
		// source JSON still had `applied: false` — the next run re-enqueued
		// the action while the user saw it as done. Post-fix: source JSON
		// is the truth, peer .md is ticked only after the JSON write
		// succeeds. This test pins the ordering by spying on vault writes
		// and asserting the JSON write precedes the peer .md modification.
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/peer_order_instructions.json`;
		const set = makeInstructionSet([
			makeCreateMoc("I01", `${INBOX}/m1.md`),
		]);

		// Peer .md path is derived by replacing `.json` with `.md` on the
		// source path (see derivePeerPath in peerCheckboxSync.ts).
		const peerPath = `${INBOX}/peer_order_instructions.md`;

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");
		// Peer .md with the heading + unticked checkbox tickPeerCheckbox
		// targets. Without it the peer-tick would no-op via "peer-missing".
		await vault.create(peerPath, "# Peer\n\n### I01\n\n- [ ] Applied\n");

		const order: string[] = [];
		vi.spyOn(vault, "processJSON").mockImplementation(async (path, fn) => {
			if (path === sourcePath) order.push("markActionsApplied");
			return FakeVaultFS.prototype.processJSON.call(vault, path, fn);
		});
		vi.spyOn(vault, "process").mockImplementation(async (path, fn) => {
			if (path === peerPath) order.push("tickPeerCheckbox");
			return FakeVaultFS.prototype.process.call(vault, path, fn);
		});

		const { executor } = makeSingleFileExecutor(vault, set);
		await executor.execute({ kind: "single-file", sourcePath });

		// Ordering: source JSON write precedes peer .md write.
		const jsonIdx = order.indexOf("markActionsApplied");
		const peerIdx = order.indexOf("tickPeerCheckbox");
		expect(jsonIdx).toBeGreaterThanOrEqual(0);
		expect(peerIdx).toBeGreaterThanOrEqual(0);
		expect(jsonIdx).toBeLessThan(peerIdx);
	});
});

describe("InstructionExecutor — validation failure in batch", () => {
	it("malformed JSON in one source records as per-file failure; other sources proceed (H3)", async () => {
		// Before the H3 fix, an uncaught JSON.parse throw aborted the entire
		// batch — one bad file killed the run. The fix wraps readJSON and
		// records the error as a per-file failure on the same channel as
		// schema-fail.
		const vault = new FakeVaultFS();
		const validPath = `${INBOX}/a_instructions.json`;
		const malformedPath = `${INBOX}/b_instructions.json`;
		const validSet = makeInstructionSet([
			makeCreateMoc("I01", `${INBOX}/moc-malformed.md`),
		]);

		await vault.createFolder(INBOX);
		await vault.create(validPath, JSON.stringify(validSet, null, 2) + "\n");
		// Intentionally malformed: JSON.parse will throw SyntaxError
		await vault.create(malformedPath, "{ not valid json");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const notify = vi.fn();
		const store = new Store<RunState>({ kind: "idle" });
		const executor = new InstructionExecutor({
			vault,
			validator: makeOkValidator(validSet),
			hookRunner: makeHookRunner(),
			settings: makeSettings(),
			clock: fixedClock,
			store,
			notify,
		});

		// Must NOT throw
		await expect(executor.execute({ kind: "batch" })).resolves.toBeDefined();

		// Valid file's action should have been applied
		const updated = await vault.readJSON<InstructionSet>(validPath);
		const i01 = updated.actions.find((a) => a.id === "I01");
		expect(i01?.applied).toBe(true);
	});

	it("invalid file's actions are skipped; other files in batch proceed", async () => {
		const vault = new FakeVaultFS();
		const validPath = `${INBOX}/a_instructions.json`;
		const invalidPath = `${INBOX}/b_instructions.json`;
		const validSet = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-I01.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(validPath, JSON.stringify(validSet, null, 2) + "\n");
		await vault.create(invalidPath, JSON.stringify({ bad: true }, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const notify = vi.fn();
		const store = new Store<RunState>({ kind: "idle" });
		// Validator: ok for validSet, fail for anything else
		const selectiveValidator = {
			validate: (raw: unknown): ValidationOutcome => {
				const s = raw as { schema_version?: string };
				if (s?.schema_version === "3") {
					return { ok: true, data: raw as InstructionSet };
				}
				return { ok: false, message: "invalid schema" };
			},
		};

		const executor = new InstructionExecutor({
			vault,
			validator: selectiveValidator,
			hookRunner: makeHookRunner(),
			settings: makeSettings(),
			clock: fixedClock,
			store,
			notify,
		});

		const counts = await executor.execute({ kind: "batch" });

		// validSet's I01 ran. The invalid file contributes 0 because the
		// schema validator rejects it before action enumeration. Tighter
		// than `>= 1` so a regression that swallows the I01 outcome
		// fails this assertion (review round 2 / L13).
		expect(counts.applied).toBe(1);
		expect(counts.failed).toBe(0);
		expect(counts["skipped-already"]).toBe(0);

		// Valid file's action should be applied (source file exists)
		const updated = await vault.readJSON<InstructionSet>(validPath);
		const i01 = updated.actions.find((a) => a.id === "I01");
		expect(i01?.applied).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Scenario 8: Run log written before lock release
// ---------------------------------------------------------------------------

describe("InstructionExecutor — run log", () => {
	it("creates run log file in inbox folder when retention=always", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/log_test_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-I01.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const { executor } = makeSingleFileExecutor(vault, set, {
			settings: { runLogRetention: "always" },
		});

		await executor.execute({ kind: "single-file", sourcePath });

		// A run log file should exist in INBOX
		const filesInInbox = await vault.list(INBOX);
		const logFile = filesInInbox.find((f) => f.includes("tomo-hashi-run-log"));
		expect(logFile).toBeDefined();
	});

	it("finalizes the run log when the run throws mid-flight (no stranded placeholder)", async () => {
		// Regression: a vault op / hook callback throwing in the action loop
		// used to abort run() before finalize(), leaving the placeholder log
		// start() wrote — empty body with `totals: {}` and no diagnostic.
		// finalize() now runs even on abort, with the error recorded.
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/abort_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-abort.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		// A hook whose run() rejects (vs. returning a failed outcome) is an
		// uncaught throw inside the action loop.
		const throwingHook = {
			run: vi.fn().mockRejectedValue(new Error("kaboom from hook")),
			preApprove: vi.fn().mockResolvedValue(undefined),
		};

		const { executor } = makeSingleFileExecutor(vault, set, {
			hookRunner: throwingHook,
			settings: { runLogRetention: "always" },
		});

		// The error still propagates to the caller (behavior preserved).
		await expect(
			executor.execute({ kind: "single-file", sourcePath }),
		).rejects.toThrow("kaboom from hook");

		// …but the run log is now a real, finalized log — not the placeholder.
		const filesInInbox = await vault.list(INBOX);
		const logFile = filesInInbox.find((f) => f.includes("tomo-hashi-run-log"));
		expect(logFile).toBeDefined();
		const logContent = await vault.read(logFile as string);
		expect(logContent).toContain("run aborted: kaboom from hook");
		// Finalized totals, not the placeholder's `totals:\n  {}`.
		expect(logContent).not.toContain("  {}");
	});

	it("keeps the run log on abort even under retention=only-after-failed", async () => {
		// The recorded run-error counts as a failure, so an aborted run is
		// retained for diagnosis even with the failure-only retention policy.
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/abort_keep_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-abort-keep.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const throwingHook = {
			run: vi.fn().mockRejectedValue(new Error("boom")),
			preApprove: vi.fn().mockResolvedValue(undefined),
		};

		const { executor } = makeSingleFileExecutor(vault, set, {
			hookRunner: throwingHook,
			settings: { runLogRetention: "only-after-failed" },
		});

		await expect(
			executor.execute({ kind: "single-file", sourcePath }),
		).rejects.toThrow("boom");

		const filesInInbox = await vault.list(INBOX);
		const logFile = filesInInbox.find((f) => f.includes("tomo-hashi-run-log"));
		expect(logFile).toBeDefined();
	});

	it("does NOT keep run log when retention=only-after-failed and all succeed", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/log_nofail_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-nofail.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const { executor } = makeSingleFileExecutor(vault, set, {
			settings: { runLogRetention: "only-after-failed" },
		});

		await executor.execute({ kind: "single-file", sourcePath });

		// Log file should have been deleted (retention=only-after-failed, no failures)
		const filesInInbox = await vault.list(INBOX);
		const logFile = filesInInbox.find((f) => f.includes("tomo-hashi-run-log"));
		expect(logFile).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------
// Run log captures handler failures end-to-end (the chain that matters most:
// handler returns failed → executor records → run-log .md renders the reason)
// ---------------------------------------------------------------------------

describe("InstructionExecutor — run log records handler failures end-to-end", () => {
	it("writes each failing action's reason into the rendered run-log .md (target-note missing + marker-in-note missing)", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/fail_log_instructions.json`;
		const existingMoc = `${INBOX}/Existing (MOC).md`;

		// I01: target MOC does not exist        → "Relationship target missing"
		// I02: target MOC exists, marker absent  → "Marker not found: zz::"
		const set = makeInstructionSet([
			makeAddRelationship("I01", `${INBOX}/Missing (MOC).md`, "up::", "up:: [[X]]"),
			makeAddRelationship("I02", existingMoc, "zz::", "zz:: [[Y]]"),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.create(existingMoc, "# Existing (MOC)\n\nno markers here\n");

		const { executor } = makeSingleFileExecutor(vault, set, {
			settings: { runLogRetention: "always" },
		});

		const counts = await executor.execute({ kind: "single-file", sourcePath });
		expect(counts.failed).toBe(2);

		const filesInInbox = await vault.list(INBOX);
		const logFile = filesInInbox.find((f) => f.includes("tomo-hashi-run-log"));
		expect(logFile).toBeDefined();
		const logContent = await vault.read(logFile as string);

		// End-to-end: both failure reasons rendered in the run-log table, each
		// against its action id. This is the chain a "failure happened but isn't
		// in the log" bug would break.
		expect(logContent).toContain("I01");
		expect(logContent).toContain("Relationship target missing");
		expect(logContent).toContain("I02");
		expect(logContent).toContain("Marker not found: zz::");
	});

	it("a target-in-note failure is retained under retention=only-after-failed (it counts as a failure)", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/fail_keep_instructions.json`;
		const moc = `${INBOX}/Map (MOC).md`;
		const set = makeInstructionSet([
			makeAddRelationship("I01", moc, "missing::", "missing:: [[Z]]"),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.create(moc, "# Map (MOC)\n\nbody without the marker\n");

		const { executor } = makeSingleFileExecutor(vault, set, {
			settings: { runLogRetention: "only-after-failed" },
		});

		await executor.execute({ kind: "single-file", sourcePath });

		const filesInInbox = await vault.list(INBOX);
		const logFile = filesInInbox.find((f) => f.includes("tomo-hashi-run-log"));
		expect(logFile).toBeDefined();
		const logContent = await vault.read(logFile as string);
		expect(logContent).toContain("Marker not found: missing::");
	});
});

// ---------------------------------------------------------------------------
// Per-action handler-throw backstop
//
// A handler that THROWS (e.g. Obsidian's renameFile rejecting on an illegal
// filename char) must fail only that action — not abort the whole run with an
// uncaught rejection. Distinct from the hook-throw case above (which still
// propagates): a handler throw is caught, recorded as `failed`, and the loop
// continues.
// ---------------------------------------------------------------------------

describe("InstructionExecutor — handler-throw backstop", () => {
	it("a throwing handler fails only that action; the run continues and execute() resolves", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/handler_throw_instructions.json`;
		const throwingDest = `${INBOX}/moc-throw.md`;

		// I01 create_moc: its rename throws (simulates Obsidian renameFile
		// rejecting). I02 move_note: independent, must still run.
		const set = makeInstructionSet([
			makeCreateMoc("I01", throwingDest),
			makeMoveNote("I02", "inbox/note-I02.md", "notes/note-I02.md"),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note I01");
		await vault.create("inbox/note-I02.md", "# Note I02");
		await vault.createFolder("notes");

		// Make the rename for I01's destination throw, but let every other
		// rename delegate to the real FakeVaultFS implementation.
		const realRename = FakeVaultFS.prototype.rename.bind(vault);
		vi.spyOn(vault, "rename").mockImplementation(async (from, to) => {
			if (to === throwingDest) {
				throw new Error(
					"File name cannot contain any of the following characters: \\ / :",
				);
			}
			return realRename(from, to);
		});

		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		let counts;
		try {
			const { executor } = makeSingleFileExecutor(vault, set, {
				settings: { runLogRetention: "always" },
			});
			// Must NOT reject — the throw is contained per-action.
			counts = await executor.execute({ kind: "single-file", sourcePath });
		} finally {
			warnSpy.mockRestore();
		}

		expect(counts.failed).toBe(1); // I01
		expect(counts.applied).toBe(1); // I02 still ran

		// I02 graduated; I01 did not.
		const updated = await vault.readJSON<InstructionSet>(sourcePath);
		expect(updated.actions.find((a) => a.id === "I02")?.applied).toBe(true);
		expect(updated.actions.find((a) => a.id === "I01")?.applied).not.toBe(true);

		// The run log names the failing action and the contained throw reason.
		const filesInInbox = await vault.list(INBOX);
		const logFile = filesInInbox.find((f) => f.includes("tomo-hashi-run-log"));
		expect(logFile).toBeDefined();
		const logContent = await vault.read(logFile as string);
		expect(logContent).toContain("I01");
		expect(logContent).toContain("handler threw:");
		expect(logContent).toContain("File name cannot contain");
	});
});

// ---------------------------------------------------------------------------
// Execution debug logging (gated on debugLogging)
// ---------------------------------------------------------------------------

describe("InstructionExecutor — debug logging", () => {
	it("failed → console.warn (always); applied + run start/complete → console.debug (gated)", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/dbg_instructions.json`;
		// create_moc whose source note is absent → handler returns failed.
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-dbg.md`)]);
		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		// Deliberately do NOT create inbox/note-I01.md → "Source missing".

		const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		let debugLines: string[] = [];
		let warnLines: string[] = [];
		try {
			const { executor } = makeSingleFileExecutor(vault, set, {
				settings: { debugLogging: true },
			});
			await executor.execute({ kind: "single-file", sourcePath });
			// Capture before mockRestore() — restoring also resets mock.calls.
			debugLines = debugSpy.mock.calls.map((c) => c.join(" "));
			warnLines = warnSpy.mock.calls.map((c) => c.join(" "));
		} finally {
			debugSpy.mockRestore();
			warnSpy.mockRestore();
		}

		// The failure surfaces as a WARNING (with id, kind, reason)…
		expect(
			warnLines.some(
				(l) =>
					l.includes("[hashi:exec]") &&
					l.includes("I01") &&
					l.includes("Source missing"),
			),
		).toBe(true);
		// …not buried in the debug stream.
		expect(debugLines.some((l) => l.includes("Source missing"))).toBe(false);
		// Lifecycle lines stay at debug level (only when debugLogging is on).
		expect(debugLines.some((l) => l.includes("[hashi:exec] run start"))).toBe(true);
		expect(debugLines.some((l) => l.includes("[hashi:exec] run complete"))).toBe(true);
	});

	it("a failed action still warns even when debugLogging is off", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/dbg_fail_off_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-fail-off.md`)]);
		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		// Source note absent → "Source missing".

		const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		let debugExec: string[] = [];
		let warnLines: string[] = [];
		try {
			const { executor } = makeSingleFileExecutor(vault, set, {
				settings: { debugLogging: false },
			});
			await executor.execute({ kind: "single-file", sourcePath });
			debugExec = debugSpy.mock.calls
				.map((c) => c.join(" "))
				.filter((l) => l.includes("[hashi:exec]"));
			warnLines = warnSpy.mock.calls.map((c) => c.join(" "));
		} finally {
			debugSpy.mockRestore();
			warnSpy.mockRestore();
		}

		// Failure is always surfaced…
		expect(warnLines.some((l) => l.includes("[hashi:exec]") && l.includes("Source missing"))).toBe(true);
		// …while verbose debug lines stay off.
		expect(debugExec).toHaveLength(0);
	});

	it("a fully successful run emits nothing when debugLogging is off", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/dbg_off_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-dbg-off.md`)]);
		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		let execDebug: string[] = [];
		let execWarn: string[] = [];
		try {
			const { executor } = makeSingleFileExecutor(vault, set, {
				settings: { debugLogging: false },
			});
			await executor.execute({ kind: "single-file", sourcePath });
			execDebug = debugSpy.mock.calls.map((c) => c.join(" ")).filter((l) => l.includes("[hashi:exec]"));
			execWarn = warnSpy.mock.calls.map((c) => c.join(" ")).filter((l) => l.includes("[hashi:exec]"));
		} finally {
			debugSpy.mockRestore();
			warnSpy.mockRestore();
		}

		expect(execDebug).toHaveLength(0);
		expect(execWarn).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// Scenario 9: Pre-hook throw
// ---------------------------------------------------------------------------

describe("InstructionExecutor — pre-hook throw", () => {
	it("pre-hook failed → action is skipped (not applied), applied stays false", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/prehook_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-I01.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		// Before-hook returns failed
		const failingBeforeHook = {
			run: vi.fn().mockImplementation(async (phase: string): Promise<HookOutcome> => {
				if (phase === "before") {
					return { kind: "failed", reason: "before-hook threw: test error" };
				}
				return { kind: "ok" };
			}),
			preApprove: vi.fn().mockResolvedValue(undefined),
		};

		const { executor } = makeSingleFileExecutor(vault, set, {
			hookRunner: failingBeforeHook,
		});

		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts.failed).toBe(1);
		expect(counts.applied).toBe(0);

		// applied should NOT be written to JSON
		const updated = await vault.readJSON<InstructionSet>(sourcePath);
		const i01 = updated.actions.find((a) => a.id === "I01");
		expect(i01?.applied).not.toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Scenario 10: Post-hook throw
// ---------------------------------------------------------------------------

describe("InstructionExecutor — post-hook throw", () => {
	it("post-hook failed → action committed (applied:true), hook failure logged separately", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/posthook_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-posthook.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		// After-hook returns failed, before-hook ok
		const failingAfterHook = {
			run: vi.fn().mockImplementation(async (phase: string): Promise<HookOutcome> => {
				if (phase === "after") {
					return { kind: "failed", reason: "after-hook threw: test error" };
				}
				return { kind: "ok" };
			}),
			preApprove: vi.fn().mockResolvedValue(undefined),
		};

		const { executor } = makeSingleFileExecutor(vault, set, {
			hookRunner: failingAfterHook,
		});

		const counts = await executor.execute({ kind: "single-file", sourcePath });

		// Action should be committed (applied)
		expect(counts.applied).toBe(1);
		expect(counts.failed).toBe(0);

		// applied:true written to JSON
		const updated = await vault.readJSON<InstructionSet>(sourcePath);
		const i01 = updated.actions.find((a) => a.id === "I01");
		expect(i01?.applied).toBe(true);

		// Run log exists (retention=always) and contains hook failure information
		const filesInInbox = await vault.list(INBOX);
		const logFile = filesInInbox.find((f) => f.includes("tomo-hashi-run-log"));
		expect(logFile).toBeDefined();
		if (logFile) {
			const logContent = await vault.read(logFile);
			expect(logContent).toContain("after-hook threw");
		}
	});
});

// ---------------------------------------------------------------------------
// Scenario 11: Mode silent
// ---------------------------------------------------------------------------

describe("InstructionExecutor — mode silent", () => {
	it("silent mode: execute() resolves without proceed(); executionStore updates", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/silent_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-silent.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const store = new Store<RunState>({ kind: "idle" });
		const kinds: RunState["kind"][] = [];
		store.subscribe((s) => kinds.push(s.kind));

		const executor = new InstructionExecutor({
			vault,
			validator: makeOkValidator(set),
			hookRunner: makeHookRunner(),
			settings: makeSettings({ executionMode: "silent" }),
			clock: fixedClock,
			store,
			notify: vi.fn(),
		});

		// Should resolve without calling proceed()
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts.applied).toBe(1);
		// Store should have transitioned
		expect(kinds).toContain("running");
		expect(kinds).toContain("summary");
	});
});

// ---------------------------------------------------------------------------
// Scenario 12: executionStore state transitions (confirm mode)
// ---------------------------------------------------------------------------

describe("InstructionExecutor — executionStore transitions", () => {
	it("confirm mode: idle → preparing → previewing → running → summary → idle", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/transitions_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-trans.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const store = new Store<RunState>({ kind: "idle" });
		const kinds: RunState["kind"][] = [];
		store.subscribe((s) => kinds.push(s.kind));

		const executor = new InstructionExecutor({
			vault,
			validator: makeOkValidator(set),
			hookRunner: makeHookRunner(),
			settings: makeSettings({ executionMode: "confirm" }),
			clock: fixedClock,
			store,
			notify: vi.fn(),
		});

		// Start execution — will pause at previewing waiting for proceed()
		const runPromise = executor.execute({ kind: "single-file", sourcePath });

		// Wait for the store to reach "previewing"
		await new Promise<void>((resolve) => {
			const unsub = store.subscribe((s) => {
				if (s.kind === "previewing") {
					unsub();
					resolve();
				}
			});
		});

		expect(kinds).toContain("preparing");
		expect(kinds).toContain("previewing");

		// Trigger proceed to continue
		executor.proceed();
		await runPromise;

		expect(kinds).toContain("running");
		expect(kinds).toContain("summary");
		// Empty-modal regression (2026-04-30): in confirm/auto-run mode the
		// executor MUST NOT auto-transition to idle after summary — the modal
		// is subscribed to the store and would re-render blank, hiding the
		// summary view. Idle is driven by the modal's Close handler.
		expect(kinds[kinds.length - 1]).toBe("summary");
	});

	it("auto-run mode: state stays at 'summary' after run (no auto-idle to keep modal visible)", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/autorun_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-autorun.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const store = new Store<RunState>({ kind: "idle" });
		const kinds: RunState["kind"][] = [];
		store.subscribe((s) => kinds.push(s.kind));

		const executor = new InstructionExecutor({
			vault,
			validator: makeOkValidator(set),
			hookRunner: makeHookRunner(),
			settings: makeSettings({ executionMode: "auto-run" }),
			clock: fixedClock,
			store,
			notify: vi.fn(),
		});

		await executor.execute({ kind: "single-file", sourcePath });

		expect(kinds).toContain("summary");
		expect(kinds[kinds.length - 1]).toBe("summary");
	});

	it("silent mode keeps the auto-idle transition (no modal to drive close)", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/silent_idle_instructions.json`;
		const set = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-silent-idle.md`)]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const store = new Store<RunState>({ kind: "idle" });
		const kinds: RunState["kind"][] = [];
		store.subscribe((s) => kinds.push(s.kind));

		const executor = new InstructionExecutor({
			vault,
			validator: makeOkValidator(set),
			hookRunner: makeHookRunner(),
			settings: makeSettings({ executionMode: "silent" }),
			clock: fixedClock,
			store,
			notify: vi.fn(),
		});

		await executor.execute({ kind: "single-file", sourcePath });

		expect(kinds).toContain("summary");
		// Silent mode has no modal — auto-idle is preserved so the executor
		// returns to idle ready for the next run without external signal.
		expect(kinds[kinds.length - 1]).toBe("idle");
	});

	it("validation-failed branch: idle → preparing → validation-failed → idle", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/valfail_instructions.json`;

		await vault.createFolder(INBOX);
		// Invalid JSON content
		await vault.create(sourcePath, JSON.stringify({ bad: "data" }, null, 2) + "\n");

		const store = new Store<RunState>({ kind: "idle" });
		const kinds: RunState["kind"][] = [];
		store.subscribe((s) => kinds.push(s.kind));

		const executor = new InstructionExecutor({
			vault,
			validator: makeFailValidator("schema validation failed"),
			hookRunner: makeHookRunner(),
			settings: makeSettings({ executionMode: "silent" }),
			clock: fixedClock,
			store,
			notify: vi.fn(),
		});

		await executor.execute({ kind: "single-file", sourcePath });

		expect(kinds).toContain("preparing");
		expect(kinds).toContain("validation-failed");
		// After validation-failed, store should return to idle
		expect(kinds[kinds.length - 1]).toBe("idle");
	});
});

// ---------------------------------------------------------------------------
// executionStore singleton + derived selectors
// ---------------------------------------------------------------------------

describe("executionStore singleton", () => {
	beforeEach(() => {
		executionStore.set({ kind: "idle" });
	});

	it("starts idle", () => {
		expect(selectKind(executionStore.get())).toBe("idle");
	});

	it("selectProgress returns null when idle", () => {
		expect(selectProgress(executionStore.get())).toBeNull();
	});

	it("selectProgress returns current/total when running", () => {
		executionStore.set({
			kind: "running",
			mode: "silent",
			records: [],
			currentIndex: 3,
		});
		const progress = selectProgress(executionStore.get());
		expect(progress).toEqual({ current: 3, total: 0 });
	});
});

// ---------------------------------------------------------------------------
// Permanent-delete one-shot warning wiring (Spec 002 F4 amendment)
// ---------------------------------------------------------------------------

describe("InstructionExecutor — permanent-delete warning wiring", () => {
	async function runWith(args: {
		actions: Action[];
		isPermanent: boolean;
		hasWarned: boolean;
	}): Promise<{ notify: Mock; markWarned: Mock }> {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/2026-06-13_del_instructions.json`;
		const set = makeInstructionSet(args.actions);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		// Source files the handlers operate on must exist.
		for (const a of args.actions) {
			if (a.action === "delete_source") await vault.create(a.source_path, "x");
			if (a.action === "create_moc") {
				await vault.create(a.source, "# src");
				await vault.createFolder("notes");
			}
		}

		const notify = vi.fn();
		const markWarned = vi.fn<() => Promise<void>>(async () => {});
		const permanentDeleteWarning: PermanentDeleteWarningDeps = {
			isPermanent: () => args.isPermanent,
			hasWarned: () => args.hasWarned,
			markWarned,
			notify: (msg) => notify(msg),
		};

		const executor = new InstructionExecutor({
			vault,
			validator: makeOkValidator(set),
			hookRunner: makeHookRunner(),
			settings: makeSettings({ executionMode: "silent" }),
			clock: fixedClock,
			store: new Store<RunState>({ kind: "idle" }),
			permanentDeleteWarning,
		});
		await executor.execute({ kind: "single-file", sourcePath });
		return { notify, markWarned };
	}

	it("warns once when a run contains delete_source and trash is permanent", async () => {
		const { notify, markWarned } = await runWith({
			actions: [makeDeleteSource("D01", "inbox/old-source.m4a")],
			isPermanent: true,
			hasWarned: false,
		});
		expect(notify).toHaveBeenCalledWith(PERMANENT_DELETE_WARNING);
		expect(markWarned).toHaveBeenCalledOnce();
	});

	it("does NOT warn when the run has no delete_source action", async () => {
		const { notify, markWarned } = await runWith({
			actions: [makeCreateMoc("I01", `${INBOX}/moc-I01.md`)],
			isPermanent: true,
			hasWarned: false,
		});
		expect(notify).not.toHaveBeenCalledWith(PERMANENT_DELETE_WARNING);
		expect(markWarned).not.toHaveBeenCalled();
	});

	it("does NOT warn when trash preference is not permanent", async () => {
		const { notify, markWarned } = await runWith({
			actions: [makeDeleteSource("D01", "inbox/old-source.m4a")],
			isPermanent: false,
			hasWarned: false,
		});
		expect(notify).not.toHaveBeenCalledWith(PERMANENT_DELETE_WARNING);
		expect(markWarned).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// Opt-in cleanup after a full apply (#146, ADR-018 §4)
// ---------------------------------------------------------------------------

describe("InstructionExecutor — cleanup after full apply (#146)", () => {
	const passThroughValidator = {
		validate: (raw: unknown): ValidationOutcome => ({ ok: true, data: raw as InstructionSet }),
	};

	/** Seed one set: `.json` + `.md` peer whose tomo.sources names one suggestions doc. */
	async function seedSet(vault: FakeVaultFS, stem: string, actions: Action[]): Promise<{
		json: string;
		md: string;
		suggestions: string;
	}> {
		const json = `${INBOX}/${stem}_instructions.json`;
		const md = `${INBOX}/${stem}_instructions.md`;
		const suggestions = `${INBOX}/${stem}_suggestions.md`;
		await vault.create(json, JSON.stringify(makeInstructionSet(actions), null, 2) + "\n");
		await vault.create(md, "# Instructions");
		vault.seedFrontMatter(md, {
			tomo: { doc_type: "instructions", state: "pending-apply", sources: [{ path: suggestions }] },
		});
		await vault.create(suggestions, "# Suggestions");
		return { json, md, suggestions };
	}

	function makeExecutor(
		vault: FakeVaultFS,
		settings: Partial<PluginSettings>,
		permanentDeleteWarning?: PermanentDeleteWarningDeps,
		notify?: (msg: string) => void,
	): InstructionExecutor {
		return new InstructionExecutor({
			vault,
			validator: passThroughValidator,
			hookRunner: makeHookRunner(),
			settings: makeSettings({ executionMode: "silent", ...settings }),
			clock: fixedClock,
			store: new Store<RunState>({ kind: "idle" }),
			...(notify !== undefined ? { notify } : {}),
			...(permanentDeleteWarning !== undefined ? { permanentDeleteWarning } : {}),
		});
	}

	async function freshVault(): Promise<FakeVaultFS> {
		const vault = new FakeVaultFS();
		await vault.createFolder(INBOX);
		await vault.createFolder("inbox");
		await vault.createFolder("notes");
		return vault;
	}

	it("leaves everything in place when the setting is off (default)", async () => {
		const vault = await freshVault();
		await vault.create("inbox/a.md", "a");
		const set = await seedSet(vault, "2026-10-23_a", [makeMoveNote("I01", "inbox/a.md", "notes/a.md")]);

		await makeExecutor(vault, {}).execute({ kind: "single-file", sourcePath: set.json });

		expect(await vault.exists("notes/a.md")).toBe(true);
		for (const p of [set.json, set.md, set.suggestions]) expect(await vault.exists(p)).toBe(true);
		expect(DEFAULT_SETTINGS.cleanupAfterFullApply).toBe(false);
	});

	it("trashes sources and the instructions doc after a 100%-successful set, and logs it", async () => {
		const vault = await freshVault();
		await vault.create("inbox/a.md", "a");
		const set = await seedSet(vault, "2026-10-23_a", [
			makeMoveNote("I01", "inbox/a.md", "notes/a.md"),
			makeMoveNote("I02", "inbox/gone.md", "notes/gone.md", true),
		]);

		await makeExecutor(vault, { cleanupAfterFullApply: true }).execute({
			kind: "single-file",
			sourcePath: set.json,
		});

		for (const p of [set.json, set.md, set.suggestions]) expect(await vault.exists(p)).toBe(false);
		const logs = (await vault.list(INBOX)).filter((p) => p.includes("tomo-hashi-run-log"));
		expect(logs).toHaveLength(1);
		const log = await vault.read(logs[0] as string);
		expect(log).toContain("## Cleanup");
		expect(log).toContain(`- trashed: ${set.suggestions}`);
	});

	it("names a skipped cleanup in the run-end Notice when the .md has no tomo.sources (#212)", async () => {
		// The /note flow's instructions .md carries a tomo block without
		// `sources`; cleanup must keep the set AND say so outside the console.
		const vault = await freshVault();
		await vault.create("inbox/a.md", "a");
		const set = await seedSet(vault, "2026-12-19_a", [makeMoveNote("I01", "inbox/a.md", "notes/a.md")]);
		vault.seedFrontMatter(set.md, { tomo: { doc_type: "instructions", state: "pending-apply" } });
		const notify = vi.fn();
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		await makeExecutor(vault, { cleanupAfterFullApply: true }, undefined, notify).execute({
			kind: "single-file",
			sourcePath: set.json,
		});
		warn.mockRestore();

		for (const p of [set.json, set.md]) expect(await vault.exists(p)).toBe(true);
		expect(notify).toHaveBeenCalledWith(
			"Hashi run complete — 1 applied, 0 failed · cleanup skipped for 1 set(s), see the developer console",
		);
	});

	it("keeps the run-end Notice plain when cleanup succeeded", async () => {
		const vault = await freshVault();
		await vault.create("inbox/a.md", "a");
		const set = await seedSet(vault, "2026-12-19_a", [makeMoveNote("I01", "inbox/a.md", "notes/a.md")]);
		const notify = vi.fn();

		await makeExecutor(vault, { cleanupAfterFullApply: true }, undefined, notify).execute({
			kind: "single-file",
			sourcePath: set.json,
		});

		expect(await vault.exists(set.json)).toBe(false);
		expect(notify).toHaveBeenCalledWith("Hashi run complete — 1 applied, 0 failed");
	});

	it("does not clean up a set with a failed or skipped-dependency action", async () => {
		const vault = await freshVault();
		await vault.create("inbox/a.md", "a");
		await vault.create("inbox/del.md", "x");
		const set = await seedSet(vault, "2026-10-23_a", [
			makeMoveNote("I01", "inbox/a.md", "notes/a.md"),
			makeMoveNote("I02", "inbox/missing.md", "notes/missing.md"),
			makeDeleteSource("D01", "inbox/del.md", undefined, ["I02"]),
		]);

		await makeExecutor(vault, { cleanupAfterFullApply: true }).execute({
			kind: "single-file",
			sourcePath: set.json,
		});

		for (const p of [set.json, set.md, set.suggestions]) expect(await vault.exists(p)).toBe(true);
		expect(await vault.exists("inbox/del.md")).toBe(true);
	});

	it("in a batch, cleans up only the fully applied set", async () => {
		const vault = await freshVault();
		await vault.create("inbox/a.md", "a");
		const good = await seedSet(vault, "2026-10-23_a", [makeMoveNote("I01", "inbox/a.md", "notes/a.md")]);
		const bad = await seedSet(vault, "2026-10-23_b", [
			makeMoveNote("I01", "inbox/missing.md", "notes/missing.md"),
		]);

		await makeExecutor(vault, { cleanupAfterFullApply: true }).execute({ kind: "batch" });

		for (const p of [good.json, good.md, good.suggestions]) expect(await vault.exists(p)).toBe(false);
		for (const p of [bad.json, bad.md, bad.suggestions]) expect(await vault.exists(p)).toBe(true);
	});

	// Spec 009 F4-AC6: only a source named by a deletion that is not applied
	// stays. Real sets list the suggestions doc in tomo.sources and no
	// delete_source names it; if it stayed while the instructions doc went,
	// Tomo would build the set again.
	it("trashes a source no deletion names (the suggestions doc), then the .md, then the .json", async () => {
		const vault = await freshVault();
		await vault.create("inbox/a.md", "a");
		const set = await seedSet(vault, "2026-12-28_a", [makeMoveNote("I01", "inbox/a.md", "notes/a.md")]);
		const order: string[] = [];
		const realTrash = vault.trash.bind(vault);
		vi.spyOn(vault, "trash").mockImplementation(async (path) => {
			order.push(path);
			await realTrash(path);
		});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		await makeExecutor(vault, { cleanupAfterFullApply: true }).execute({
			kind: "single-file",
			sourcePath: set.json,
		});
		const warned = warn.mock.calls.map((args) => args.join(" "));
		warn.mockRestore();

		expect(order).toEqual([set.suggestions, set.md, set.json]);
		for (const p of [set.suggestions, set.md, set.json]) expect(await vault.exists(p)).toBe(false);
		expect(warned.filter((line) => line.includes("cleanup"))).toEqual([]);
	});

	it("counts a deletion applied in this run: its source is gone and the set is cleaned up", async () => {
		const vault = await freshVault();
		await vault.create("inbox/a.md", "a");
		const set = await seedSet(vault, "2026-12-28_a", [
			makeMoveNote("I01", "inbox/a.md", "notes/a.md"),
			makeDeleteSource("D01", `${INBOX}/2026-12-28_a_suggestions.md`, undefined, ["I01"]),
		]);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		await makeExecutor(vault, { cleanupAfterFullApply: true }).execute({
			kind: "single-file",
			sourcePath: set.json,
		});
		const warned = warn.mock.calls.map((args) => args.join(" "));
		warn.mockRestore();

		for (const p of [set.suggestions, set.md, set.json]) expect(await vault.exists(p)).toBe(false);
		expect(warned.some((line) => line.includes("source kept"))).toBe(false);
	});

	it("does not clean up a set with a refused action", async () => {
		const vault = await freshVault();
		await vault.create("inbox/a.md", "a");
		const refusedDeletion = {
			...makeDeleteSource("D01", `${INBOX}/2026-12-28_a_suggestions.md`, undefined, ["I01"]),
			expected_body_sha256: "0".repeat(64),
		} as Action;
		const set = await seedSet(vault, "2026-12-28_a", [
			makeMoveNote("I01", "inbox/a.md", "notes/a.md"),
			refusedDeletion,
		]);
		const executor = makeExecutor(vault, { cleanupAfterFullApply: true });
		const outcomes = new Map<string, ActionOutcome | null>();
		const unsubscribe = executor.state.subscribe((state) => {
			if (state.kind !== "summary") return;
			for (const record of state.records) outcomes.set(record.id, record.outcome);
		});

		await executor.execute({ kind: "single-file", sourcePath: set.json });
		unsubscribe();

		expect(outcomes.get("I01")).toEqual({ kind: "applied" });
		expect(outcomes.get("D01")).toMatchObject({
			kind: "failed",
			refusal: { field: "expected_body_sha256", path: set.suggestions },
		});
		for (const p of [set.json, set.md, set.suggestions]) expect(await vault.exists(p)).toBe(true);
	});

	it("does not clean up when the user cancels at the confirm preview", async () => {
		const vault = await freshVault();
		await vault.create("inbox/a.md", "a");
		const set = await seedSet(vault, "2026-10-23_a", [makeMoveNote("I01", "inbox/a.md", "notes/a.md")]);
		const executor = makeExecutor(vault, { cleanupAfterFullApply: true, executionMode: "confirm" });

		const run = executor.execute({ kind: "single-file", sourcePath: set.json });
		await vi.waitFor(() => expect(selectKind(executor.state.get())).toBe("previewing"));
		executor.cancel();
		await run;

		for (const p of [set.json, set.md, set.suggestions]) expect(await vault.exists(p)).toBe(true);
	});

	it("shows the one-time permanent-delete warning when cleanup is on, even without delete_source", async () => {
		const vault = await freshVault();
		await vault.create("inbox/a.md", "a");
		const set = await seedSet(vault, "2026-10-23_a", [makeMoveNote("I01", "inbox/a.md", "notes/a.md")]);
		const notify = vi.fn();
		const markWarned = vi.fn<() => Promise<void>>(async () => {});

		await makeExecutor(vault, { cleanupAfterFullApply: true }, {
			isPermanent: () => true,
			hasWarned: () => false,
			markWarned,
			notify: (msg) => notify(msg),
		}).execute({ kind: "single-file", sourcePath: set.json });

		expect(notify).toHaveBeenCalledWith(PERMANENT_DELETE_WARNING);
		expect(markWarned).toHaveBeenCalledOnce();
	});
});

// ---------------------------------------------------------------------------
// depends_on — the delete gate (wire v3, Tomo spec 036 F5)
//
// Tomo's rule: "Hashi withholds the delete unless every id here is APPLIED
// (AND semantics)". Note APPLIED, not "did not fail" — a dependency that was
// itself skipped has no end-state either, and the delete must wait on it too.
// ---------------------------------------------------------------------------

describe("InstructionExecutor — depends_on delete gate", () => {
	it("F5-AC5: a failing dependency skips the delete and the source note survives", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/ac5_instructions.json`;
		const origin = "inbox/origin-ac5.md";

		// I01 move_note fails (its source does not exist); I05 deletes the
		// origin only if I01 applied.
		const set = makeInstructionSet([
			makeMoveNote("I01", "inbox/missing-ac5.md", "notes/filed-ac5.md"),
			makeDeleteSource("I05", origin, undefined, ["I01"]),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.createFolder("notes");
		await vault.create(origin, "# Origin that must not be deleted");

		const { executor } = makeSingleFileExecutor(vault, set);
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts.failed).toBe(1);
		expect(counts["skipped-dependency"]).toBe(1);
		expect(counts.applied).toBe(0);

		// The whole point: the note is still there.
		expect(await vault.exists(origin)).toBe(true);
		const updated = await vault.readJSON<InstructionSet>(sourcePath);
		expect(updated.actions.find((a) => a.id === "I05")?.applied).not.toBe(true);
	});

	it("an empty depends_on executes the delete — [] is an assertion, not a gap (Q1)", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/empty_dep_instructions.json`;
		const origin = "inbox/origin-empty.md";

		const set = makeInstructionSet([makeDeleteSource("I05", origin, undefined, [])]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create(origin, "# User asked for this to go");

		const { executor } = makeSingleFileExecutor(vault, set);
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts.applied).toBe(1);
		expect(counts["skipped-dependency"]).toBe(0);
		expect(await vault.exists(origin)).toBe(false);
	});

	it("a DANGLING depends_on id skips the delete rather than passing it (Q5)", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/dangling_instructions.json`;
		const origin = "inbox/origin-dangling.md";

		// I99 is not in the set. A malformed producer output — and we refuse to
		// guess which way, because "unknown, therefore proceed" is exactly the
		// failure this field exists to remove.
		const set = makeInstructionSet([makeDeleteSource("I05", origin, undefined, ["I99"])]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create(origin, "# Must survive a malformed set");

		const { executor } = makeSingleFileExecutor(vault, set);
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts["skipped-dependency"]).toBe(1);
		expect(counts.applied).toBe(0);
		expect(await vault.exists(origin)).toBe(true);
	});

	it("cascades TRANSITIVELY — a delete waiting on a SKIPPED action is withheld too", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/transitive_instructions.json`;
		const mocPath = `${INBOX}/moc-tr.md`;
		const origin = "inbox/origin-tr.md";

		// I01 create_moc fails (source missing)
		//   → I02 link_to_moc is skipped-dependency (derived edge)
		//     → I05 delete_source depends_on ["I02"]
		//
		// Pre-fix only outright FAILURES entered the unsatisfied set, so I02's
		// skip did not propagate and this delete EXECUTED — destroying the
		// origin of a note that was never filed. This test is the guard.
		const set = makeInstructionSet([
			makeCreateMoc("I01", mocPath),
			makeLinkToMoc("I02", mocPath, mocPath),
			makeDeleteSource("I05", origin, undefined, ["I02"]),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create(origin, "# Origin whose filing never happened");

		const { executor } = makeSingleFileExecutor(vault, set);
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts.failed).toBe(1);               // I01
		expect(counts["skipped-dependency"]).toBe(2); // I02 AND I05
		expect(await vault.exists(origin)).toBe(true);
	});

	it("F5-AC6: a destination taken since the set was generated leaves the original intact", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/ac6_instructions.json`;
		const staged = "inbox/staged-ac6.md";
		const destination = "notes/taken-ac6.md";
		const origin = "inbox/origin-ac6.md";

		// Tomo saw `destination` free at generation time; by apply time
		// something else occupies it. move_note must fail rather than clobber,
		// and the delete that depends on it must not run.
		const set = makeInstructionSet([
			makeMoveNote("I01", staged, destination),
			makeDeleteSource("I05", origin, undefined, ["I01"]),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.createFolder("notes");
		await vault.create(staged, "# Freshly rendered atomic");
		await vault.create(destination, "# Somebody got here first");
		await vault.create(origin, "# Origin of the atomic");

		const { executor } = makeSingleFileExecutor(vault, set);
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts.failed).toBe(1);
		expect(counts["skipped-dependency"]).toBe(1);

		// Neither the squatter nor the staged file nor the origin was touched.
		expect(await vault.read(destination)).toBe("# Somebody got here first");
		expect(await vault.exists(staged)).toBe(true);
		expect(await vault.exists(origin)).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// after-hook gating (Tomo report 2026-09-21)
//
// docs/hooks.md has always said `after-<action>` "runs after the action's
// handler succeeds". The executor used to invoke it regardless, so a hook
// written against our own published contract wrote into a note the action had
// not touched: a failed `move_note` (destination occupied) fired
// `after-move_note`, which stamped an alias for the un-moved note onto the
// uninvolved occupant.
// ---------------------------------------------------------------------------

describe("InstructionExecutor — after-hook fires only when the handler did not fail", () => {
	/** Phase+kind pairs the hook runner was invoked with. */
	function hookCalls(run: Mock): string[] {
		return run.mock.calls.map(
			(c) => `${c[0] as string}-${(c[1] as Action).action}`,
		);
	}

	it("does NOT run after-<action> when the handler FAILED", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/after_failed_instructions.json`;

		// move_note whose source does not exist → handler returns failed.
		const set = makeInstructionSet([
			makeMoveNote("I01", "inbox/missing.md", "notes/dest.md"),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.createFolder("notes");

		const hookRunner = makeHookRunner();
		const { executor } = makeSingleFileExecutor(vault, set, { hookRunner });
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts.failed).toBe(1);
		// before- still fires (it runs ahead of the handler); after- must not.
		expect(hookCalls(hookRunner.run)).toEqual(["before-move_note"]);
	});

	it("DOES run after-<action> when the handler applied", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/after_applied_instructions.json`;

		const set = makeInstructionSet([
			makeMoveNote("I01", "inbox/note.md", "notes/note.md"),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note.md", "# Note");
		await vault.createFolder("notes");

		const hookRunner = makeHookRunner();
		const { executor } = makeSingleFileExecutor(vault, set, { hookRunner });
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts.applied).toBe(1);
		expect(hookCalls(hookRunner.run)).toEqual(["before-move_note", "after-move_note"]);
	});

	it("DOES run after-<action> for skipped-already — the end-state is present", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/after_skipped_instructions.json`;

		// src absent + dst present → move_note reports skipped-already.
		const set = makeInstructionSet([
			makeMoveNote("I01", "inbox/gone.md", "notes/already-there.md"),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.createFolder("notes");
		await vault.create("notes/already-there.md", "# Already filed");

		const hookRunner = makeHookRunner();
		const { executor } = makeSingleFileExecutor(vault, set, { hookRunner });
		const counts = await executor.execute({ kind: "single-file", sourcePath });

		expect(counts["skipped-already"]).toBe(1);
		expect(hookCalls(hookRunner.run)).toEqual(["before-move_note", "after-move_note"]);
	});

	it("does NOT run after-<action> for a delete withheld by depends_on", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/after_dep_instructions.json`;
		const origin = "inbox/origin-hook.md";

		// I01 fails → I05 is skipped-dependency, which `continue`s before the
		// handler dispatches, so neither phase should fire for it.
		const set = makeInstructionSet([
			makeMoveNote("I01", "inbox/missing-hook.md", "notes/dest-hook.md"),
			makeDeleteSource("I05", origin, undefined, ["I01"]),
		]);

		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.createFolder("notes");
		await vault.create(origin, "# Must survive untouched");

		const hookRunner = makeHookRunner();
		const { executor } = makeSingleFileExecutor(vault, set, { hookRunner });
		await executor.execute({ kind: "single-file", sourcePath });

		expect(hookCalls(hookRunner.run)).toEqual(["before-move_note"]);
		expect(await vault.exists(origin)).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Spec 009: link_to_moc entries sharing a new_section (F5-AC4, F5-AC5)
// ---------------------------------------------------------------------------

describe("InstructionExecutor — link_to_moc entries sharing a new_section", () => {
	const MOC = "notes/moc.md";
	const MOC_BEFORE = "# MOC\n- [[Old]]\n\n> [!info] Footer\n> up:: [[Home]]\n";

	/** One move_note + one link_to_moc per note; the link waits for its move. */
	function makeSectionSet(names: readonly string[]): InstructionSet {
		const moves = names.map((name, i) => makeMoveNote(`I0${i + 1}`, `inbox/${name}.md`, `notes/${name}.md`));
		const links = names.map(
			(name, i): Action => ({
				action: "link_to_moc",
				id: `I1${i + 1}`,
				target_moc: MOC,
				target_moc_path: MOC,
				line_to_add: `- [[${name}]]`,
				anchor: { type: "callout", value: "[!info] Footer" },
				placement: "before",
				new_section: "Topics",
				depends_on: [`I0${i + 1}`],
			}),
		);
		return makeInstructionSet([...moves, ...links]);
	}

	async function run(movable: readonly string[]): Promise<{ counts: Awaited<ReturnType<InstructionExecutor["execute"]>>; moc: string }> {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/section_instructions.json`;
		const set = makeSectionSet(["One", "Two", "Three"]);
		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.createFolder("notes");
		await vault.create(MOC, MOC_BEFORE);
		for (const name of movable) await vault.create(`inbox/${name}.md`, `# ${name}`);

		const { executor } = makeSingleFileExecutor(vault, set);
		const counts = await executor.execute({ kind: "single-file", sourcePath });
		return { counts, moc: await vault.read(MOC) };
	}

	it("F5-AC4: one note cannot be moved → the heading once, the other two entries in id order", async () => {
		const { counts, moc } = await run(["One", "Three"]);

		expect(counts.failed).toBe(1);
		expect(counts["skipped-dependency"]).toBe(1);
		expect(moc).toBe("# MOC\n- [[Old]]\n\n## Topics\n\n- [[One]]\n- [[Three]]\n\n> [!info] Footer\n> up:: [[Home]]\n");
	});

	it("F5-AC5: no note can be moved → no heading, the MOC is untouched", async () => {
		const { counts, moc } = await run([]);

		expect(counts.failed).toBe(3);
		expect(counts["skipped-dependency"]).toBe(3);
		expect(moc).toBe(MOC_BEFORE);
	});
});

// ---------------------------------------------------------------------------
// Path pre-flight: an unsafe path anywhere refuses the whole set
// ---------------------------------------------------------------------------

describe("InstructionExecutor — path pre-flight", () => {
	async function runWith(actions: Action[]): Promise<{ vault: FakeVaultFS; sourcePath: string; reason: string }> {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/paths_instructions.json`;
		const set = makeInstructionSet(actions);
		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");
		await vault.createFolder(".obsidian");
		await vault.create(".obsidian/app.json", "{}");

		const store = new Store<RunState>({ kind: "idle" });
		const reasons: string[] = [];
		store.subscribe((state) => {
			if (state.kind === "validation-failed") reasons.push(...state.perFileFailures.values());
		});
		const executor = new InstructionExecutor({
			vault,
			validator: makeOkValidator(set),
			hookRunner: makeHookRunner(),
			settings: makeSettings(),
			clock: fixedClock,
			store,
			notify: vi.fn(),
		});
		await executor.execute({ kind: "single-file", sourcePath });
		return { vault, sourcePath, reason: reasons.join(" ") };
	}

	it("runs no action of a set that edits a file in .obsidian/", async () => {
		const { vault, sourcePath, reason } = await runWith([
			makeCreateMoc("I01", `${INBOX}/moc-I01.md`),
			{ action: "edit_note_text", id: "I02", path: ".obsidian/app.json", match: "{}", replace: "{\"x\":1}" } as Action,
		]);

		expect(await vault.read(".obsidian/app.json")).toBe("{}");
		expect(await vault.exists(`${INBOX}/moc-I01.md`)).toBe(false);
		const stored = await vault.readJSON<InstructionSet>(sourcePath);
		expect(stored.actions.some((a) => a.applied === true)).toBe(false);
		expect(reason).toContain("I02 edit_note_text.path");
		expect(reason).toContain("protected folder");
	});

	it("runs no action of a set that moves a note outside the vault", async () => {
		const { vault, reason } = await runWith([makeMoveNote("I01", "inbox/note-I01.md", "../escaped.md")]);

		expect(await vault.exists("inbox/note-I01.md")).toBe(true);
		expect(reason).toContain("outside the vault");
	});

	it("keeps the silent batch's run-end notice up when one set was refused", async () => {
		const vault = new FakeVaultFS();
		const good = makeInstructionSet([makeCreateMoc("I01", `${INBOX}/moc-I01.md`)]);
		const bad = makeInstructionSet([makeMoveNote("I02", "inbox/note-I02.md", "../escaped.md")]);
		await vault.createFolder(INBOX);
		await vault.create(`${INBOX}/a_instructions.json`, JSON.stringify(good, null, 2) + "\n");
		await vault.create(`${INBOX}/b_instructions.json`, JSON.stringify(bad, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");
		await vault.create("inbox/note-I02.md", "# Note");

		const notify = vi.fn();
		const executor = new InstructionExecutor({
			vault,
			validator: { validate: (raw: unknown): ValidationOutcome => ({ ok: true, data: raw as InstructionSet }) },
			hookRunner: makeHookRunner(),
			settings: makeSettings({ executionMode: "silent" }),
			clock: fixedClock,
			store: new Store<RunState>({ kind: "idle" }),
			notify,
		});
		await executor.execute({ kind: "batch" });

		expect(await vault.exists(`${INBOX}/moc-I01.md`)).toBe(true);
		expect(await vault.exists("inbox/note-I02.md")).toBe(true);
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("1 set(s) not run"), { sticky: true });
	});

	it("raises no notice for a refused single action: the Instruction Fixer shows the reason", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/single_instructions.json`;
		const set = makeInstructionSet([makeMoveNote("I01", "inbox/note-I01.md", "../escaped.md")]);
		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder("inbox");
		await vault.create("inbox/note-I01.md", "# Note");

		const notify = vi.fn();
		const executor = new InstructionExecutor({
			vault,
			validator: makeOkValidator(set),
			hookRunner: makeHookRunner(),
			settings: makeSettings(),
			clock: fixedClock,
			store: new Store<RunState>({ kind: "idle" }),
			notify,
		});
		const result = await executor.executeAction(sourcePath, "I01");

		expect(notify).not.toHaveBeenCalled();
		expect(await vault.exists("inbox/note-I01.md")).toBe(true);
		expect(JSON.stringify(result)).toContain("outside the vault");
	});

	it("refuses a set that touches the config folder the executor was given", async () => {
		const vault = new FakeVaultFS();
		const sourcePath = `${INBOX}/config_instructions.json`;
		const set = makeInstructionSet([
			{ action: "edit_note_text", id: "I01", path: ".config-vault/app.json", match: "{}", replace: "{\"x\":1}" } as Action,
		]);
		await vault.createFolder(INBOX);
		await vault.create(sourcePath, JSON.stringify(set, null, 2) + "\n");
		await vault.createFolder(".config-vault");
		await vault.create(".config-vault/app.json", "{}");

		const executor = new InstructionExecutor({
			vault,
			validator: makeOkValidator(set),
			hookRunner: makeHookRunner(),
			settings: makeSettings(),
			clock: fixedClock,
			store: new Store<RunState>({ kind: "idle" }),
			notify: vi.fn(),
			configDir: ".config-vault",
		});
		await executor.execute({ kind: "single-file", sourcePath });

		expect(await vault.read(".config-vault/app.json")).toBe("{}");
	});

	it("still runs a set whose paths are all inside the vault", async () => {
		const { vault } = await runWith([makeCreateMoc("I01", `${INBOX}/moc-I01.md`)]);

		expect(await vault.exists(`${INBOX}/moc-I01.md`)).toBe(true);
	});
});
