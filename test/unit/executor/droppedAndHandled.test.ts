/**
 * Spec 009 T4.2 — the run respects refusals and drops (executor level).
 *
 * A refused or failed action never satisfies a dependency; neither does an
 * action the user dropped, in this and every later run, and a dropped action
 * is never attempted. A set is fully handled when every action is applied,
 * already done, dropped, or withheld because a dependency was dropped; only
 * then does the opt-in clean-up run, and it keeps the source of every deletion
 * that was not applied.
 *
 * Every set here goes through a pass-through validator, so a second run reads
 * the flags the first one persisted.
 *
 * [ref: PRD/F5-AC1, F5-AC2, F5-AC3, F6-AC5, F6-AC6, F6-AC9; SDD/ADR-5]
 */

import { describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { InstructionExecutor } from "../../../src/executor/InstructionExecutor.js";
import { Store } from "../../../src/util/store.js";
import type { ActionOutcome, Clock, RunCounts, RunState, ValidationOutcome } from "../../../src/executor/state.js";
import type { Action, InstructionSet } from "../../../src/schema/types.js";
import { DEFAULT_SETTINGS, type PluginSettings } from "../../../src/types/index.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const INBOX = "tomo-inbox";
const DAILY = "daily/2026-12-29.md";
const fixedClock: Clock = { now: () => new Date("2026-12-29T10:00:00") };

type Extra = Partial<{ applied: boolean; dropped: true; depends_on: readonly string[] }>;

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
	readonly json: string;
	readonly md: string;
	readonly suggestions: string;
	readonly hookRun: Mock;
	/** The run-end Notices, in order. */
	readonly notices: string[];
	/** One run; returns the counts and the outcome of every planned record. */
	run(): Promise<{ counts: RunCounts; outcomes: Map<string, ActionOutcome | null> }>;
	action(id: string): Promise<Action | undefined>;
}

/**
 * A vault with one set (`.json`, `.md` peer, suggestions doc). `tomo.sources`
 * names the suggestions doc plus `extraSources`.
 */
