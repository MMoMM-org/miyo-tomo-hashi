/**
 * Spec 009 T4.6 — single-action invocation (executor level).
 *
 * "Apply anyway" in the Fixer runs one action of a set: silent, with every
 * other pending action of the set held back. So a dependent never runs with
 * it, and the action's own pending dependency withholds it. The caller gets
 * the action's outcome. An action that is not pending (unknown, applied,
 * dropped) or a set that cannot be loaded is answered without a run.
 *
 * Every set here goes through a pass-through validator unless a test names
 * its own, so a later run reads the flags an earlier one persisted.
 *
 * [ref: PRD/F6-AC3; SDD/Internal API Changes, ADR-6; Tomo SDD 052 §6]
 */

import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { InstructionExecutor } from "../../../src/executor/InstructionExecutor.js";
import { markActionDropped } from "../../../src/executor/jsonAppliedWriter.js";
import { Store } from "../../../src/util/store.js";
import type { Clock, RunState, ValidationOutcome } from "../../../src/executor/state.js";
import type { Action, InstructionSet } from "../../../src/schema/types.js";
import { DEFAULT_SETTINGS, type PluginSettings } from "../../../src/types/index.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const INBOX = "tomo-inbox";
const DAILY = "daily/2026-12-29.md";
const fixedClock: Clock = { now: () => new Date("2026-12-29T10:00:00") };

type Extra = Partial<{ applied: boolean; dropped: true; depends_on: readonly string[]; expected_body_sha256: string }>;

function move(id: string, source: string, destination: string, extra: Extra = {}): Action {
	return { action: "move_note", id, source, destination, title: id, ...extra } as Action;
}

/** An inline-field tracker change that expects `expected` in the note. */
function tracker(id: string, field: string, value: string, expected: string, extra: Extra = {}): Action {
	return {
		action: "update_tracker",
		id,
		daily_note_path: DAILY,
		date: "2026-12-29",
		field,
		value,
		syntax: "inline_field",
		expected_value: expected,
		...extra,
	} as Action;
}

function deletion(id: string, sourcePath: string, dependsOn: readonly string[], extra: Extra = {}): Action {
	return { action: "delete_source", id, source_path: sourcePath, reason: "approved", depends_on: dependsOn, ...extra } as Action;
}

interface Harness {
	readonly vault: FakeVaultFS;
	readonly executor: InstructionExecutor;
	readonly json: string;
	readonly md: string;
	readonly suggestions: string;
	readonly hookRun: Mock;
	readonly preApprove: Mock;
	readonly notify: Mock;
	/** Every state the store went through, in order. */
	readonly states: RunState[];
	action(id: string): Promise<Action | undefined>;
	runLogs(): Promise<string[]>;
}

/** A vault with one set (`.json`, `.md` peer, suggestions doc named in `tomo.sources`). */
async function harness(
	actions: Action[],
	options: {
		settings?: Partial<PluginSettings>;
		validate?: (raw: unknown) => ValidationOutcome;
		extraSources?: readonly string[];
	} = {},
): Promise<Harness> {
	const vault = new FakeVaultFS();
	for (const folder of [INBOX, "inbox", "notes", "daily"]) await vault.createFolder(folder);
	const json = `${INBOX}/2026-12-29_a_instructions.json`;
	const md = `${INBOX}/2026-12-29_a_instructions.md`;
	const suggestions = `${INBOX}/2026-12-29_a_suggestions.md`;
	const set = {
		schema_version: "5",
		type: "tomo-instructions",
		generated: "2026-12-29T10:00:00Z",
		profile: null,
		actions,
	};
	await vault.create(json, JSON.stringify(set, null, 2) + "\n");
	await vault.create(md, "# Instructions");
	await vault.create(suggestions, "# Suggestions");
	vault.seedFrontMatter(md, {
		tomo: {
			doc_type: "instructions",
			state: "pending-apply",
			sources: [suggestions, ...(options.extraSources ?? [])].map((path) => ({ path })),
		},
	});

	const hookRun = vi.fn().mockResolvedValue({ kind: "ok" });
	const preApprove = vi.fn().mockResolvedValue(undefined);
	const notify = vi.fn();
	const store = new Store<RunState>({ kind: "idle" });
	const states: RunState[] = [];
	store.subscribe((state) => states.push(state));
	const executor = new InstructionExecutor({
		vault,
		validator: {
			validate: options.validate ?? ((raw: unknown): ValidationOutcome => ({ ok: true, data: raw as InstructionSet })),
		},
		hookRunner: { run: hookRun, preApprove },
		// Confirm mode on purpose: a single-action run must not wait at a preview.
		settings: { ...DEFAULT_SETTINGS, tomoInboxFolder: INBOX, executionMode: "confirm", ...options.settings },
		clock: fixedClock,
		store,
		notify,
	});

	return {
		vault,
		executor,
		json,
		md,
		suggestions,
		hookRun,
		preApprove,
		notify,
		states,
		async action(id) {
			return (await vault.readJSON<InstructionSet>(json)).actions.find((a) => a.id === id);
		},
		async runLogs() {
			return (await vault.list(INBOX)).filter((p) => p.includes("tomo-hashi-run-log"));
		},
	};
}

