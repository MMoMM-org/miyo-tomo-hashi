/**
 * Spec 009 T4.8 — Phase 4 validation: one set through the whole executor.
 *
 * The other Phase 4 suites prove each part on its own (schema gate, ledger,
 * drops, handled gate, clean-up, run-log totals). This one runs a single v5
 * set that needs all of them at once, through the real schema validator, and
 * pins the traced outcomes of the SDD ("the set's own change", "who counts as
 * handled"): a rename, a guarded line on the renamed note's referrer, a note
 * the user edited, a dropped action and two deletions.
 *
 * `FakeVaultFS.rename` rewrites no links, so the test rewrites the referrer
 * the way Obsidian's "Update links" does.
 *
 * [ref: PRD/F4-AC6, F5-AC2, F5-AC8, F6-AC5, F6-AC9; SDD/ADR-4, ADR-5; Tomo SDD 052 §3, §4]
 */

import { describe, expect, it, vi } from "vitest";

import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { InstructionExecutor } from "../../../src/executor/InstructionExecutor.js";
import { markActionDropped } from "../../../src/executor/jsonAppliedWriter.js";
import { canonicalBody, sha256Hex } from "../../../src/actions/guards/canonical.js";
import { validate } from "../../../src/schema/validator.js";
import { Store } from "../../../src/util/store.js";
import type { ActionOutcome, Clock, RunCounts, RunState } from "../../../src/executor/state.js";
import type { Action, InstructionSet } from "../../../src/schema/types.js";
import { DEFAULT_SETTINGS } from "../../../src/types/index.js";

const INBOX = "tomo-inbox";
const JSON_PATH = `${INBOX}/2026-12-29_a_instructions.json`;
const MD_PATH = `${INBOX}/2026-12-29_a_instructions.md`;
const SUGGESTIONS = `${INBOX}/2026-12-29_a_suggestions.md`;
const SOURCE_A = `${INBOX}/a.md`;
const SOURCE_B = `${INBOX}/b.md`;
const TOPIC = "notes/Topic.md";
const DAILY = "daily/2026-12-29.md";
const DAILY_EDITED = "# Daily\nmood:: bad\n";

const bodyHash = (content: string): string => sha256Hex(canonicalBody(content));

/** The set as Tomo would emit it; I04 already carries the user's drop. */
function tracedSet(): Record<string, unknown> {
	return {
		schema_version: "5",
		type: "tomo-instructions",
		generated: "2026-12-29T10:00:00Z",
		profile: null,
		actions: [
			{ action: "move_note", id: "I01", source: "notes/Old.md", destination: "Areas/New.md", title: "New" },
			{
				action: "add_relationship",
				id: "I02",
				target_moc_path: TOPIC,
				marker: "up::",
				line: "up:: [[Areas/New|Old]] [[Home]] [[Hub]]",
				expected_line: "up:: [[Old]] [[Home]]",
			},
			{
				action: "update_tracker",
				id: "I03",
				daily_note_path: DAILY,
				date: "2026-12-29",
				field: "mood",
				value: "good",
				syntax: "inline_field",
				expected_value: "ok",
			},
			{ action: "move_note", id: "I04", source: "inbox/skip.md", destination: "notes/skip.md", title: "Skip", dropped: true },
			{
				action: "delete_source",
				id: "I05",
				source_path: SOURCE_A,
				reason: "approved",
				depends_on: ["I01"],
				expected_body_sha256: bodyHash("a"),
			},
			{
				action: "delete_source",
				id: "I06",
				source_path: SOURCE_B,
				reason: "approved",
				depends_on: ["I04"],
				expected_body_sha256: bodyHash("b"),
			},
		],
	};
}

interface RunResult {
	readonly counts: RunCounts;
	readonly outcomes: Map<string, ActionOutcome | null>;
	/** Console warnings of the run, one joined line per call. */
	readonly warnings: string[];
}

