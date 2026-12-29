/**
 * Spec 009 T4.4 — the expectation ledger.
 *
 * A change the set itself makes must not make a later guarded action of the
 * same set refuse: the expectation is replaced by what is there after the
 * earlier action, in the run and in the set file. Everything else stays a
 * conflict: the user's edit before the run, a hook's edit, a text change
 * across a rename, another set's change.
 *
 * The first part drives the ledger directly; the second runs whole sets
 * through the executor with a pass-through validator, so a second run reads
 * what the first one persisted. `FakeVaultFS.rename` rewrites no links, so the
 * rename tests rewrite the linking note the way Obsidian's "Update links"
 * does.
 *
 * [ref: PRD/F5-AC7, F5-AC8, F5-AC9, F7-AC3; SDD/Complex Logic; ADR-3, ADR-4]
 */

import { describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { ExpectationLedger, type LedgerSource } from "../../../src/executor/expectationLedger.js";
import { EXPECTATIONS } from "../../../src/actions/guards/expectations.js";
import { InstructionExecutor } from "../../../src/executor/InstructionExecutor.js";
import { Store } from "../../../src/util/store.js";
import type { ActionOutcome, Clock, RunState, ValidationOutcome } from "../../../src/executor/state.js";
import type { HookOutcome } from "../../../src/hooks/HookRunner.js";
import type { Action, InstructionSet } from "../../../src/schema/types.js";
import { DEFAULT_SETTINGS } from "../../../src/types/index.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const INBOX = "tomo-inbox";
const SET = `${INBOX}/2026-12-29_a_instructions.json`;
const TOPIC = "notes/Topic.md";
const DAILY = "daily/2026-12-29.md";
const fixedClock: Clock = { now: () => new Date("2026-12-29T10:00:00") };
const APPLIED: ActionOutcome = { kind: "applied" };

function move(id: string, source: string, destination: string): Action {
	return { action: "move_note", id, source, destination, title: id } as Action;
}

function editText(id: string, path: string, match: string, replace: string): Action {
	return { action: "edit_note_text", id, path, match, replace } as Action;
}

/** Rewrites the `up::` line of `path` to `line`, expecting `expected` there. */
function relationship(id: string, path: string, line: string, expected: string): Action {
	return { action: "add_relationship", id, target_moc_path: path, marker: "up::", line, expected_line: expected } as Action;
}

function tracker(id: string, path: string, field: string, value: string, expected: string): Action {
	return {
		action: "update_tracker",
		id,
		daily_note_path: path,
		date: "2026-12-29",
		field,
		value,
		syntax: "inline_field",
		expected_value: expected,
	} as Action;
}

function source(fileId: string, actions: Action[], schemaVersion = "5"): LedgerSource {
	return { fileId, instructionSet: { schema_version: schemaVersion as InstructionSet["schema_version"], actions } };
}

function refsOf(...sources: LedgerSource[]): { fileId: string; id: string }[] {
	return sources.flatMap((s) => s.instructionSet.actions.map((a) => ({ fileId: s.fileId, id: a.id })));
}

/** How often `vault.read` was called for `path`. */
function readsOf(read: Mock, path: string): number {
	return read.mock.calls.filter(([p]) => p === path).length;
}

// ---------------------------------------------------------------------------
// The ledger on its own
// ---------------------------------------------------------------------------

describe("ExpectationLedger", () => {
	async function vaultWith(files: Record<string, string>): Promise<{ vault: FakeVaultFS; read: Mock }> {
		const vault = new FakeVaultFS();
		for (const [path, content] of Object.entries(files)) await vault.create(path, content);
		const read = vi.spyOn(vault, "read") as unknown as Mock;
		return { vault, read };
	}

	it("replaces an expectation an earlier action of the set changed, and records the patch", async () => {
		const { vault, read } = await vaultWith({ [TOPIC]: "# Topic\nup:: [[Home]] (draft)\n" });
		const edit = editText("I01", TOPIC, "(draft)", "(final)");
		const rel = relationship("I02", TOPIC, "up:: [[Home]] (final) [[Hub]]", "up:: [[Home]] (draft)");
		const set = source(SET, [edit, rel]);
		const ledger = ExpectationLedger.build(vault, [set], refsOf(set));
		const ref = { fileId: SET, id: "I01" };

		const before = await ledger.snapshot(ref, edit);
		await vault.process(TOPIC, (c) => c.replace("(draft)", "(final)"));
		await ledger.reconcile(ref, edit, APPLIED, before);

		expect(ledger.current({ fileId: SET, id: "I02" })).toMatchObject({ expected_line: "up:: [[Home]] (final)" });
		expect(ledger.patchesByFile().get(SET)?.get("I02")).toEqual({ expected_line: "up:: [[Home]] (final)" });
		// One read before, one after.
		expect(readsOf(read, TOPIC)).toBe(2);
	});

	it("replaces nothing when the earlier action was not applied", async () => {
		const { vault } = await vaultWith({ [TOPIC]: "up:: [[Home]] (draft)\n" });
		const edit = editText("I01", TOPIC, "(draft)", "(final)");
		const rel = relationship("I02", TOPIC, "up:: [[Hub]]", "up:: [[Home]] (draft)");
		const set = source(SET, [edit, rel]);
		const ref = { fileId: SET, id: "I01" };

		for (const outcome of [
			{ kind: "failed", reason: "x" },
			{ kind: "skipped-already" },
		] satisfies ActionOutcome[]) {
			const ledger = ExpectationLedger.build(vault, [set], refsOf(set));
			const before = await ledger.snapshot(ref, edit);
			await vault.process(TOPIC, () => "up:: [[Home]] (someone else)\n");
			await ledger.reconcile(ref, edit, outcome, before);
			expect(ledger.patchesByFile().size).toBe(0);
			await vault.process(TOPIC, () => "up:: [[Home]] (draft)\n");
		}
	});

	it("does not read a note the action cannot change, nor one without a pending expectation", async () => {
		const { vault, read } = await vaultWith({
			[TOPIC]: "up:: [[Home]]\n",
			[DAILY]: "mood:: bad\n",
			"notes/Plain.md": "plain (draft)\n",
		});
		const editPlain = editText("I01", "notes/Plain.md", "(draft)", "(final)");
		const editDaily = editText("I02", DAILY, "bad", "ok");
		const rel = relationship("I03", TOPIC, "up:: [[Hub]]", "up:: [[Home]]");
		const track = tracker("I04", DAILY, "mood", "good", "bad");
		const set = source(SET, [editPlain, editDaily, rel, track]);
		const ledger = ExpectationLedger.build(vault, [set], refsOf(set));

		const plainRef = { fileId: SET, id: "I01" };
		await ledger.reconcile(plainRef, editPlain, APPLIED, await ledger.snapshot(plainRef, editPlain));
		expect(read).not.toHaveBeenCalled();

		const dailyRef = { fileId: SET, id: "I02" };
		await ledger.reconcile(dailyRef, editDaily, APPLIED, await ledger.snapshot(dailyRef, editDaily));
		expect(readsOf(read, DAILY)).toBe(2);
		expect(readsOf(read, TOPIC)).toBe(0);
	});

	it("leaves the action's own entry out", async () => {
		const { vault, read } = await vaultWith({ [TOPIC]: "up:: [[Home]]\n" });
		const rel = relationship("I01", TOPIC, "up:: [[Hub]]", "up:: [[Home]]");
		const set = source(SET, [rel]);
		const ledger = ExpectationLedger.build(vault, [set], refsOf(set));
		const ref = { fileId: SET, id: "I01" };

		const before = await ledger.snapshot(ref, rel);
		await vault.process(TOPIC, () => "up:: [[Hub]]\n");
		await ledger.reconcile(ref, rel, APPLIED, before);

		expect(read).not.toHaveBeenCalled();
		expect(ledger.patchesByFile().size).toBe(0);
	});

	it("after a rename reads every note with a pending expectation and absorbs a link-only difference", async () => {
		const { vault, read } = await vaultWith({
			[TOPIC]: "up:: [[Old]] [[Home]]\n",
			[DAILY]: "mood:: bad\n",
			"notes/Old.md": "old",
		});
		const mv = move("I01", "notes/Old.md", "Areas/New.md");
		const rel = relationship("I02", TOPIC, "up:: [[Areas/New|Old]] [[Home]] [[Hub]]", "up:: [[Old]] [[Home]]");
		const track = tracker("I03", DAILY, "mood", "good", "bad");
		const set = source(SET, [mv, rel, track]);
		const ledger = ExpectationLedger.build(vault, [set], refsOf(set));
		const ref = { fileId: SET, id: "I01" };

		const before = await ledger.snapshot(ref, mv);
		await vault.process(TOPIC, () => "up:: [[Areas/New|Old]] [[Home]]\n");
		await ledger.reconcile(ref, mv, APPLIED, before);

		expect(ledger.patchesByFile().get(SET)).toEqual(
			new Map([["I02", { expected_line: "up:: [[Areas/New|Old]] [[Home]]" }]]),
		);
		expect(readsOf(read, TOPIC)).toBe(2);
		expect(readsOf(read, DAILY)).toBe(2);
	});

	it("after a rename keeps the expectation when more than link targets changed", async () => {
		const { vault } = await vaultWith({ [TOPIC]: "up:: [[Old]] [[Home]]\n", [DAILY]: "mood:: bad\n" });
		const mv = move("I01", "notes/Old.md", "Areas/New.md");
		const rel = relationship("I02", TOPIC, "up:: [[Hub]]", "up:: [[Old]] [[Home]]");
		// A tracker value has no link in it: any change across a rename is an edit.
		const track = tracker("I03", DAILY, "mood", "good", "bad");
		const set = source(SET, [mv, rel, track]);
		const ledger = ExpectationLedger.build(vault, [set], refsOf(set));
		const ref = { fileId: SET, id: "I01" };

		const before = await ledger.snapshot(ref, mv);
		await vault.process(TOPIC, () => "up:: [[Areas/New|Old]] [[Home]] [[Inbox]]\n");
		await vault.process(DAILY, () => "mood:: worse\n");
		await ledger.reconcile(ref, mv, APPLIED, before);

		expect(ledger.patchesByFile().size).toBe(0);
		expect(ledger.current({ fileId: SET, id: "I02" })).toBe(rel);
	});

	it("never replaces an expectation that did not hold before the action", async () => {
		const { vault } = await vaultWith({ [TOPIC]: "up:: [[Home]] [[Inbox]] (draft)\n" });
		const edit = editText("I01", TOPIC, "(draft)", "(final)");
		const rel = relationship("I02", TOPIC, "up:: [[Hub]]", "up:: [[Home]] (draft)");
		const set = source(SET, [edit, rel]);
		const ledger = ExpectationLedger.build(vault, [set], refsOf(set));
		const ref = { fileId: SET, id: "I01" };

		const before = await ledger.snapshot(ref, edit);
		await vault.process(TOPIC, (c) => c.replace("(draft)", "(final)"));
		await ledger.reconcile(ref, edit, APPLIED, before);

		expect(before.size).toBe(0);
		expect(ledger.patchesByFile().size).toBe(0);
	});

	it("never replaces an expectation whose note was missing before the action", async () => {
		const { vault } = await vaultWith({ "notes/Old.md": "mood:: bad\n" });
		const mv = move("I01", "notes/Old.md", "notes/New.md");
		const track = tracker("I02", "notes/New.md", "mood", "good", "fine");
		const set = source(SET, [mv, track]);
		const ledger = ExpectationLedger.build(vault, [set], refsOf(set));
		const ref = { fileId: SET, id: "I01" };

		const before = await ledger.snapshot(ref, mv);
		await vault.rename("notes/Old.md", "notes/New.md");
		await ledger.reconcile(ref, mv, APPLIED, before);

		expect(before.size).toBe(0);
		expect(ledger.patchesByFile().size).toBe(0);
	});

	it("keeps another set's expectation: its change is a conflict there", async () => {
		const { vault, read } = await vaultWith({ [TOPIC]: "up:: [[Home]] (draft)\n" });
		const other = `${INBOX}/2026-12-29_b_instructions.json`;
		const edit = editText("I01", TOPIC, "(draft)", "(final)");
		const rel = relationship("I01", TOPIC, "up:: [[Hub]]", "up:: [[Home]] (draft)");
		const setA = source(SET, [edit]);
		const setB = source(other, [rel]);
		const ledger = ExpectationLedger.build(vault, [setA, setB], refsOf(setA, setB));
		const ref = { fileId: SET, id: "I01" };

		const before = await ledger.snapshot(ref, edit);
		await vault.process(TOPIC, (c) => c.replace("(draft)", "(final)"));
		await ledger.reconcile(ref, edit, APPLIED, before);

		expect(ledger.patchesByFile().size).toBe(0);
		expect(ledger.current({ fileId: other, id: "I01" })).toBe(rel);
		expect(read).not.toHaveBeenCalled();
	});

	it("registers no entry for expected_absent_marker, a checkbox tracker or an applied action", async () => {
		const { vault, read } = await vaultWith({ [TOPIC]: "# Topic\n- [ ] done\nup:: [[Home]]\n" });
		const insert = {
			action: "insert_under_marker",
			id: "I02",
			target_path: TOPIC,
			anchor: { type: "heading", value: "Topic" },
			placement: "after",
			content: "%% m %%",
			expected_absent_marker: "%% m %%",
		} as Action;
		const checkbox = { ...tracker("I03", TOPIC, "done", "true", ""), syntax: "checkbox", expected_value: undefined } as Action;
		const appliedRel = { ...relationship("I04", TOPIC, "up:: [[Hub]]", "up:: [[Home]]"), applied: true } as Action;
		const edit = editText("I01", TOPIC, "Home", "House");
		const set = source(SET, [edit, insert, checkbox, appliedRel]);
		// The planner leaves the applied action out of the pending records.
		const pending = refsOf(set).filter((r) => r.id !== "I04");
		const ledger = ExpectationLedger.build(vault, [set], pending);
		const ref = { fileId: SET, id: "I01" };

		const before = await ledger.snapshot(ref, edit);
		await vault.process(TOPIC, (c) => c.replace("Home", "House"));
		await ledger.reconcile(ref, edit, APPLIED, before);

		expect(read).not.toHaveBeenCalled();
		expect(ledger.patchesByFile().size).toBe(0);
		for (const id of ["I02", "I03", "I04"]) expect(ledger.current({ fileId: SET, id })).toBeUndefined();
	});

	it.each(["3", "4"])("builds nothing and reads nothing for a schema_version %s set (F7-AC3)", async (version) => {
		const { vault, read } = await vaultWith({ [TOPIC]: "up:: [[Home]] (draft)\n" });
		const edit = editText("I01", TOPIC, "(draft)", "(final)");
		const rel = relationship("I02", TOPIC, "up:: [[Hub]]", "up:: [[Home]] (draft)");
		const set = source(SET, [edit, rel], version);
		const ledger = ExpectationLedger.build(vault, [set], refsOf(set));
		const ref = { fileId: SET, id: "I01" };

		const before = await ledger.snapshot(ref, edit);
		await vault.process(TOPIC, (c) => c.replace("(draft)", "(final)"));
		await ledger.reconcile(ref, edit, APPLIED, before);

		expect(read).not.toHaveBeenCalled();
		expect(ledger.patchesByFile().size).toBe(0);
		expect(ledger.current({ fileId: SET, id: "I02" })).toBeUndefined();
	});

	it("stops tracking an action once its end-state is present", async () => {
		const { vault, read } = await vaultWith({ [TOPIC]: "up:: [[Home]] (draft)\n" });
		const rel = relationship("I01", TOPIC, "up:: [[Home]] (draft) [[Hub]]", "up:: [[Home]] (draft)");
		const edit = editText("I02", TOPIC, "(draft)", "(final)");
		const set = source(SET, [rel, edit]);
		const ledger = ExpectationLedger.build(vault, [set], refsOf(set));

		const relRef = { fileId: SET, id: "I01" };
		await ledger.reconcile(relRef, rel, APPLIED, await ledger.snapshot(relRef, rel));
		const editRef = { fileId: SET, id: "I02" };
		await ledger.reconcile(editRef, edit, APPLIED, await ledger.snapshot(editRef, edit));

		expect(read).not.toHaveBeenCalled();
	});

	describe("a read that fails never throws and replaces nothing", () => {
		const draft = "up:: [[Home]] (draft)\n";
		const edit = editText("I01", TOPIC, "(draft)", "(final)");
		const rel = relationship("I02", TOPIC, "up:: [[Hub]]", "up:: [[Home]] (draft)");
		const ref = { fileId: SET, id: "I01" };

		it("the note is gone after the handler applied", async () => {
			const { vault } = await vaultWith({ [TOPIC]: draft });
			const set = source(SET, [edit, rel]);
			const ledger = ExpectationLedger.build(vault, [set], refsOf(set));

			const before = await ledger.snapshot(ref, edit);
			await vault.trash(TOPIC);

			await expect(ledger.reconcile(ref, edit, APPLIED, before)).resolves.toBeUndefined();
			expect(before.size).toBe(1);
			expect(ledger.patchesByFile().size).toBe(0);
			expect(ledger.current({ fileId: SET, id: "I02" })).toBe(rel);
		});

		it("the read rejects after the handler applied", async () => {
			const { vault, read } = await vaultWith({ [TOPIC]: draft });
			const set = source(SET, [edit, rel]);
			const ledger = ExpectationLedger.build(vault, [set], refsOf(set));

			const before = await ledger.snapshot(ref, edit);
			await vault.process(TOPIC, (c) => c.replace("(draft)", "(final)"));
			read.mockRejectedValueOnce(new Error("EACCES"));

			await expect(ledger.reconcile(ref, edit, APPLIED, before)).resolves.toBeUndefined();
			expect(before.size).toBe(1);
			expect(ledger.patchesByFile().size).toBe(0);
			expect(ledger.current({ fileId: SET, id: "I02" })).toBe(rel);
		});

		it("the read rejects before the handler: the snapshot is empty", async () => {
			const { vault, read } = await vaultWith({ [TOPIC]: draft });
			const set = source(SET, [edit, rel]);
			const ledger = ExpectationLedger.build(vault, [set], refsOf(set));
			read.mockRejectedValueOnce(new Error("EACCES"));

			const before = await ledger.snapshot(ref, edit);
			await vault.process(TOPIC, (c) => c.replace("(draft)", "(final)"));
			await ledger.reconcile(ref, edit, APPLIED, before);

			expect(before.size).toBe(0);
			expect(ledger.patchesByFile().size).toBe(0);
			expect(ledger.current({ fileId: SET, id: "I02" })).toBe(rel);
		});
	});

	it("replaces the same expectation twice: the second value stands, as one patch", async () => {
		const { vault } = await vaultWith({ [TOPIC]: "up:: [[Home]] (draft)\n" });
		const first = editText("I01", TOPIC, "(draft)", "(review)");
		const second = editText("I02", TOPIC, "(review)", "(final)");
		const rel = relationship("I03", TOPIC, "up:: [[Hub]]", "up:: [[Home]] (draft)");
		const set = source(SET, [first, second, rel]);
		const ledger = ExpectationLedger.build(vault, [set], refsOf(set));

		for (const [edit, from, to] of [
			[first, "(draft)", "(review)"],
			[second, "(review)", "(final)"],
		] as const) {
			const ref = { fileId: SET, id: edit.id };
			const before = await ledger.snapshot(ref, edit);
			await vault.process(TOPIC, (c) => c.replace(from, to));
			await ledger.reconcile(ref, edit, APPLIED, before);
		}

		expect(ledger.current({ fileId: SET, id: "I03" })).toMatchObject({ expected_line: "up:: [[Home]] (final)" });
		expect(ledger.patchesByFile().get(SET)?.get("I03")).toEqual({ expected_line: "up:: [[Home]] (final)" });
		expect(ledger.patchesByFile().get(SET)?.size).toBe(1);
	});

	describe("a failure inside the ledger never reaches the run", () => {
		const draft = "up:: [[Home]] (draft)\n";
		const edit = editText("I01", TOPIC, "(draft)", "(final)");
		const rel = relationship("I02", TOPIC, "up:: [[Hub]]", "up:: [[Home]] (draft)");
		const ref = { fileId: SET, id: "I01" };
		const noteText = "SECRET NOTE TEXT";

		async function failing(when: "snapshot" | "reconcile"): Promise<{ warnings: string; patches: number; held: number }> {
			const { vault } = await vaultWith({ [TOPIC]: draft });
			const set = source(SET, [edit, rel]);
			const ledger = ExpectationLedger.build(vault, [set], refsOf(set));
			const observe = vi.spyOn(EXPECTATIONS.add_relationship, "observe");
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
			try {
				const boom = (): never => {
					throw new Error(`${noteText} in ${TOPIC}`);
				};
				if (when === "snapshot") observe.mockImplementationOnce(boom);
				const before = await ledger.snapshot(ref, edit);
				await vault.process(TOPIC, (c) => c.replace("(draft)", "(final)"));
				if (when === "reconcile") observe.mockImplementationOnce(boom);
				await ledger.reconcile(ref, edit, APPLIED, before);
				expect(warn).toHaveBeenCalledTimes(1);
				return {
					warnings: warn.mock.calls.flat().map(String).join(" "),
					patches: ledger.patchesByFile().size,
					held: before.size,
				};
			} finally {
				warn.mockRestore();
				observe.mockRestore();
			}
		}

		it("a throw in snapshot gives an empty snapshot and a warning without path or note text", async () => {
			const result = await failing("snapshot");

			expect(result).toMatchObject({ held: 0, patches: 0 });
			expect(result.warnings).toContain("snapshot");
			expect(result.warnings).not.toContain(noteText);
			expect(result.warnings).not.toContain(TOPIC);
		});

		it("a throw in reconcile replaces nothing and warns without path or note text", async () => {
			const result = await failing("reconcile");

			expect(result).toMatchObject({ held: 1, patches: 0 });
			expect(result.warnings).toContain("reconcile");
			expect(result.warnings).not.toContain(noteText);
			expect(result.warnings).not.toContain(TOPIC);
		});
	});
});

// ---------------------------------------------------------------------------
// Through the executor
// ---------------------------------------------------------------------------

interface Harness {
	readonly vault: FakeVaultFS;
	readonly read: Mock;
	readonly hookRun: Mock;
	run(): Promise<Map<string, ActionOutcome | null>>;
	action(id: string): Promise<Record<string, unknown> | undefined>;
}

async function harness(
	actions: Action[],
	files: Record<string, string>,
	options: { schemaVersion?: string } = {},
): Promise<Harness> {
	const vault = new FakeVaultFS();
	for (const folder of [INBOX, "notes", "daily"]) await vault.createFolder(folder);
	const set = {
		schema_version: options.schemaVersion ?? "5",
		type: "tomo-instructions",
		generated: "2026-12-29T10:00:00Z",
		profile: null,
		actions,
	};
	await vault.create(SET, JSON.stringify(set, null, 2) + "\n");
	for (const [path, content] of Object.entries(files)) await vault.create(path, content);

	const read = vi.spyOn(vault, "read") as unknown as Mock;
	const hookRun = vi.fn<(phase: "before" | "after", action: Action) => Promise<HookOutcome>>().mockResolvedValue({ kind: "ok" });
	const executor = new InstructionExecutor({
		vault,
		validator: { validate: (raw: unknown): ValidationOutcome => ({ ok: true, data: raw as InstructionSet }) },
		hookRunner: { run: hookRun, preApprove: vi.fn().mockResolvedValue(undefined) },
		settings: { ...DEFAULT_SETTINGS, tomoInboxFolder: INBOX, executionMode: "silent" },
		clock: fixedClock,
		store: new Store<RunState>({ kind: "idle" }),
	});

	return {
		vault,
		read,
		hookRun: hookRun as unknown as Mock,
		async run() {
			const outcomes = new Map<string, ActionOutcome | null>();
			const unsubscribe = executor.state.subscribe((state) => {
				if (state.kind !== "summary") return;
				for (const record of state.records) outcomes.set(record.id, record.outcome);
			});
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
			try {
				await executor.execute({ kind: "single-file", sourcePath: SET });
			} finally {
				warn.mockRestore();
				unsubscribe();
			}
			return outcomes;
		},
		async action(id) {
			const set = await vault.readJSON<InstructionSet>(SET);
			return set.actions.find((a) => a.id === id) as Record<string, unknown> | undefined;
		},
	};
}

/** Makes `vault.rename` rewrite `linkingNote` the way Obsidian's link update does. */
function renameRewrites(vault: FakeVaultFS, linkingNote: string, rewrite: (content: string) => string): void {
	const rename = vault.rename.bind(vault);
	vi.spyOn(vault, "rename").mockImplementation(async (from, to) => {
		await rename(from, to);
		await vault.process(linkingNote, rewrite);
	});
}

const REFUSED_LINE = { kind: "failed", refusal: { field: "expected_line", path: TOPIC } };

describe("the executor keeps expectations true to the set's own changes", () => {
	const draftTopic = "# Topic\nup:: [[Home]] (draft)\n";
	const draftSet = (): Action[] => [
		editText("I01", TOPIC, "(draft)", "(final)"),
		relationship("I02", TOPIC, "up:: [[Home]] (final) [[Hub]]", "up:: [[Home]] (draft)"),
	];

	it("an earlier non-rename change is re-expected, so the later action applies (F5-AC7)", async () => {
		const h = await harness(draftSet(), { [TOPIC]: draftTopic });

		const outcomes = await h.run();

		expect(outcomes.get("I01")).toEqual({ kind: "applied" });
		expect(outcomes.get("I02")).toEqual({ kind: "applied" });
		expect(await h.vault.read(TOPIC)).toBe("# Topic\nup:: [[Home]] (final) [[Hub]]\n");
		expect(await h.action("I02")).toMatchObject({ applied: true, expected_line: "up:: [[Home]] (final)" });
	});

	it("two earlier changes to the same line: the second value is persisted and the guarded action applies", async () => {
		const h = await harness(
			[
				editText("I01", TOPIC, "(draft)", "(review)"),
				editText("I02", TOPIC, "(review)", "(final)"),
				relationship("I03", TOPIC, "up:: [[Home]] (final) [[Hub]]", "up:: [[Home]] (draft)"),
			],
			{ [TOPIC]: draftTopic },
		);

		const outcomes = await h.run();

		expect([...outcomes.values()]).toEqual([{ kind: "applied" }, { kind: "applied" }, { kind: "applied" }]);
		expect(await h.vault.read(TOPIC)).toBe("# Topic\nup:: [[Home]] (final) [[Hub]]\n");
		expect(await h.action("I03")).toMatchObject({ applied: true, expected_line: "up:: [[Home]] (final)" });
	});

	describe("a ledger failure never crashes the run or loses an applied action", () => {
		// The ledger observes I02's line around I01: once before, once after.
		it.each([
			["before the handler (snapshot)", 1],
			["after the handler (reconcile)", 2],
		])("%s", async (_name, failingCall) => {
			const h = await harness(draftSet(), { [TOPIC]: draftTopic });
			const real = EXPECTATIONS.add_relationship.observe;
			let calls = 0;
			const observe = vi.spyOn(EXPECTATIONS.add_relationship, "observe").mockImplementation((content, action) => {
				calls += 1;
				if (calls === failingCall) throw new Error("observe broke");
				return real(content, action);
			});

			let outcomes: Map<string, ActionOutcome | null>;
			try {
				outcomes = await h.run();
			} finally {
				observe.mockRestore();
			}

			// I01 went through and its flag is saved; nothing was replaced, so
			// I02's own guard refuses the line I01 changed.
			expect(outcomes.get("I01")).toEqual({ kind: "applied" });
			expect(outcomes.get("I02")).toMatchObject(REFUSED_LINE);
			expect(await h.vault.read(TOPIC)).toBe("# Topic\nup:: [[Home]] (final)\n");
			expect(await h.action("I01")).toMatchObject({ applied: true });
			const guarded = await h.action("I02");
			expect(guarded).toMatchObject({ expected_line: "up:: [[Home]] (draft)" });
			expect(guarded).not.toHaveProperty("applied");
		});
	});

	it("reads the touched guarded note twice per action and no other note", async () => {
		const h = await harness(
			[...draftSet(), tracker("I03", DAILY, "mood", "good", "bad")],
			{ [TOPIC]: draftTopic, [DAILY]: "mood:: bad\n" },
		);

		await h.run();

		// Around I01 only: I02 and I03 reach no entry but their own.
		expect(readsOf(h.read, TOPIC)).toBe(2);
		expect(readsOf(h.read, DAILY)).toBe(0);
	});

	it("persists the replaced expectation without an applied flag, and the second run uses it (F5-AC7)", async () => {
		const h = await harness(draftSet(), { [TOPIC]: draftTopic });
		// Run 1: the later action is stopped by its before-hook.
		h.hookRun.mockImplementation(async (phase: string, action: Action) =>
			phase === "before" && action.id === "I02" ? { kind: "failed", reason: "hook says no" } : { kind: "ok" },
		);

		const first = await h.run();

		expect(first.get("I01")).toEqual({ kind: "applied" });
		expect(first.get("I02")).toMatchObject({ kind: "failed", reason: "hook says no" });
		const persisted = await h.action("I02");
		expect(persisted).toMatchObject({ expected_line: "up:: [[Home]] (final)" });
		expect(persisted).not.toHaveProperty("applied");

		// Run 2: I01 is applied and not planned; nothing replaces anything now.
		h.hookRun.mockResolvedValue({ kind: "ok" });
		const second = await h.run();

		expect(second.has("I01")).toBe(false);
		expect(second.get("I02")).toEqual({ kind: "applied" });
		expect(await h.vault.read(TOPIC)).toBe("# Topic\nup:: [[Home]] (final) [[Hub]]\n");
	});

	it("gives the hooks and the handler the action with the replaced expectation", async () => {
		const h = await harness(draftSet(), { [TOPIC]: draftTopic });

		await h.run();

		const seenByHooks = h.hookRun.mock.calls
			.filter(([, action]) => (action as Action).id === "I02")
			.map(([, action]) => (action as { expected_line: string }).expected_line);
		expect(seenByHooks).toEqual(["up:: [[Home]] (final)", "up:: [[Home]] (final)"]);
	});

	it("observes a CRLF note as the handler does", async () => {
		const h = await harness(
			[editText("I01", DAILY, "bad", "ok"), tracker("I02", DAILY, "mood", "good", "bad")],
			{ [DAILY]: "# Daily\r\nmood:: bad\r\nsleep:: 7\r\n" },
		);

		const outcomes = await h.run();

		expect(outcomes.get("I02")).toEqual({ kind: "applied" });
		expect(await h.vault.read(DAILY)).toBe("# Daily\r\nmood:: good\r\nsleep:: 7\r\n");
		expect(await h.action("I02")).toMatchObject({ expected_value: "ok" });
	});

	describe("across a rename", () => {
		const renameSet = (): Action[] => [
			move("I01", "notes/Old.md", "Areas/New.md"),
			relationship("I02", TOPIC, "up:: [[Areas/New|Old]] [[Home]] [[Hub]]", "up:: [[Old]] [[Home]]"),
		];
		const files = (topicLine: string): Record<string, string> => ({
			"notes/Old.md": "old note",
			[TOPIC]: `# Topic\n${topicLine}\n`,
		});

		it("absorbs a link-only difference, [[Old]] → [[folder/New|Old]] (F5-AC8)", async () => {
			const h = await harness(renameSet(), files("up:: [[Old]] [[Home]]"));
			renameRewrites(h.vault, TOPIC, (c) => c.replace("[[Old]]", "[[Areas/New|Old]]"));

			const outcomes = await h.run();

			// Counted before the test's own read below.
			expect(readsOf(h.read, TOPIC)).toBe(2);
			expect(outcomes.get("I01")).toEqual({ kind: "applied" });
			expect(outcomes.get("I02")).toEqual({ kind: "applied" });
			expect(await h.vault.read(TOPIC)).toBe("# Topic\nup:: [[Areas/New|Old]] [[Home]] [[Hub]]\n");
			expect(await h.action("I02")).toMatchObject({ applied: true, expected_line: "up:: [[Areas/New|Old]] [[Home]]" });
		});

		it("a text change across the rename stays a conflict (F5-AC9)", async () => {
			const h = await harness(renameSet(), files("up:: [[Old]] [[Home]]"));
			// An edit that arrives while the "Update links" dialog waits.
			renameRewrites(h.vault, TOPIC, (c) => c.replace("[[Old]] [[Home]]", "[[Areas/New|Old]] [[Home]] and more"));

			const outcomes = await h.run();

			expect(outcomes.get("I01")).toEqual({ kind: "applied" });
			expect(outcomes.get("I02")).toMatchObject(REFUSED_LINE);
			expect(await h.vault.read(TOPIC)).toBe("# Topic\nup:: [[Areas/New|Old]] [[Home]] and more\n");
			expect(await h.action("I02")).toMatchObject({ expected_line: "up:: [[Old]] [[Home]]" });
		});

		it("the user's edit before the run stays a conflict (F5-AC9)", async () => {
			const h = await harness(renameSet(), files("up:: [[Old]] [[Home]] [[Inbox]]"));
			renameRewrites(h.vault, TOPIC, (c) => c.replace("[[Old]]", "[[Areas/New|Old]]"));

			const outcomes = await h.run();

			expect(outcomes.get("I02")).toMatchObject(REFUSED_LINE);
			expect(await h.action("I02")).toMatchObject({ expected_line: "up:: [[Old]] [[Home]]" });
			expect(await h.action("I02")).not.toHaveProperty("applied");
		});

		it("an expectation on a note the rename creates is checked by its own handler only", async () => {
			const h = await harness(
				[
					move("I01", "notes/Old.md", "notes/New.md"),
					tracker("I02", "notes/New.md", "mood", "good", "fine"),
					tracker("I03", "notes/New.md", "sleep", "8", "7"),
				],
				{ "notes/Old.md": "mood:: bad\nsleep:: 7\n" },
			);

			const outcomes = await h.run();

			expect(outcomes.get("I02")).toMatchObject({ kind: "failed", refusal: { field: "expected_value", path: "notes/New.md" } });
			expect(await h.action("I02")).toMatchObject({ expected_value: "fine" });
			expect(outcomes.get("I03")).toEqual({ kind: "applied" });
		});
	});

	describe("a hook's edit counts as the user's (F5-AC9)", () => {
		const userEdit = (content: string): string => content.replace("[[Home]]", "[[Home]] [[Inbox]]");

		it.each([
			["the before-hook of the earlier action", "before", "I01"],
			["the after-hook of the earlier action", "after", "I01"],
			["the before-hook of the guarded action", "before", "I02"],
		])("%s", async (_name, phase, id) => {
			const h = await harness(draftSet(), { [TOPIC]: draftTopic });
			h.hookRun.mockImplementation(async (hookPhase: string, action: Action) => {
				if (hookPhase === phase && action.id === id) await h.vault.process(TOPIC, userEdit);
				return { kind: "ok" };
			});

			const outcomes = await h.run();

			expect(outcomes.get("I01")).toEqual({ kind: "applied" });
			expect(outcomes.get("I02")).toMatchObject(REFUSED_LINE);
			expect(await h.vault.read(TOPIC)).toBe("# Topic\nup:: [[Home]] [[Inbox]] (final)\n");
			expect(await h.action("I02")).not.toHaveProperty("applied");
		});
	});

	describe("no ledger work where nothing is guarded", () => {
		it("a v5 set without guarded actions reads no note", async () => {
			const h = await harness(
				[editText("I01", TOPIC, "(draft)", "(final)"), move("I02", "notes/Old.md", "notes/New.md")],
				{ [TOPIC]: draftTopic, "notes/Old.md": "old" },
			);
			// Left out of the planned kinds on purpose: nothing here is guarded.
			const setText = await h.vault.read(SET);
			h.read.mockClear();

			const outcomes = await h.run();

			expect([...outcomes.values()]).toEqual([{ kind: "applied" }, { kind: "applied" }]);
			expect(h.read.mock.calls.map(([path]) => path as string).filter((path) => path !== SET)).toEqual([]);
			// Only the applied flags changed in the set.
			expect(JSON.parse(await h.vault.read(SET))).toEqual({
				...(JSON.parse(setText) as object),
				actions: (JSON.parse(setText) as InstructionSet).actions.map((a) => ({ ...a, applied: true })),
			});
		});

		it.each(["3", "4"])("a schema_version %s set gets no ledger: zero reads, the change is a refusal (F7-AC3)", async (version) => {
			const h = await harness(draftSet(), { [TOPIC]: draftTopic }, { schemaVersion: version });

			const outcomes = await h.run();

			expect(readsOf(h.read, TOPIC)).toBe(0);
			expect(outcomes.get("I02")).toMatchObject(REFUSED_LINE);
			expect(await h.action("I02")).toMatchObject({ expected_line: "up:: [[Home]] (draft)" });
		});
	});
});