/** `[phase, action id]` of every hook call. */
function hookCalls(h: Harness): Array<[string, string]> {
	return h.hookRun.mock.calls.map(([phase, action]) => [phase as string, (action as Action).id]);
}

/** Console warnings of one callback, one joined line per call. */
async function warningsOf(fn: () => Promise<unknown>): Promise<string[]> {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	try {
		await fn();
		return warn.mock.calls.map((args) => args.join(" "));
	} finally {
		warn.mockRestore();
	}
}

// ---------------------------------------------------------------------------
// The one action
// ---------------------------------------------------------------------------

describe("executeAction — runs one action of a set", () => {
	/** I01 and I02 are independent; D01 waits for I01. */
	async function threeActions(settings: Partial<PluginSettings> = {}): Promise<Harness> {
		const h = await harness(
			[
				move("I01", "inbox/a.md", "notes/a.md"),
				move("I02", "inbox/b.md", "notes/b.md"),
				deletion("D01", "inbox/origin.md", ["I01"]),
			],
			{ settings },
		);
		await h.vault.create("inbox/a.md", "a");
		await h.vault.create("inbox/b.md", "b");
		await h.vault.create("inbox/origin.md", "origin");
		return h;
	}

	it("F6-AC3: only the target runs and its outcome is returned", async () => {
		const h = await threeActions();

		const outcome = await h.executor.executeAction(h.json, "I01");

		expect(outcome).toEqual({ kind: "applied" });
		expect(await h.vault.exists("notes/a.md")).toBe(true);
		expect(await h.vault.exists("inbox/b.md")).toBe(true); // I02 did not run
		expect((await h.action("I01"))?.applied).toBe(true);
		expect((await h.action("I02"))?.applied).toBeUndefined();
	});

	it("F6-AC3: a dependent waits for the next run of the set, which then carries it out", async () => {
		const h = await threeActions({ executionMode: "silent" });

		await h.executor.executeAction(h.json, "I01");

		expect(await h.vault.exists("inbox/origin.md")).toBe(true); // D01 did not run
		expect((await h.action("D01"))?.applied).toBeUndefined();

		const counts = await h.executor.execute({ kind: "single-file", sourcePath: h.json });

		expect(counts.applied).toBe(2); // I02 and D01
		expect(await h.vault.exists("inbox/origin.md")).toBe(false);
	});

	it("the action's own pending dependency withholds it", async () => {
		const h = await threeActions();

		const outcome = await h.executor.executeAction(h.json, "D01");

		expect(outcome).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
		expect(await h.vault.exists("inbox/origin.md")).toBe(true);
		expect(await h.vault.exists("inbox/a.md")).toBe(true); // the dependency did not run either
		expect((await h.action("D01"))?.applied).toBeUndefined();
		expect(h.hookRun).not.toHaveBeenCalled();
	});

	it("a dependency that is already applied lets it run", async () => {
		const h = await harness([
			move("I01", "inbox/a.md", "notes/a.md", { applied: true }),
			deletion("D01", "inbox/origin.md", ["I01"]),
		]);
		await h.vault.create("inbox/origin.md", "origin");

		expect(await h.executor.executeAction(h.json, "D01")).toEqual({ kind: "applied" });
		expect(await h.vault.exists("inbox/origin.md")).toBe(false);
	});

	it("a dropped dependency withholds it", async () => {
		const h = await harness([
			move("I01", "inbox/a.md", "notes/a.md", { dropped: true }),
			move("I02", "inbox/b.md", "notes/b.md"),
			deletion("D01", "inbox/origin.md", ["I01"]),
		]);
		await h.vault.create("inbox/origin.md", "origin");

		expect(await h.executor.executeAction(h.json, "D01")).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
		expect(await h.vault.exists("inbox/origin.md")).toBe(true);
	});

	it("a refusal comes back as the outcome and nothing is written", async () => {
		const h = await harness([tracker("T01", "mood", "good", "bad")]);
		await h.vault.create(DAILY, "# Daily\nmood:: changed\n");

		let outcome: unknown;
		await warningsOf(async () => {
			outcome = await h.executor.executeAction(h.json, "T01");
		});

		expect(outcome).toMatchObject({ kind: "failed", refusal: { field: "expected_value", path: DAILY } });
		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: changed\n");
		expect((await h.action("T01"))?.applied).toBeUndefined();
	});

	it("the instructions note is accepted in place of the set file", async () => {
		const h = await threeActions();

		expect(await h.executor.executeAction(h.md, "I02")).toEqual({ kind: "applied" });
		expect(await h.vault.exists("notes/b.md")).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Silent, with hooks and the ledger as in any run
// ---------------------------------------------------------------------------

describe("executeAction — a silent run like any other", () => {
	it("is silent whatever the execution mode setting says: no preview, straight back to idle", async () => {
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md"), move("I02", "inbox/b.md", "notes/b.md")]);
		await h.vault.create("inbox/a.md", "a");

		// Would never resolve in confirm mode: nobody calls proceed().
		await h.executor.executeAction(h.json, "I01");

		expect(h.states.map((s) => s.kind)).not.toContain("previewing");
		expect(h.states.every((s) => !("mode" in s) || s.mode === "silent")).toBe(true);
		expect(h.states.at(-1)).toEqual({ kind: "idle" });
		const summary = h.states.find((s) => s.kind === "summary");
		expect(summary?.kind === "summary" ? summary.records.map((r) => r.id) : null).toEqual(["I01"]);
	});

	it("hooks run around the one action only", async () => {
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md"), tracker("T01", "mood", "good", "bad")]);
		await h.vault.create("inbox/a.md", "a");
		await h.vault.create(DAILY, "# Daily\nmood:: bad\n");

		await h.executor.executeAction(h.json, "T01");

		expect(hookCalls(h)).toEqual([
			["before", "T01"],
			["after", "T01"],
		]);
		expect(h.preApprove).toHaveBeenCalledWith(["update_tracker"]);
	});

	it("a failing before-hook fails the action and nothing is written", async () => {
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md")]);
		await h.vault.create("inbox/a.md", "a");
		h.hookRun.mockResolvedValue({ kind: "failed", reason: "hook said no" });

		let outcome: unknown;
		await warningsOf(async () => {
			outcome = await h.executor.executeAction(h.json, "I01");
		});

		expect(outcome).toEqual({ kind: "failed", reason: "hook said no" });
		expect(await h.vault.exists("inbox/a.md")).toBe(true);
	});

	it("the ledger runs around the one action: a deferred action's expectation follows the change", async () => {
		const h = await harness([tracker("T01", "mood", "good", "bad"), tracker("T02", "mood", "great", "bad")]);
		await h.vault.create(DAILY, "# Daily\nmood:: bad\n");

		expect(await h.executor.executeAction(h.json, "T01")).toEqual({ kind: "applied" });

		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: good\n");
		const deferred = (await h.action("T02")) as { expected_value?: string; applied?: boolean };
		expect(deferred.expected_value).toBe("good"); // saved with T01's applied flag
		expect(deferred.applied).toBeUndefined();

		// The next single-action run holds against the replaced expectation.
		expect(await h.executor.executeAction(h.json, "T02")).toEqual({ kind: "applied" });
		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: great\n");
	});

	it("writes a run log and the run-end notice like a silent run", async () => {
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md"), move("I02", "inbox/b.md", "notes/b.md")]);
		await h.vault.create("inbox/a.md", "a");

		await h.executor.executeAction(h.json, "I01");

		const logs = await h.runLogs();
		expect(logs).toHaveLength(1);
		const log = await h.vault.read(logs[0] as string);
		expect(log).toContain("I01");
		expect(log).not.toContain("I02");
		expect(h.notify).toHaveBeenCalledWith("Hashi run complete — 1 applied, 0 failed");
	});

	it("marks its run log as the log of that one action; a run of the set does not", async () => {
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md"), move("I02", "inbox/b.md", "notes/b.md")], {
			settings: { executionMode: "silent" },
		});
		await h.vault.create("inbox/a.md", "a");
		await h.vault.create("inbox/b.md", "b");

		await h.executor.executeAction(h.json, "I01");
		const [single] = await h.runLogs();
		await h.executor.execute({ kind: "single-file", sourcePath: h.json });
		const full = (await h.runLogs()).find((p) => p !== single);

		expect((await h.vault.read(single as string)).split("\n")).toContain("single_action: I01");
		expect(await h.vault.read(full as string)).not.toContain("single_action");
	});
});

// ---------------------------------------------------------------------------
// Answered without a run
// ---------------------------------------------------------------------------

describe("executeAction — answered without a run", () => {
	/** Nothing ran: no hook, no run log, no notice, no state change, set untouched. */
	async function expectNoRun(h: Harness, before: string): Promise<void> {
		expect(h.hookRun).not.toHaveBeenCalled();
		expect(h.preApprove).not.toHaveBeenCalled();
		expect(await h.runLogs()).toEqual([]);
		expect(h.notify).not.toHaveBeenCalled();
		expect(h.states.filter((s) => s.kind !== "idle")).toEqual([]);
		expect(await h.vault.read(h.json)).toBe(before);
	}

	async function pendingBeside(action: Action): Promise<Harness> {
		const h = await harness([action, move("I02", "inbox/b.md", "notes/b.md")]);
		await h.vault.create("inbox/a.md", "a");
		await h.vault.create("inbox/b.md", "b");
		return h;
	}

	it("an unknown id → failed, nothing runs", async () => {
		const h = await pendingBeside(move("I01", "inbox/a.md", "notes/a.md"));
		const before = await h.vault.read(h.json);

		expect(await h.executor.executeAction(h.json, "I99")).toEqual({
			kind: "failed",
			reason: "Action I99 not found in source",
		});
		await expectNoRun(h, before);
		expect(await h.vault.exists("inbox/a.md")).toBe(true);
		expect(await h.vault.exists("inbox/b.md")).toBe(true);
	});

	it("an applied action → skipped-already, not run again", async () => {
		const h = await pendingBeside(move("I01", "inbox/a.md", "notes/a.md", { applied: true }));
		const before = await h.vault.read(h.json);

		expect(await h.executor.executeAction(h.json, "I01")).toEqual({ kind: "skipped-already" });
		await expectNoRun(h, before);
		expect(await h.vault.exists("inbox/a.md")).toBe(true);
	});

	it("a dropped action → failed, never run", async () => {
		const h = await pendingBeside(move("I01", "inbox/a.md", "notes/a.md", { dropped: true }));
		const before = await h.vault.read(h.json);

		expect(await h.executor.executeAction(h.json, "I01")).toEqual({
			kind: "failed",
			reason: "Action I01 is dropped",
		});
		await expectNoRun(h, before);
		expect(await h.vault.exists("inbox/a.md")).toBe(true);
	});

	it("a set that fails validation → failed with the validation message, nothing runs", async () => {
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md")], {
			validate: () => ({ ok: false, message: "/actions/0: move_note lacks title" }),
		});
		await h.vault.create("inbox/a.md", "a");

		expect(await h.executor.executeAction(h.json, "I01")).toEqual({
			kind: "failed",
			reason: "/actions/0: move_note lacks title",
		});
		expect(await h.vault.exists("inbox/a.md")).toBe(true);
		expect(h.hookRun).not.toHaveBeenCalled();
		expect(await h.runLogs()).toEqual([]);
		// The existing silent path for a set that cannot be used.
		expect(h.states.map((s) => s.kind)).toEqual(["idle", "preparing", "validation-failed", "idle"]);
	});

	it("a path that is not a set → failed, nothing runs", async () => {
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md")]);

		const outcome = await h.executor.executeAction(`${INBOX}/missing_instructions.json`, "I01");

		expect(outcome.kind).toBe("failed");
		expect(outcome.kind === "failed" ? outcome.reason : "").toMatch(/^read failed: /);
		expect(h.hookRun).not.toHaveBeenCalled();
		expect(await h.runLogs()).toEqual([]);
	});

	it("a run that hands back no outcome → failed with that cause, not 'not found'", async () => {
		// Unreachable today: every path of a single-action run sets an outcome.
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md")]);
		const internals = h.executor as unknown as { locked: () => Promise<{ counts: object }> };
		vi.spyOn(internals, "locked").mockResolvedValue({ counts: {} });

		expect(await h.executor.executeAction(h.json, "I01")).toEqual({
			kind: "failed",
			reason: "Action I01 produced no outcome",
		});
	});

	it("refused while a run is active: failed, and the active run is not disturbed", async () => {
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md"), move("I02", "inbox/b.md", "notes/b.md")]);
		await h.vault.create("inbox/a.md", "a");
		await h.vault.create("inbox/b.md", "b");

		// Confirm mode: the run waits at the preview until proceed().
		const active = h.executor.execute({ kind: "single-file", sourcePath: h.json });
		await vi.waitFor(() => expect(h.states.at(-1)?.kind).toBe("previewing"));

		expect(await h.executor.executeAction(h.json, "I01")).toEqual({
			kind: "failed",
			reason: "Execution already in progress",
		});
		expect(h.notify).toHaveBeenCalledWith("Execution already in progress");
		expect(await h.vault.exists("inbox/a.md")).toBe(true);

		h.executor.proceed();
		expect((await active).applied).toBe(2);
	});

	it("says whether a run is active, without starting or disturbing one", async () => {
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md")]);
		await h.vault.create("inbox/a.md", "a");
		expect(h.executor.busy).toBe(false);

		const active = h.executor.execute({ kind: "single-file", sourcePath: h.json });
		expect(h.executor.busy).toBe(true);
		await vi.waitFor(() => expect(h.states.at(-1)?.kind).toBe("previewing"));
		expect(h.executor.busy).toBe(true);
		expect(h.notify).not.toHaveBeenCalled();

		h.executor.proceed();
		expect((await active).applied).toBe(1);
		expect(h.executor.busy).toBe(false);
	});

	it("refuses a run while the single action is active", async () => {
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md"), move("I02", "inbox/b.md", "notes/b.md")]);
		await h.vault.create("inbox/a.md", "a");
		await h.vault.create("inbox/b.md", "b");

		const single = h.executor.executeAction(h.json, "I01");
		const counts = await h.executor.execute({ kind: "single-file", sourcePath: h.json });

		expect(counts.applied).toBe(0);
		expect(h.notify).toHaveBeenCalledWith("Execution already in progress");
		expect(await single).toEqual({ kind: "applied" });
		expect(await h.vault.exists("inbox/b.md")).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Clean-up: the same gate as any run
// ---------------------------------------------------------------------------

describe("executeAction — clean-up after the set is fully handled", () => {
	const cleanupOn = { cleanupAfterFullApply: true };

	it("the last open action of a set → the set is cleaned up", async () => {
		const h = await harness(
			[move("I01", "inbox/a.md", "notes/a.md", { applied: true }), tracker("T01", "mood", "good", "bad")],
			{ settings: cleanupOn },
		);
		await h.vault.create(DAILY, "# Daily\nmood:: bad\n");

		expect(await h.executor.executeAction(h.json, "T01")).toEqual({ kind: "applied" });

		for (const p of [h.json, h.md, h.suggestions]) expect(await h.vault.exists(p)).toBe(false);
	});

	it("another action still waits → no clean-up, the set stays for its next run", async () => {
		const h = await harness(
			[move("I01", "inbox/a.md", "notes/a.md"), deletion("D01", "inbox/origin.md", ["I01"])],
			{ settings: cleanupOn },
		);
		await h.vault.create("inbox/a.md", "a");
		await h.vault.create("inbox/origin.md", "origin");

		expect(await h.executor.executeAction(h.json, "I01")).toEqual({ kind: "applied" });

		for (const p of [h.json, h.md, h.suggestions, "inbox/origin.md"]) expect(await h.vault.exists(p)).toBe(true);
	});

	it("withheld by its own pending dependency → no clean-up", async () => {
		const h = await harness(
			[move("I01", "inbox/a.md", "notes/a.md"), deletion("D01", "inbox/origin.md", ["I01"])],
			{ settings: cleanupOn },
		);
		await h.vault.create("inbox/origin.md", "origin");

		expect(await h.executor.executeAction(h.json, "D01")).toMatchObject({ kind: "skipped-dependency" });

		for (const p of [h.json, h.md, h.suggestions, "inbox/origin.md"]) expect(await h.vault.exists(p)).toBe(true);
	});

	it("an action that is not pending never triggers the clean-up", async () => {
		const h = await harness([move("I01", "inbox/a.md", "notes/a.md", { applied: true })], { settings: cleanupOn });

		expect(await h.executor.executeAction(h.json, "I01")).toEqual({ kind: "skipped-already" });

		for (const p of [h.json, h.md, h.suggestions]) expect(await h.vault.exists(p)).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// A drop that lands while the run works
// ---------------------------------------------------------------------------

describe("a drop that lands between the run's read and its flush", () => {
	const PEER = [
		"# Instructions",
		"",
		"### I01",
		"- [ ] Applied",
		"",
		"### I02",
		"- [ ] Applied",
		"",
	].join("\n");

	it("the dropped action gets no applied flag and no tick; the others get both", async () => {
		const h = await harness(
			[move("I01", "inbox/a.md", "notes/a.md"), move("I02", "inbox/b.md", "notes/b.md")],
			{ settings: { executionMode: "silent" } },
		);
		await h.vault.create("inbox/a.md", "a");
		await h.vault.create("inbox/b.md", "b");
		await h.vault.process(h.md, () => PEER);
		// The run has read the set by the time its first hook runs: the drop
		// lands after the read and before the applied flush.
		h.hookRun.mockImplementationOnce(async () => {
			await markActionDropped(h.vault, h.json, "I01");
			return { kind: "ok" };
		});

		await h.executor.execute({ kind: "single-file", sourcePath: h.json });

		expect(await h.vault.exists("notes/a.md")).toBe(true); // the run did carry I01 out
		const dropped = await h.action("I01");
		expect(dropped?.dropped).toBe(true);
		expect(dropped?.applied).toBeUndefined();
		expect((await h.action("I02"))?.applied).toBe(true);
		expect(await h.vault.read(h.md)).toBe(
			PEER.replace("### I02\n- [ ] Applied", "### I02\n- [x] Applied"),
		);
	});
});

describe("executeAction — acceptedTextAtTop (#257)", () => {
	const BODY_SHA = createHash("sha256").update("Body", "utf8").digest("hex");
	const TOP_TEXT = "---\nA paragraph\n---\nBody\n";

	async function twoDeletions(): Promise<Harness> {
		const h = await harness([
			deletion("D01", "inbox/a.md", [], { expected_body_sha256: BODY_SHA }),
			deletion("D02", "inbox/b.md", [], { expected_body_sha256: BODY_SHA }),
		]);
		await h.vault.create("inbox/a.md", TOP_TEXT);
		await h.vault.create("inbox/b.md", TOP_TEXT);
		return h;
	}

	it("without the option, the text_at_top refusal stands", async () => {
		const h = await twoDeletions();

		const outcome = await h.executor.executeAction(h.json, "D01");

		expect(outcome.kind === "failed" ? outcome.refusal : outcome).toEqual({ field: "text_at_top", path: "inbox/a.md" });
		expect(await h.vault.exists("inbox/a.md")).toBe(true);
	});

	it("with the option, the one action deletes its source", async () => {
		const h = await twoDeletions();

		const outcome = await h.executor.executeAction(h.json, "D01", { acceptedTextAtTop: "A paragraph" });

		expect(outcome).toEqual({ kind: "applied" });
		expect(await h.vault.exists("inbox/a.md")).toBe(false);
		expect(await h.vault.exists("inbox/b.md")).toBe(true);
	});

	it("another text than the accepted one is refused again", async () => {
		const h = await twoDeletions();

		const outcome = await h.executor.executeAction(h.json, "D01", { acceptedTextAtTop: "What I saw before" });

		expect(outcome.kind === "failed" ? outcome.refusal?.field : outcome.kind).toBe("text_at_top");
		expect(await h.vault.exists("inbox/a.md")).toBe(true);
	});

	it("the next run of the set checks again: the other source is refused", async () => {
		const h = await twoDeletions();
		await h.executor.executeAction(h.json, "D01", { acceptedTextAtTop: "A paragraph" });

		const outcome = await h.executor.executeAction(h.json, "D02");

		expect(outcome.kind === "failed" ? outcome.refusal?.field : outcome.kind).toBe("text_at_top");
		expect(await h.vault.exists("inbox/b.md")).toBe(true);
	});
});