describe("spec 009 Phase 4 — one set through the whole executor", () => {
	it("ends with the traced outcomes of the SDD, before and after the Drop", async () => {
		// --- the vault -----------------------------------------------------
		const vault = new FakeVaultFS();
		for (const folder of [INBOX, "inbox", "notes", "daily"]) await vault.createFolder(folder);
		await vault.create(JSON_PATH, JSON.stringify(tracedSet(), null, 2) + "\n");
		await vault.create(MD_PATH, "# Instructions");
		await vault.create(SUGGESTIONS, "# Suggestions");
		vault.seedFrontMatter(MD_PATH, {
			tomo: {
				doc_type: "instructions",
				state: "pending-apply",
				// As in real sets: the suggestions doc is a source no deletion names.
				sources: [SUGGESTIONS, SOURCE_A, SOURCE_B].map((path) => ({ path })),
			},
		});
		await vault.create("notes/Old.md", "old note");
		await vault.create(TOPIC, "# Topic\nup:: [[Old]] [[Home]]\n");
		// Tomo saw `mood:: ok`; the user changed it before the run.
		await vault.create(DAILY, DAILY_EDITED);
		await vault.create("inbox/skip.md", "skip");
		await vault.create(SOURCE_A, "a");
		await vault.create(SOURCE_B, "b");

		// Obsidian's link update: the referrer is rewritten with the rename.
		const rename = vault.rename.bind(vault);
		vi.spyOn(vault, "rename").mockImplementation(async (from, to) => {
			await rename(from, to);
			if (from === "notes/Old.md") {
				await vault.process(TOPIC, (c) => c.replace("[[Old]]", "[[Areas/New|Old]]"));
			}
		});

		// --- the executor ----------------------------------------------------
		// A clock that moves, so the two runs write two run logs.
		let tick = 0;
		const clock: Clock = { now: () => new Date(Date.UTC(2026, 11, 29, 10, 0, tick++)) };
		const hookRun = vi.fn().mockResolvedValue({ kind: "ok" });
		const notices: string[] = [];
		const executor = new InstructionExecutor({
			vault,
			validator: { validate },
			hookRunner: { run: hookRun, preApprove: vi.fn().mockResolvedValue(undefined) },
			settings: {
				...DEFAULT_SETTINGS,
				tomoInboxFolder: INBOX,
				executionMode: "silent",
				cleanupAfterFullApply: true,
				runLogRetention: "always",
			},
			clock,
			store: new Store<RunState>({ kind: "idle" }),
			notify: (msg) => notices.push(msg),
		});

		const run = async (): Promise<RunResult> => {
			const outcomes = new Map<string, ActionOutcome | null>();
			const unsubscribe = executor.state.subscribe((state) => {
				if (state.kind !== "summary") return;
				for (const record of state.records) outcomes.set(record.id, record.outcome);
			});
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
			try {
				const counts = await executor.execute({ kind: "single-file", sourcePath: JSON_PATH });
				return { counts, outcomes, warnings: warn.mock.calls.map((args) => args.join(" ")) };
			} finally {
				warn.mockRestore();
				unsubscribe();
			}
		};
		const actionsById = async (): Promise<Map<string, Record<string, unknown>>> => {
			const set = await vault.readJSON<InstructionSet>(JSON_PATH);
			return new Map(set.actions.map((a: Action) => [a.id, a as unknown as Record<string, unknown>]));
		};
		const runLogs = async (): Promise<string[]> =>
			(await vault.list(INBOX)).filter((p) => p.includes("tomo-hashi-run-log")).sort();
		const hookedIds = (): string[] => [
			...new Set(hookRun.mock.calls.map(([, action]) => (action as Action).id)),
		];

		// =====================================================================
		// Run 1 — the refusal is undecided
		// =====================================================================
		const first = await run();

		// Outcomes per id, in execution order; the dropped I04 is no record.
		expect([...first.outcomes.entries()]).toEqual([
			["I01", { kind: "applied" }],
			["I02", { kind: "applied" }],
			["I03", expect.objectContaining({ kind: "failed", refusal: { field: "expected_value", path: DAILY } })],
			["I05", { kind: "applied" }],
			["I06", { kind: "skipped-dependency", dependsOn: "I04" }],
		]);
		expect(first.counts).toMatchObject({
			applied: 3,
			failed: 1,
			"skipped-dependency": 1,
			"skipped-already": 0,
			"skipped-cancelled": 0,
			pending: 0,
		});

		// The vault: the set's own change was absorbed, the user's edit was not.
		expect(await vault.exists("notes/Old.md")).toBe(false);
		expect(await vault.read("Areas/New.md")).toBe("old note");
		expect(await vault.read(TOPIC)).toBe("# Topic\nup:: [[Areas/New|Old]] [[Home]] [[Hub]]\n");
		expect(await vault.read(DAILY)).toBe(DAILY_EDITED);
		expect(await vault.read("inbox/skip.md")).toBe("skip");
		expect(await vault.exists("notes/skip.md")).toBe(false);
		expect(await vault.exists(SOURCE_A)).toBe(false); // by its applied deletion I05
		expect(await vault.read(SOURCE_B)).toBe("b");
		expect(hookedIds()).toEqual(["I01", "I02", "I03", "I05"]);

		// The set file: flags and the replaced expectation, in one consistent state.
		const afterFirst = await actionsById();
		expect(afterFirst.get("I01")).toMatchObject({ applied: true });
		expect(afterFirst.get("I02")).toMatchObject({ applied: true, expected_line: "up:: [[Areas/New|Old]] [[Home]]" });
		expect(afterFirst.get("I03")).toMatchObject({ expected_value: "ok" });
		expect(afterFirst.get("I03")).not.toHaveProperty("applied");
		expect(afterFirst.get("I03")).not.toHaveProperty("dropped");
		expect(afterFirst.get("I04")).toMatchObject({ dropped: true });
		expect(afterFirst.get("I04")).not.toHaveProperty("applied");
		expect(afterFirst.get("I05")).toMatchObject({ applied: true });
		expect(afterFirst.get("I06")).not.toHaveProperty("applied");
		expect(afterFirst.get("I06")).toMatchObject({ expected_body_sha256: bodyHash("b") });

		// No clean-up while the refusal is undecided.
		for (const p of [JSON_PATH, MD_PATH, SUGGESTIONS]) expect(await vault.exists(p)).toBe(true);
		expect(first.warnings.some((line) => line.includes("cleanup"))).toBe(false);
		expect((await vault.readFrontMatter(MD_PATH))?.["tomo"]).toMatchObject({ state: "pending-apply" });

		// The run log names the refusal on its own.
		const logsAfterFirst = await runLogs();
		expect(logsAfterFirst).toHaveLength(1);
		const firstLog = await vault.read(logsAfterFirst[0] as string);
		expect(firstLog).toContain("  applied: 3\n");
		expect(firstLog).toContain("  skipped-dependency: 1\n");
		expect(firstLog).toContain("  failed: 1\n");
		expect(firstLog).toContain("\nrefused: 1\n");
		expect(firstLog).not.toContain("  refused:");
		expect(firstLog).not.toContain("cleanup");
		expect(notices).toEqual([
			"Hashi run complete — 3 applied, 0 failed, 1 refused: update_tracker in daily/2026-12-29.md " +
				"changed since Tomo read it — decide in the Instruction Fixer",
		]);

		// =====================================================================
		// The user answers the refusal with Drop
		// =====================================================================
		expect(await markActionDropped(vault, JSON_PATH, "I03")).toBe(true);
		// An applied action cannot be dropped.
		expect(await markActionDropped(vault, JSON_PATH, "I01")).toBe(false);

		// =====================================================================
		// Run 2 — every action is handled
		// =====================================================================
		hookRun.mockClear();
		const second = await run();

		// Only the withheld deletion is still a record; nothing runs.
		expect([...second.outcomes.entries()]).toEqual([
			["I06", { kind: "skipped-dependency", dependsOn: "I04" }],
		]);
		expect(second.counts).toMatchObject({ applied: 0, failed: 0, "skipped-dependency": 1 });
		expect(hookRun).not.toHaveBeenCalled();
		expect(await vault.read(DAILY)).toBe(DAILY_EDITED);
		expect(await vault.read("inbox/skip.md")).toBe("skip");

		// The clean-up: everything goes but the source of the withheld deletion.
		for (const p of [SUGGESTIONS, MD_PATH, JSON_PATH, SOURCE_A]) expect(await vault.exists(p)).toBe(false);
		expect(await vault.read(SOURCE_B)).toBe("b");
		expect(second.warnings.filter((line) => line.includes("cleanup"))).toEqual([
			`[hashi:exec] cleanup ${JSON_PATH}: source already gone: ${SOURCE_A}`,
			`[hashi:exec] cleanup ${JSON_PATH}: source kept: deletion not applied: ${SOURCE_B}`,
		]);

		// The set is gone, so the Notice does not call its clean-up skipped.
		expect(notices.slice(1)).toEqual(["Hashi run complete — 0 applied, 0 failed"]);

		const logsAfterSecond = await runLogs();
		expect(logsAfterSecond).toHaveLength(2);
		const secondLog = await vault.read(logsAfterSecond.find((p) => p !== logsAfterFirst[0]) as string);
		expect(secondLog).toContain("\nrefused: 0\n");
		expect(secondLog).toContain(`source kept: deletion not applied: ${SOURCE_B}`);
		for (const p of [SUGGESTIONS, MD_PATH, JSON_PATH]) expect(secondLog).toContain(`- trashed: ${p}`);
		expect(secondLog).not.toContain(`- trashed: ${SOURCE_B}`);
	});
});
