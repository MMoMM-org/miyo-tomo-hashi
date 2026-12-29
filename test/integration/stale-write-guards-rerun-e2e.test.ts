/**
 * Spec 009 T6.1 — the PRD's user journeys, end to end (part 2: over several
 * runs, execution modes and set formats).
 *
 * Why this file exists: see part 1 (`stale-write-guards-e2e.test.ts`). Here:
 * applying again after a Drop, a v5 set from before the guard update, the
 * Silent execution mode, a replaced expectation across two runs, and waiting
 * v3/v4 sets (F7-AC3). Same real stack, from `stale-write-guards-harness.ts`.
 *
 * Not here: the mapping of a sticky notice to `new Notice(msg, 0)`. It is one
 * line of `main.ts`; this suite pins what the executor asks for.
 *
 * All vault content is invented; the v3/v4 fixtures are the audited ones the
 * unit suites already use.
 *
 * [ref: spec 009 PRD/User Journey Maps; PRD F5-AC2, F6-AC1, F6-AC3, F6-AC5,
 *  F7-AC1, F7-AC3; SDD/ADR-4, ADR-6]
 */

import { describe, expect, it } from "vitest";

import { markActionDropped, markActionFields } from "../../src/executor/jsonAppliedWriter";
import { isRefusal } from "../../src/executor/state";
import { FakeVaultFS } from "../../src/vault/FakeVaultFS";
import v3Fixture from "../fixtures/instructions/v3-depends-on-run.json";
import v4Fixture from "../fixtures/instructions/v4-asset-depends-on-run.json";

import {
	actionsById,
	bodyHash,
	contentOf,
	DAILY,
	INBOX,
	JSON_PATH,
	lastRunLog,
	makeHarness,
	MD_PATH,
	MOC,
	MOC_MD,
	refusalOf,
	seedVault,
	TOPIC,
	v5Set,
	writeFiles,
	type Harness,
	type NoticeCall,
	type RawAction,
	type RunResult,
} from "./stale-write-guards-harness";

// ===========================================================================
// Secondary journey 4 — applying again after a Drop
// ===========================================================================

describe("journey: running the set again after deciding a refusal with Drop", () => {
	const RENDERED = `${INBOX}/2026-12-29_a_idea.md`;
	const IDEA = "notes/Idea.md";
	const TOPIC_EDITED = "# Topic\nup:: [[Home]] [[Mine]]\n";
	const DRAFT = `${INBOX}/Topic draft.md`;
	const NOTES = [RENDERED, IDEA, TOPIC, DAILY, MOC, DRAFT];

	const actions: RawAction[] = [
		{ action: "move_note", id: "I01", source: RENDERED, destination: IDEA, title: "Idea" },
		{
			action: "add_relationship",
			id: "I02",
			target_moc_path: TOPIC,
			marker: "up::",
			line: "up:: [[Home]] [[Idea]]",
			expected_line: "up:: [[Home]]",
		},
		{
			action: "link_to_moc",
			id: "I03",
			target_moc: "Home",
			target_moc_path: MOC,
			line_to_add: "- [[Idea]]",
			anchor: { type: "heading", value: "Notes" },
			placement: "after",
			depends_on: ["I01"],
		},
		{
			action: "update_log_entry",
			id: "I04",
			daily_note_path: DAILY,
			date: "2026-12-29",
			section: "Log",
			position: "after_last_line",
			content: "filed [[Idea]]",
		},
		// Waits for the relationship the user is about to drop.
		{
			action: "delete_source",
			id: "I05",
			source_path: DRAFT,
			reason: "Origin consumed by the relationship.",
			depends_on: ["I02"],
			expected_body_sha256: bodyHash("draft\n"),
		},
	];
	const seed = (): Promise<FakeVaultFS> =>
		seedVault(
			{
				[RENDERED]: "# Idea\n",
				[TOPIC]: TOPIC_EDITED,
				[DAILY]: "# Daily\n\n## Log\n- woke up\n",
				[MOC]: MOC_MD,
				[DRAFT]: "draft\n",
			},
			v5Set(actions),
			[DRAFT],
		);

	it("keeps what was done, enters nothing twice, leaves the dropped change alone", async () => {
		const vault = await seed();
		const harness = makeHarness(vault);

		const first = await harness.run();
		expect(first.validationFailures).toEqual([]);
		expect(Object.fromEntries(first.outcomes)).toEqual({
			I01: { kind: "applied" },
			I02: refusalOf("expected_line", TOPIC),
			I03: { kind: "applied" },
			I04: { kind: "applied" },
			I05: { kind: "skipped-dependency", dependsOn: "I02" },
		});
		const afterFirst = await contentOf(vault, NOTES);
		expect(afterFirst[DAILY]).toBe("# Daily\n\n## Log\n- woke up\n- filed [[Idea]]\n");

		// The user's answer.
		expect(await markActionDropped(vault, JSON_PATH, "I02")).toBe(true);
		expect((await actionsById(vault)).get("I02")).toEqual({ ...actions[1], dropped: true });

		harness.hookRun.mockClear();
		const second = await harness.run();

		// Nothing is attempted: done stays done, the dropped change is no
		// record, its dependent is withheld.
		expect(second.outcomes.has("I02")).toBe(false);
		expect(second.outcomes.get("I05")).toEqual({ kind: "skipped-dependency", dependsOn: "I02" });
		expect(second.counts).toMatchObject({ applied: 0, failed: 0, "skipped-dependency": 1 });
		expect(harness.attemptedIds()).toEqual([]);

		// The vault is byte for byte what the first run left: one MOC entry,
		// one log line, the user's `up::` line.
		expect(await contentOf(vault, NOTES)).toEqual(afterFirst);
		expect((await vault.read(MOC)).match(/\[\[Idea\]\]/g)).toHaveLength(1);
		expect(await vault.read(TOPIC)).toBe(TOPIC_EDITED);
		expect(await vault.read(DRAFT)).toBe("draft\n");

		expect(harness.notices[1]).toEqual({ text: "Hashi run complete — 0 applied, 0 failed", sticky: false });
		expect(await lastRunLog(vault)).toContain("\nrefused: 0\n");

		// And a third time: the same.
		const third = await harness.run();
		expect(third.counts).toMatchObject({ applied: 0, failed: 0, "skipped-dependency": 1 });
		expect(await contentOf(vault, NOTES)).toEqual(afterFirst);
	});

	it("control: without the Drop the refused change is tried, and refused, again", async () => {
		const vault = await seed();
		const harness = makeHarness(vault);
		await harness.run();

		harness.hookRun.mockClear();
		const second = await harness.run();

		expect(second.outcomes.get("I02")).toEqual(refusalOf("expected_line", TOPIC));
		expect(harness.attemptedIds()).toEqual(["I02"]);
		expect(await vault.read(TOPIC)).toBe(TOPIC_EDITED);
	});
});