async function harness(
	actions: Action[],
	options: {
		schemaVersion?: string;
		settings?: Partial<PluginSettings>;
		extraSources?: readonly string[];
		/** File stem of the set; a path may hold `::`, an action id never does. */
		stem?: string;
	} = {},
): Promise<Harness> {
	const vault = new FakeVaultFS();
	for (const folder of [INBOX, "inbox", "notes", "daily"]) await vault.createFolder(folder);
	const stem = options.stem ?? "2026-12-29_a";
	const json = `${INBOX}/${stem}_instructions.json`;
	const md = `${INBOX}/${stem}_instructions.md`;
	const suggestions = `${INBOX}/${stem}_suggestions.md`;
	const set = {
		schema_version: options.schemaVersion ?? "5",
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
	const notices: string[] = [];
	const executor = new InstructionExecutor({
		vault,
		validator: { validate: (raw: unknown): ValidationOutcome => ({ ok: true, data: raw as InstructionSet }) },
		hookRunner: { run: hookRun, preApprove: vi.fn().mockResolvedValue(undefined) },
		settings: { ...DEFAULT_SETTINGS, tomoInboxFolder: INBOX, executionMode: "silent", ...options.settings },
		clock: fixedClock,
		store: new Store<RunState>({ kind: "idle" }),
		notify: (msg) => notices.push(msg),
	});

	return {
		vault,
		json,
		md,
		suggestions,
		hookRun,
		notices,
		async run() {
			const outcomes = new Map<string, ActionOutcome | null>();
			const unsubscribe = executor.state.subscribe((state) => {
				if (state.kind !== "summary") return;
				for (const record of state.records) outcomes.set(record.id, record.outcome);
			});
			const counts = await executor.execute({ kind: "single-file", sourcePath: json });
			unsubscribe();
			return { counts, outcomes };
		},
		async action(id) {
			return (await vault.readJSON<InstructionSet>(json)).actions.find((a) => a.id === id);
		},
	};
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

const quiet = warningsOf;

// ---------------------------------------------------------------------------
// Dropped actions
// ---------------------------------------------------------------------------

describe("InstructionExecutor — dropped actions", () => {
	it.each(["3", "4", "5"])(
		"F6-AC5: a dropped action is never run and its dependent is skipped, in every run (schema_version %s)",
		async (schemaVersion) => {
			// I01 could be carried out (its source exists): only the flag stops it.
			const h = await harness(
				[
					move("I01", "inbox/a.md", "notes/a.md", { dropped: true }),
					deletion("D01", "inbox/origin.md", ["I01"]),
				],
				{ schemaVersion },
			);
			await h.vault.create("inbox/a.md", "a");
			await h.vault.create("inbox/origin.md", "origin");

			for (const _run of [1, 2]) {
				const { counts, outcomes } = await h.run();

				expect([...outcomes.keys()]).toEqual(["D01"]);
				expect(outcomes.get("D01")).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
				expect(counts).toMatchObject({ applied: 0, failed: 0, "skipped-dependency": 1 });
			}

			expect(await h.vault.exists("inbox/a.md")).toBe(true);
			expect(await h.vault.exists("notes/a.md")).toBe(false);
			expect(await h.vault.exists("inbox/origin.md")).toBe(true);
			expect(h.hookRun).not.toHaveBeenCalled();
			const dropped = await h.action("I01");
			expect(dropped?.dropped).toBe(true);
			expect(dropped?.applied).not.toBe(true);
			expect((await h.action("D01"))?.applied).not.toBe(true);
		},
	);

	it("F6-AC6: applied and dropped are not touched again, an undecided refusal is checked anew", async () => {
		const h = await harness([
			// Would fail if it ran again: its source is gone.
			move("I01", "inbox/done.md", "notes/done.md", { applied: true }),
			// Would be moved if it ran.
			move("I02", "inbox/b.md", "notes/b.md", { dropped: true }),
			tracker("T01", "mood", "good", "ok"),
		]);
		await h.vault.create("inbox/b.md", "b");
		await h.vault.create(DAILY, "# Daily\nmood:: bad\n");

		let first: Awaited<ReturnType<Harness["run"]>> | undefined;
		await quiet(async () => {
			first = await h.run();
		});
		expect([...(first?.outcomes.keys() ?? [])]).toEqual(["T01"]);
		expect(first?.outcomes.get("T01")).toMatchObject({
			kind: "failed",
			refusal: { field: "expected_value", path: DAILY },
		});
		expect((await h.action("T01"))?.applied).not.toBe(true);

		// The user restores the value Tomo read; nothing else is decided.
		await h.vault.process(DAILY, () => "# Daily\nmood:: ok\n");
		const second = await h.run();

		expect([...second.outcomes.keys()]).toEqual(["T01"]);
		expect(second.outcomes.get("T01")).toEqual({ kind: "applied" });
		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: good\n");
		expect((await h.action("T01"))?.applied).toBe(true);
		expect(await h.vault.exists("inbox/b.md")).toBe(true);
		expect((await h.action("I02"))?.applied).not.toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Refusals and failures in the dependency cascade
// ---------------------------------------------------------------------------

describe("InstructionExecutor — refusals and failures withhold dependents", () => {
	it("names the bare id of the blocking action when the set's path holds `::`", async () => {
		const h = await harness(
			[move("I01", "inbox/a.md", "notes/a.md", { dropped: true }), deletion("D01", "inbox/origin.md", ["I01"])],
			{ stem: "2026-12-29_a::b" },
		);
		await h.vault.create("inbox/origin.md", "origin");

		const { outcomes } = await h.run();

		expect(outcomes.get("D01")).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
		const logs = (await h.vault.list(INBOX)).filter((p) => p.includes("tomo-hashi-run-log"));
		expect(logs).toHaveLength(1);
		expect(await h.vault.read(logs[0] as string)).toContain("skipped-dependency (dependsOn: I01)");
	});

	it("F5-AC1: one of three changes to a note collides → the other two are applied", async () => {
		const h = await harness([
			tracker("T01", "mood", "good", "ok"),
			tracker("T02", "energy", "5", "3"),
			tracker("T03", "sleep", "8", "7"),
		]);
		// The user changed `energy` after Tomo read it.
		await h.vault.create(DAILY, "# Daily\nmood:: ok\nenergy:: 4\nsleep:: 7\n");

		let result: Awaited<ReturnType<Harness["run"]>> | undefined;
		await quiet(async () => {
			result = await h.run();
		});

		expect(result?.outcomes.get("T01")).toEqual({ kind: "applied" });
		expect(result?.outcomes.get("T02")).toMatchObject({
			kind: "failed",
			refusal: { field: "expected_value", path: DAILY },
		});
		expect(result?.outcomes.get("T03")).toEqual({ kind: "applied" });
		expect(result?.counts).toMatchObject({ applied: 2, failed: 1, "skipped-dependency": 0 });
		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: good\nenergy:: 4\nsleep:: 8\n");
		expect((await h.action("T01"))?.applied).toBe(true);
		expect((await h.action("T02"))?.applied).not.toBe(true);
		expect((await h.action("T03"))?.applied).toBe(true);
	});

	it("F5-AC2: a refused dependency skips the deletion and the source is kept", async () => {
		const h = await harness([
			tracker("T01", "mood", "good", "ok"),
			deletion("D01", "inbox/origin.md", ["T01"]),
		]);
		await h.vault.create(DAILY, "# Daily\nmood:: bad\n");
		await h.vault.create("inbox/origin.md", "origin");

		let result: Awaited<ReturnType<Harness["run"]>> | undefined;
		await quiet(async () => {
			result = await h.run();
		});

		expect(result?.outcomes.get("T01")).toMatchObject({ kind: "failed", refusal: { field: "expected_value" } });
		expect(result?.outcomes.get("D01")).toEqual({ kind: "skipped-dependency", dependsOn: "T01" });
		expect(await h.vault.exists("inbox/origin.md")).toBe(true);
		expect((await h.action("D01"))?.applied).not.toBe(true);
	});

	it("F5-AC2: a failed dependency skips the deletion and the source is kept", async () => {
		const h = await harness([
			move("I01", "inbox/missing.md", "notes/missing.md"),
			deletion("D01", "inbox/origin.md", ["I01"]),
		]);
		await h.vault.create("inbox/origin.md", "origin");

		let result: Awaited<ReturnType<Harness["run"]>> | undefined;
		await quiet(async () => {
			result = await h.run();
		});

		expect(result?.outcomes.get("I01")).toMatchObject({ kind: "failed" });
		expect(result?.outcomes.get("D01")).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
		expect(await h.vault.exists("inbox/origin.md")).toBe(true);
	});

	const MOC = "notes/moc.md";
	const MOC_BEFORE = "# MOC\n- [[Old]]\n\n> [!info] Footer\n> up:: [[Home]]\n";
	const OCCUPANT_BEFORE = "# Occupant\nmood:: ok\n\n> [!info] Footer\n> up:: [[Home]]\n";

	function link(id: string, mocPath: string, dependsOn?: readonly string[]): Action {
		return {
			action: "link_to_moc",
			id,
			target_moc: mocPath,
			target_moc_path: mocPath,
			line_to_add: "- [[a]]",
			anchor: { type: "callout", value: "[!info] Footer" },
			placement: "before",
			...(dependsOn !== undefined ? { depends_on: dependsOn } : {}),
		} as Action;
	}

	it("F5-AC3: a note that could not be moved → no MOC link, nothing written into the occupant", async () => {
		// The destination is occupied, so the move fails. Every dependent is
		// declared: a MOC link, a tracker change aimed at the destination and
		// the deletion of the origin.
		const occupied = "notes/a.md";
		const h = await harness([
			move("I01", "inbox/a.md", occupied),
			link("L01", MOC, ["I01"]),
			{ ...tracker("T01", "mood", "good", "ok", { depends_on: ["I01"] }), daily_note_path: occupied } as Action,
			deletion("D01", "inbox/origin.md", ["I01"]),
		]);
		await h.vault.create("inbox/a.md", "a");
		await h.vault.create(occupied, OCCUPANT_BEFORE);
		await h.vault.create(MOC, MOC_BEFORE);
		await h.vault.create("inbox/origin.md", "origin");

		let result: Awaited<ReturnType<Harness["run"]>> | undefined;
		await quiet(async () => {
			result = await h.run();
		});

		expect(result?.outcomes.get("I01")).toMatchObject({ kind: "failed" });
		for (const id of ["L01", "T01", "D01"]) {
			expect(result?.outcomes.get(id)).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
		}
		expect(result?.counts).toMatchObject({ applied: 0, failed: 1, "skipped-dependency": 3 });
		expect(await h.vault.read(MOC)).toBe(MOC_BEFORE);
		expect(await h.vault.read(occupied)).toBe(OCCUPANT_BEFORE);
		expect(await h.vault.exists("inbox/origin.md")).toBe(true);
	});

	it("F5-AC3: a MOC that could not be created → derived and declared dependents are all skipped", async () => {
		// The MOC's destination is occupied. The link and the relationship are
		// derived dependents (they target the destination); the deletion and
		// the second link are declared ones, one of them transitively.
		const occupied = "notes/new-moc.md";
		const h = await harness([
			{ action: "create_moc", id: "C01", source: "inbox/moc.md", destination: occupied, title: "New" } as Action,
			link("L01", occupied),
			{
				action: "add_relationship",
				id: "R01",
				target_moc_path: occupied,
				marker: "up::",
				line: "up:: [[Home]] [[New]]",
			} as Action,
			link("L02", MOC, ["C01"]),
			deletion("D01", "inbox/origin.md", ["L01"]),
		]);
		await h.vault.create("inbox/moc.md", "# New");
		await h.vault.create(occupied, OCCUPANT_BEFORE);
		await h.vault.create(MOC, MOC_BEFORE);
		await h.vault.create("inbox/origin.md", "origin");

		let result: Awaited<ReturnType<Harness["run"]>> | undefined;
		await quiet(async () => {
			result = await h.run();
		});

		expect(result?.outcomes.get("C01")).toMatchObject({ kind: "failed" });
		for (const id of ["L01", "R01", "L02"]) {
			expect(result?.outcomes.get(id)).toEqual({ kind: "skipped-dependency", dependsOn: "C01" });
		}
		expect(result?.outcomes.get("D01")).toEqual({ kind: "skipped-dependency", dependsOn: "L01" });
		expect(result?.counts).toMatchObject({ applied: 0, failed: 1, "skipped-dependency": 4 });
		expect(await h.vault.read(occupied)).toBe(OCCUPANT_BEFORE);
		expect(await h.vault.read(MOC)).toBe(MOC_BEFORE);
		expect(await h.vault.exists("inbox/moc.md")).toBe(true);
		expect(await h.vault.exists("inbox/origin.md")).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// The handled definition gates the clean-up (SDD "who counts as handled")
// ---------------------------------------------------------------------------

describe("InstructionExecutor — a fully handled set is cleaned up", () => {
	const A = `${INBOX}/a.md`;
	const B = `${INBOX}/b.md`;
	const cleanupOn = { settings: { cleanupAfterFullApply: true }, extraSources: [A, B] };

	/** The traced set: I02 is refused unless `i02` flags it otherwise. */
	async function traced(i02: Extra): Promise<Harness> {
		const h = await harness(
			[
				move("I01", "inbox/n.md", "notes/n.md"),
				tracker("I02", "mood", "good", "ok", i02),
				deletion("I03", A, ["I01"]),
				deletion("I04", B, ["I02"]),
			],
			cleanupOn,
		);
		await h.vault.create("inbox/n.md", "n");
		await h.vault.create(DAILY, "# Daily\nmood:: bad\n");
		await h.vault.create(A, "a");
		await h.vault.create(B, "b");
		return h;
	}

	it("F6-AC9: a refused action is not handled → no clean-up", async () => {
		const h = await traced({});

		let result: Awaited<ReturnType<Harness["run"]>> | undefined;
		const warned = await warningsOf(async () => {
			result = await h.run();
		});

		expect(result?.outcomes.get("I01")).toEqual({ kind: "applied" });
		expect(result?.outcomes.get("I02")).toMatchObject({ kind: "failed", refusal: { field: "expected_value" } });
		expect(result?.outcomes.get("I03")).toEqual({ kind: "applied" });
		expect(result?.outcomes.get("I04")).toEqual({ kind: "skipped-dependency", dependsOn: "I02" });
		expect(await h.vault.exists(A)).toBe(false); // deleted by I03, not by the clean-up
		for (const p of [h.json, h.md, h.suggestions, B]) expect(await h.vault.exists(p)).toBe(true);
		expect(warned.some((line) => line.includes("cleanup"))).toBe(false);
	});

	it("F6-AC9: after Drop the set is handled → cleaned up, the withheld deletion's source stays", async () => {
		const h = await traced({ dropped: true });

		let result: Awaited<ReturnType<Harness["run"]>> | undefined;
		const warned = await warningsOf(async () => {
			result = await h.run();
		});

		expect([...(result?.outcomes.keys() ?? [])]).toEqual(["I01", "I03", "I04"]);
		expect(result?.outcomes.get("I04")).toEqual({ kind: "skipped-dependency", dependsOn: "I02" });
		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: bad\n");
		for (const p of [h.json, h.md, h.suggestions, A]) expect(await h.vault.exists(p)).toBe(false);
		expect(await h.vault.exists(B)).toBe(true);
		// `a.md` went with its applied deletion I03, before the clean-up.
		expect(warned.filter((line) => line.includes("cleanup"))).toEqual([
			`[hashi:exec] cleanup ${h.json}: source already gone: ${A}`,
			`[hashi:exec] cleanup ${h.json}: source kept: deletion not applied: ${B}`,
		]);
	});

	it("a dropped deletion with the rest applied → cleaned up, its source kept", async () => {
		const h = await harness(
			[move("I01", "inbox/n.md", "notes/n.md"), deletion("D01", A, ["I01"], { dropped: true })],
			{ settings: { cleanupAfterFullApply: true }, extraSources: [A] },
		);
		await h.vault.create("inbox/n.md", "n");
		await h.vault.create(A, "a");

		let result: Awaited<ReturnType<Harness["run"]>> | undefined;
		const warned = await warningsOf(async () => {
			result = await h.run();
		});

		expect([...(result?.outcomes.keys() ?? [])]).toEqual(["I01"]);
		expect(result?.outcomes.get("I01")).toEqual({ kind: "applied" });
		expect(await h.vault.exists(A)).toBe(true);
		for (const p of [h.json, h.md, h.suggestions]) expect(await h.vault.exists(p)).toBe(false);
		expect(warned.filter((line) => line.includes("cleanup"))).toEqual([
			`[hashi:exec] cleanup ${h.json}: source kept: deletion not applied: ${A}`,
		]);
		const logs = (await h.vault.list(INBOX)).filter((p) => p.includes("tomo-hashi-run-log"));
		expect(logs).toHaveLength(1);
		const log = await h.vault.read(logs[0] as string);
		expect(log).toContain(`source kept: deletion not applied: ${A}`);
		expect(log).toContain(`- trashed: ${h.suggestions}`);
	});

	it("F6-AC9: an action whose change is already there counts as handled → cleaned up", async () => {
		// I01's note already sits at its destination: the run reports it as
		// already done. Everything else applies.
		const h = await harness(
			[
				move("I01", "inbox/done.md", "notes/done.md"),
				move("I02", "inbox/n.md", "notes/n.md"),
				deletion("D01", A, ["I01", "I02"]),
			],
			{ settings: { cleanupAfterFullApply: true }, extraSources: [A] },
		);
		await h.vault.create("notes/done.md", "done");
		await h.vault.create("inbox/n.md", "n");
		await h.vault.create(A, "a");

		let result: Awaited<ReturnType<Harness["run"]>> | undefined;
		const warned = await warningsOf(async () => {
			result = await h.run();
		});

		expect(result?.outcomes.get("I01")).toEqual({ kind: "skipped-already" });
		expect(result?.outcomes.get("I02")).toEqual({ kind: "applied" });
		expect(result?.outcomes.get("D01")).toEqual({ kind: "applied" });
		expect(result?.counts).toMatchObject({ applied: 2, "skipped-already": 1, failed: 0 });
		expect(await h.vault.read("notes/done.md")).toBe("done");
		for (const p of [h.json, h.md, h.suggestions, A]) expect(await h.vault.exists(p)).toBe(false);
		// `a.md` went with its applied deletion, so the clean-up only notes it.
		expect(warned.filter((line) => line.includes("cleanup"))).toEqual([
			`[hashi:exec] cleanup ${h.json}: source already gone: ${A}`,
		]);
		expect(h.notices).toEqual(["Hashi run complete — 2 applied, 0 failed"]);
	});

	it("a clean-up that kept a source on purpose is not named as skipped in the Notice", async () => {
		const h = await traced({ dropped: true });

		await quiet(() => h.run());

		for (const p of [h.json, h.md, h.suggestions]) expect(await h.vault.exists(p)).toBe(false);
		expect(await h.vault.exists(B)).toBe(true);
		expect(h.notices).toEqual(["Hashi run complete — 2 applied, 0 failed"]);
	});

	it("a clean-up stopped by a trash failure is named in the Notice and the set stays", async () => {
		const h = await traced({ dropped: true });
		const trash = h.vault.trash.bind(h.vault);
		// I03's own deletion goes through; the clean-up's first trash does not.
		vi.spyOn(h.vault, "trash").mockImplementation(async (path) => {
			if (path === h.suggestions) throw new Error("EACCES");
			await trash(path);
		});

		const warned = await warningsOf(() => h.run());

		for (const p of [h.json, h.md, h.suggestions, B]) expect(await h.vault.exists(p)).toBe(true);
		expect(warned).toContain(
			`[hashi:exec] cleanup ${h.json}: trash failed: ${h.suggestions}: EACCES — instructions doc kept`,
		);
		expect(h.notices).toEqual([
			"Hashi run complete — 2 applied, 0 failed · cleanup skipped for 1 set(s), see the developer console",
		]);
	});

	it("withheld transitively by a dropped action is handled too", async () => {
		const h = await harness(
			[
				tracker("I01", "mood", "good", "ok", { dropped: true }),
				move("I02", "inbox/n.md", "notes/n.md", { depends_on: ["I01"] }),
				deletion("I03", A, ["I02"]),
			],
			{ settings: { cleanupAfterFullApply: true }, extraSources: [A] },
		);
		await h.vault.create("inbox/n.md", "n");
		await h.vault.create(A, "a");

		let result: Awaited<ReturnType<Harness["run"]>> | undefined;
		await quiet(async () => {
			result = await h.run();
		});

		expect(result?.outcomes.get("I02")).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
		expect(result?.outcomes.get("I03")).toEqual({ kind: "skipped-dependency", dependsOn: "I02" });
		expect(await h.vault.exists("inbox/n.md")).toBe(true);
		expect(await h.vault.exists(A)).toBe(true);
		for (const p of [h.json, h.md, h.suggestions]) expect(await h.vault.exists(p)).toBe(false);
	});

	it("withheld by a dropped AND a dangling dependency is not handled → no clean-up", async () => {
		const h = await harness(
			[
				tracker("I01", "mood", "good", "ok", { dropped: true }),
				deletion("I02", A, ["I01", "I99"]),
			],
			{ settings: { cleanupAfterFullApply: true }, extraSources: [A] },
		);
		await h.vault.create(A, "a");

		const { outcomes } = await h.run();

		expect(outcomes.get("I02")).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
		for (const p of [h.json, h.md, h.suggestions, A]) expect(await h.vault.exists(p)).toBe(true);
	});

	it("a set whose every action is applied or dropped before the run is cleaned up without running anything", async () => {
		const h = await harness(
			[
				move("I01", "inbox/n.md", "notes/n.md", { applied: true }),
				deletion("D01", A, ["I01"], { dropped: true }),
			],
			{ settings: { cleanupAfterFullApply: true }, extraSources: [A] },
		);
		await h.vault.create(A, "a");

		let result: Awaited<ReturnType<Harness["run"]>> | undefined;
		await quiet(async () => {
			result = await h.run();
		});

		expect(result?.outcomes.size).toBe(0);
		expect(h.hookRun).not.toHaveBeenCalled();
		expect(await h.vault.exists(A)).toBe(true);
		for (const p of [h.json, h.md, h.suggestions]) expect(await h.vault.exists(p)).toBe(false);
	});
});