// ===========================================================================
// Secondary journey 5 — a set from before the update
// ===========================================================================

describe("journey: a v5 set built before the guard update", () => {
	const RENDERED = `${INBOX}/2026-12-29_a_idea.md`;
	const NOTES = [RENDERED, "notes/Idea.md", TOPIC];
	const move: RawAction = { action: "move_note", id: "I01", source: RENDERED, destination: "notes/Idea.md", title: "Idea" };
	const relationship: RawAction = {
		action: "add_relationship",
		id: "I02",
		target_moc_path: TOPIC,
		marker: "up::",
		line: "up:: [[Home]] [[Idea]]",
	};
	const files = { [RENDERED]: "# Idea\n", [TOPIC]: "# Topic\nup:: [[Home]]\n" };

	it("is refused as a whole with the rebuild message; nothing is written", async () => {
		const vault = await seedVault(files, v5Set([move, relationship]));
		const harness = makeHarness(vault);
		const before = await contentOf(vault, [...NOTES, JSON_PATH, MD_PATH]);

		const result = await harness.run();

		expect(result.validationFailures).toHaveLength(1);
		expect(result.validationFailures[0]).toContain(
			"/actions/1: add_relationship lacks expected_line. This set predates the guard update — have Tomo rebuild it",
		);
		expect(result.counts).toMatchObject({ applied: 0, failed: 0 });
		expect(result.outcomes.size).toBe(0);
		expect(harness.hookRun).not.toHaveBeenCalled();

		// Not even the unguarded move ran.
		expect(await contentOf(vault, [...NOTES, JSON_PATH, MD_PATH])).toEqual(before);
	});

	it("control: the same set with the field applies", async () => {
		const vault = await seedVault(files, v5Set([move, { ...relationship, expected_line: "up:: [[Home]]" }]));
		const { run } = makeHarness(vault);

		const result = await run();

		expect([...result.outcomes.values()]).toEqual([{ kind: "applied" }, { kind: "applied" }]);
		expect(await vault.read(TOPIC)).toBe("# Topic\nup:: [[Home]] [[Idea]]\n");
	});
});

// ===========================================================================
// Secondary journey 6 — applying without a window
// ===========================================================================

describe("journey: the Silent execution mode", () => {
	const actions: RawAction[] = [
		{
			action: "add_relationship",
			id: "I01",
			target_moc_path: TOPIC,
			marker: "up::",
			line: "up:: [[Home]] [[Idea]]",
			expected_line: "up:: [[Home]]",
		},
		{
			action: "update_tracker",
			id: "I02",
			daily_note_path: DAILY,
			date: "2026-12-29",
			field: "sleep",
			value: 6,
			syntax: "inline_field",
			expected_value: "",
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
	];
	const EDITED = { [TOPIC]: "# Topic\nup:: [[Home]] [[Mine]]\n", [DAILY]: "# Daily\nsleep:: 7\nmood:: ok\n" };
	const UNEDITED = { [TOPIC]: "# Topic\nup:: [[Home]]\n", [DAILY]: "# Daily\nsleep::\nmood:: ok\n" };

	it("opens no modal; the notice counts the refusals, points to the Fixer and stays up", async () => {
		const vault = await seedVault(EDITED, v5Set(actions));
		const { run, notices, executor } = makeHarness(vault, { executionMode: "silent" });

		const result = await run();

		// No state a modal waits in, and the store is back to idle at the end.
		expect(result.states).not.toContain("previewing");
		expect(executor.state.get()).toEqual({ kind: "idle" });

		expect(notices).toEqual([
			{
				text: "Hashi run complete — 1 applied, 0 failed, 2 refused — decide in the Instruction Fixer",
				sticky: true, // main.ts: new Notice(msg, 0)
			},
		]);

		const log = await lastRunLog(vault);
		expect(log).toContain("\nrefused: 2\n");
		expect(log).toContain("  failed: 2\n");
		expect(log).toContain("Instruction Fixer");
		expect(log).toContain(`add_relationship refused: expected_line in ${TOPIC}`);
		expect(log).toContain(`update_tracker refused: expected_value in ${DAILY}`);
	});

	it("a run with a preview reaches previewing and counts the refusals in the notice without keeping it up", async () => {
		const vault = await seedVault(EDITED, v5Set(actions));
		const { run, notices } = makeHarness(vault, { executionMode: "auto-run" });

		const result = await run();

		// Positive control for the silent run above: the same set does pass
		// through the state a modal waits in when the mode has a preview.
		expect(result.states).toContain("previewing");

		expect(notices).toEqual([
			{
				text: "Hashi run complete — 1 applied, 0 failed, 2 refused — decide in the Instruction Fixer",
				sticky: false,
			},
		]);
	});

	it("control: a silent run without refusals ends with the timed notice", async () => {
		const vault = await seedVault(UNEDITED, v5Set(actions));
		const { run, notices } = makeHarness(vault, { executionMode: "silent" });

		await run();

		expect(notices).toEqual([{ text: "Hashi run complete — 3 applied, 0 failed", sticky: false }]);
		expect(await lastRunLog(vault)).toContain("\nrefused: 0\n");
	});
});

// ===========================================================================
// Two runs — a replaced expectation survives the next run's flush
// ===========================================================================

describe("two runs: an expectation replaced by Apply anyway survives the applied-flag flush", () => {
	const LATE_MOC = "atlas/Late.md";
	const actions: RawAction[] = [
		{
			action: "add_relationship",
			id: "I01",
			target_moc_path: TOPIC,
			marker: "up::",
			line: "up:: [[Home]] [[Idea]]",
			expected_line: "up:: [[Home]]",
		},
		// Fails in the first run (no such MOC yet), applies in the second.
		{
			action: "link_to_moc",
			id: "I02",
			target_moc: "Late",
			target_moc_path: LATE_MOC,
			line_to_add: "- [[Idea]]",
			anchor: { type: "heading", value: "Notes" },
			placement: "after",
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
	];
	const SHOWN = "up:: [[Home]] [[Mine]]";
	const seed = (): Promise<FakeVaultFS> =>
		seedVault({ [TOPIC]: `# Topic\n${SHOWN}\n`, [DAILY]: "# Daily\nmood:: ok\n" }, v5Set(actions));

	/** Run 1, then the Fixer writes the shown text as I01's new expectation. */
	async function refusedThenPatched(): Promise<{ vault: FakeVaultFS; harness: Harness }> {
		const vault = await seed();
		const harness = makeHarness(vault);
		const first = await harness.run();
		expect(Object.fromEntries(first.outcomes)).toEqual({
			I01: refusalOf("expected_line", TOPIC),
			I02: { kind: "failed", reason: "MOC target missing" },
			I03: { kind: "applied" },
		});
		await markActionFields(vault, JSON_PATH, "I01", { expected_line: SHOWN });
		await vault.createFolder("atlas");
		await vault.create(LATE_MOC, "# Late\n\n## Notes\n");
		return { vault, harness };
	}

	it("the next run applies under the replaced expectation and its flush keeps the field", async () => {
		const { vault, harness } = await refusedThenPatched();

		const second = await harness.run();

		expect(second.outcomes.get("I01")).toEqual({ kind: "applied" });
		expect(second.outcomes.get("I02")).toEqual({ kind: "applied" });
		expect(await vault.read(TOPIC)).toBe("# Topic\nup:: [[Home]] [[Idea]]\n");
		const set = await actionsById(vault);
		expect(set.get("I01")).toEqual({ ...actions[0], expected_line: SHOWN, applied: true });
		expect(set.get("I02")).toMatchObject({ applied: true });
		expect(set.get("I03")).toEqual({ ...actions[2], applied: true });
	});

	it("a flush that flags another action leaves the replaced expectation of a still-open one", async () => {
		const { vault, harness } = await refusedThenPatched();
		// The note changes once more: I01 stays open in run 2 while I02 is flagged.
		const changedAgain = `# Topic\n${SHOWN} [[Later]]\n`;
		await vault.process(TOPIC, () => changedAgain);

		const second = await harness.run();

		expect(second.outcomes.get("I01")).toEqual(refusalOf("expected_line", TOPIC));
		expect(second.outcomes.get("I02")).toEqual({ kind: "applied" });
		expect(await vault.read(TOPIC)).toBe(changedAgain);
		const set = await actionsById(vault);
		expect(set.get("I02")).toMatchObject({ applied: true });
		// Not Tomo's original, not the newest text: what the user confirmed.
		expect(set.get("I01")).toEqual({ ...actions[0], expected_line: SHOWN });
	});
});

// ===========================================================================
// Older formats — v3 and v4 sets run as before (F7-AC3)
// ===========================================================================

describe("older formats: waiting v3 and v4 sets run as before, without the checks", () => {
	const OLD_INBOX = "100 Inbox";
	const EXPECTED_FIELDS = [
		"expected_line",
		"expected_value",
		"expected_block_sha256",
		"expected_section_sha256",
		"expected_body_sha256",
	];

	async function runFixture(
		fixture: unknown,
		setPath: string,
		files: Readonly<Record<string, string>>,
	): Promise<{ vault: FakeVaultFS; result: RunResult; notices: NoticeCall[] }> {
		const vault = new FakeVaultFS();
		await vault.createFolder(OLD_INBOX);
		await writeFiles(vault, files);
		await vault.create(setPath, JSON.stringify(fixture, null, 2) + "\n");
		const { run, notices } = makeHarness(vault, { tomoInboxFolder: OLD_INBOX });
		return { vault, result: await run(setPath), notices };
	}

	async function expectNoGuardTrace(vault: FakeVaultFS, setPath: string, result: RunResult): Promise<void> {
		expect(result.records.filter((record) => isRefusal(record.outcome))).toEqual([]);
		expect(await lastRunLog(vault, OLD_INBOX)).toContain("\nrefused: 0\n");
		for (const action of (await actionsById(vault, setPath)).values()) {
			for (const field of EXPECTED_FIELDS) expect(action).not.toHaveProperty(field);
			expect(action).not.toHaveProperty("dropped");
		}
	}

	it("the v3 fixture: every action applies, the origin is deleted though its text changed", async () => {
		const SET = `${OLD_INBOX}/2026-09-18_1130_instructions.json`;
		const RENDERED = `${OLD_INBOX}/2026-09-18_1130_zettelkasten-nummerierung-kodiert-verzweigung-nicht-chronologie.md`;
		const FILED = "Atlas/202 Notes/Zettelkasten-Nummerierung kodiert Verzweigung, nicht Chronologie.md";
		const ORIGIN = `${OLD_INBOX}/Zettelkasten Verzweigung.md`;

		const { vault, result, notices } = await runFixture(v3Fixture, SET, {
			[RENDERED]: "# Zettelkasten-Nummerierung\n",
			// A v3 set carries no fingerprint of the origin: whatever it holds
			// today, the deletion runs as it always did.
			[ORIGIN]: "Notiz.\n\nSpäter ergänzt.\n",
		});

		expect((v3Fixture as { schema_version: string }).schema_version).toBe("3");
		expect([...result.outcomes.keys()]).toEqual(["I01", "I05", "I06", "I07", "I08", "I09", "I10", "I11"]);
		expect([...result.outcomes.values()]).toEqual(Array(8).fill({ kind: "applied" }));
		expect(await vault.read(FILED)).toBe("# Zettelkasten-Nummerierung\n");
		expect(await vault.exists(ORIGIN)).toBe(false);
		expect(notices).toEqual([{ text: "Hashi run complete — 8 applied, 0 failed", sticky: false }]);
		await expectNoGuardTrace(vault, SET, result);
	});

	it("the v4-era asset fixture: all six apply, both origins go", async () => {
		const SET = `${OLD_INBOX}/2026-10-13_0905_instructions.json`;
		const files = {
			[`${OLD_INBOX}/Dresden.md`]: "Stadtplan von 1938.\n\n![[karte.png]]\n",
			[`${OLD_INBOX}/Leipzig.md`]: "Vergleich mit Dresden.\n\n![[karte.png]]\n![[plan.png]]\n",
			[`${OLD_INBOX}/Scans/karte.png`]: "inbox karte",
			[`${OLD_INBOX}/Scans/plan.png`]: "inbox plan",
			[`${OLD_INBOX}/2026-10-13_0905_dresden.md`]: "# Dresden\n",
			[`${OLD_INBOX}/2026-10-13_0905_leipzig.md`]: "# Leipzig\n",
		};

		const { vault, result } = await runFixture(v4Fixture, SET, files);

		expect([...result.outcomes.values()]).toEqual(Array(6).fill({ kind: "applied" }));
		expect(await vault.read("Atlas/202 Notes/Dresden.md")).toBe("# Dresden\n");
		expect(await vault.read("Atlas/290 Assets/296 Maps/karte.png")).toBe("inbox karte");
		expect(await vault.read("Atlas/290 Assets/295 Attachments/plan (2).png")).toBe("inbox plan");
		expect(await vault.exists(`${OLD_INBOX}/Dresden.md`)).toBe(false);
		expect(await vault.exists(`${OLD_INBOX}/Leipzig.md`)).toBe(false);
		await expectNoGuardTrace(vault, SET, result);
	});

	it("the same fixture as schema_version 4: the same outcomes", async () => {
		const SET = `${OLD_INBOX}/2026-10-13_0905_instructions.json`;
		const files = {
			[`${OLD_INBOX}/Dresden.md`]: "Stadtplan von 1938, später ergänzt.\n",
			[`${OLD_INBOX}/Leipzig.md`]: "Vergleich mit Dresden.\n",
			[`${OLD_INBOX}/Scans/karte.png`]: "inbox karte",
			[`${OLD_INBOX}/Scans/plan.png`]: "inbox plan",
			[`${OLD_INBOX}/2026-10-13_0905_dresden.md`]: "# Dresden\n",
			[`${OLD_INBOX}/2026-10-13_0905_leipzig.md`]: "# Leipzig\n",
		};

		const { vault, result } = await runFixture({ ...v4Fixture, schema_version: "4" }, SET, files);

		expect([...result.outcomes.values()]).toEqual(Array(6).fill({ kind: "applied" }));
		expect(await vault.exists(`${OLD_INBOX}/Dresden.md`)).toBe(false);
		await expectNoGuardTrace(vault, SET, result);
	});

	it("a v4 set changes an edited `up::` line and a filled tracker as it did before the update", async () => {
		const set = {
			schema_version: "4",
			type: "tomo-instructions",
			generated: "2026-10-13T09:05:00Z",
			profile: null,
			actions: [
				{ action: "add_relationship", id: "I01", target_moc_path: TOPIC, marker: "up::", line: "up:: [[Home]] [[Idea]]" },
				{
					action: "update_tracker",
					id: "I02",
					daily_note_path: DAILY,
					date: "2026-12-29",
					field: "sleep",
					value: 6,
					syntax: "inline_field",
				},
			],
		};
		const vault = await seedVault(
			{ [TOPIC]: "# Topic\nup:: [[Home]] [[Mine]]\n", [DAILY]: "# Daily\nsleep:: 7\n" },
			set,
		);
		const { run, notices } = makeHarness(vault);

		const result = await run();

		expect([...result.outcomes.values()]).toEqual([{ kind: "applied" }, { kind: "applied" }]);
		expect(await vault.read(TOPIC)).toBe("# Topic\nup:: [[Home]] [[Idea]]\n");
		expect(await vault.read(DAILY)).toBe("# Daily\nsleep:: 6\n");
		expect(notices).toEqual([{ text: "Hashi run complete — 2 applied, 0 failed", sticky: false }]);
	});
});
