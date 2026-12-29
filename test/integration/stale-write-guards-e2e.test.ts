/**
 * Spec 009 T6.1 — the PRD's user journeys, end to end (part 1: one run).
 *
 * Why this file exists: Phases 1-5 prove each guard, the ledger, the drops,
 * the clean-up, the notice and the Fixer decisions on their own. A journey of
 * the PRD crosses all of them, so each one runs here once as the user would
 * meet it: a v5 set on `FakeVaultFS` through the real validator, executor,
 * writer and run log (see `stale-write-guards-harness.ts`).
 *
 * Here: the primary journey (an edited `up::` line, refused and applied
 * anyway), the tracker that already has a value, the extended inbox note and
 * the taken destination. Part 2 (`stale-write-guards-rerun-e2e.test.ts`) has
 * the journeys over several runs, modes and formats.
 *
 * Every guard journey has a control: the same set and vault without the
 * user's edit, which must apply. A guard that refused everything would pass
 * the journeys and fail the controls.
 *
 * Not here: the Suggestions Editor's `7 → 6` row (journey "tracker", approver
 * side). It is a rendering of the suggestions document and has no executor
 * part; the T5.4 unit suites of the Suggestions Editor cover it.
 *
 * All vault content is invented.
 *
 * [ref: spec 009 PRD/User Journey Maps; PRD F1-AC2, F2-AC5, F4-AC2, F4-AC6,
 *  F5-AC2..AC4, F6-AC3, F6-AC5, F6-AC7]
 */

import { describe, expect, it } from "vitest";

import { markActionDropped, markActionFields } from "../../src/executor/jsonAppliedWriter";
import { isRefusal } from "../../src/executor/state";
import type { ActionOutcome } from "../../src/executor/state";
import type { FakeVaultFS } from "../../src/vault/FakeVaultFS";

import {
	actionsById,
	applyAnyway,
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
	runLogPaths,
	seedVault,
	SUGGESTIONS,
	TOPIC,
	v5Set,
	type RawAction,
} from "./stale-write-guards-harness";

// ===========================================================================
// Primary journey — apply a set after editing a note
// ===========================================================================

describe("primary journey: a set with five changes, `up::` edited in one note", () => {
	const RENDERED = `${INBOX}/2026-12-29_a_idea.md`;
	const IDEA = "notes/Idea.md";
	const ORIGIN = `${INBOX}/Idea raw.md`;
	const TOPIC_AS_TOMO_READ = "# Topic\nup:: [[Home]]\n\nBody.\n";
	// The user added a link and a sentence after the proposal.
	const TOPIC_EDITED = "# Topic\nup:: [[Home]] [[Mine]]\n\nBody. My own words.\n";
	const NOTES = [RENDERED, IDEA, ORIGIN, TOPIC, DAILY, MOC];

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
			action: "update_tracker",
			id: "I03",
			daily_note_path: DAILY,
			date: "2026-12-29",
			field: "mood",
			value: "good",
			syntax: "inline_field",
			expected_value: "ok",
		},
		{
			action: "link_to_moc",
			id: "I04",
			target_moc: "Home",
			target_moc_path: MOC,
			line_to_add: "- [[Idea]]",
			anchor: { type: "heading", value: "Notes" },
			placement: "after",
			depends_on: ["I01"],
		},
		{
			action: "delete_source",
			id: "I05",
			source_path: ORIGIN,
			reason: "Origin consumed by 1 atomic.",
			depends_on: ["I01"],
			expected_body_sha256: bodyHash("raw idea\n"),
		},
	];

	const seed = (topic: string): Promise<FakeVaultFS> =>
		seedVault(
			{
				[RENDERED]: "# Idea\n",
				[ORIGIN]: "raw idea\n",
				[TOPIC]: topic,
				[DAILY]: "# Daily\nmood:: ok\n",
				[MOC]: MOC_MD,
			},
			v5Set(actions),
			[ORIGIN],
		);

	it("applies four, refuses the relationship, and says so without quoting the note", async () => {
		const vault = await seed(TOPIC_EDITED);
		const { run, notices } = makeHarness(vault);

		const result = await run();

		expect(Object.fromEntries(result.outcomes)).toEqual({
			I01: { kind: "applied" },
			I02: refusalOf("expected_line", TOPIC),
			I03: { kind: "applied" },
			I04: { kind: "applied" },
			I05: { kind: "applied" },
		});
		expect(result.counts).toMatchObject({ applied: 4, failed: 1, "skipped-dependency": 0 });

		// The vault: four changes made, the user's line as they left it.
		expect(await vault.read(TOPIC)).toBe(TOPIC_EDITED);
		expect(await vault.read(IDEA)).toBe("# Idea\n");
		expect(await vault.read(DAILY)).toBe("# Daily\nmood:: good\n");
		expect(await vault.read(MOC)).toContain("- [[Idea]]");
		expect(await vault.exists(ORIGIN)).toBe(false);

		// The summary: the refused record names kind and note.
		const refused = result.records.filter((record) => isRefusal(record.outcome));
		expect(refused.map((record) => [record.id, record.kind])).toEqual([["I02", "add_relationship"]]);
		const reason = (refused[0]?.outcome as Extract<ActionOutcome, { kind: "failed" }>).reason;
		expect(reason).toBe(
			`add_relationship refused: expected_line in ${TOPIC} changed since Tomo read it — decide in the Instruction Fixer`,
		);

		// The notice.
		expect(notices).toEqual([
			{
				text:
					`Hashi run complete — 4 applied, 0 failed, 1 refused: add_relationship in ${TOPIC} ` +
					"changed since Tomo read it — decide in the Instruction Fixer",
				sticky: true,
			},
		]);

		// The run log: counted on its own, named by kind and note.
		expect(await runLogPaths(vault)).toHaveLength(1);
		const log = await lastRunLog(vault);
		expect(log).toContain("\nrefused: 1\n");
		expect(log).toContain("  applied: 4\n");
		expect(log).toContain("  failed: 1\n");
		expect(log).toContain(reason);
		expect(log).toContain("Instruction Fixer");

		// Nowhere a value or note text: not the user's, not Tomo's (F6-AC7).
		for (const text of [reason, notices[0]?.text ?? "", log]) {
			for (const secret of ["[[Mine]]", "My own words", "up:: [[Home]]", "[[Idea]]"]) {
				expect(text).not.toContain(secret);
			}
		}

		// The set file: four flags, the refused action untouched.
		const after = await actionsById(vault);
		for (const id of ["I01", "I03", "I04", "I05"]) expect(after.get(id)).toMatchObject({ applied: true });
		expect(after.get("I02")).toEqual(actions[1]);
	});

	it("Apply anyway makes only that change, against the text the user was shown", async () => {
		const vault = await seed(TOPIC_EDITED);
		const { run, executor, notices } = makeHarness(vault);
		await run();
		const notesBefore = await contentOf(vault, NOTES);
		const setBefore = await actionsById(vault);

		const { shown, outcome } = await applyAnyway(vault, executor, "I02");

		expect(shown).toBe("up:: [[Home]] [[Mine]]");
		expect(outcome).toEqual({ kind: "applied" });

		// Only the guarded line of that one note changed.
		expect(await vault.read(TOPIC)).toBe("# Topic\nup:: [[Home]] [[Idea]]\n\nBody. My own words.\n");
		expect(await contentOf(vault, NOTES)).toEqual({
			...notesBefore,
			[TOPIC]: "# Topic\nup:: [[Home]] [[Idea]]\n\nBody. My own words.\n",
		});

		// Only that action changed in the set: applied, under the shown text.
		const setAfter = await actionsById(vault);
		expect(setAfter.get("I02")).toEqual({
			...actions[1],
			expected_line: "up:: [[Home]] [[Mine]]",
			applied: true,
		});
		for (const id of ["I01", "I03", "I04", "I05"]) expect(setAfter.get(id)).toEqual(setBefore.get(id));

		// Its own log, and a notice that does not stay up (the Fixer shows it).
		expect(await runLogPaths(vault)).toHaveLength(2);
		const log = await lastRunLog(vault);
		expect(log).toContain("\nsingle_action: I02\n");
		expect(log).toContain("\nrefused: 0\n");
		expect(notices[1]).toEqual({ text: "Hashi run complete — 1 applied, 0 failed", sticky: false });
	});

	it("Apply anyway is refused again when the note changed after the text was shown", async () => {
		const vault = await seed(TOPIC_EDITED);
		const { run, executor } = makeHarness(vault);
		await run();

		// The expectation of what the user saw is written, then the note changes
		// before the action runs: the handler's guard has the last word.
		await markActionFields(vault, JSON_PATH, "I02", { expected_line: "up:: [[Home]] [[Mine]]" });
		const changedAgain = TOPIC_EDITED.replace("[[Mine]]", "[[Mine]] [[Later]]");
		await vault.process(TOPIC, () => changedAgain);

		const outcome = await executor.executeAction(JSON_PATH, "I02");

		expect(outcome).toEqual(refusalOf("expected_line", TOPIC));
		expect(await vault.read(TOPIC)).toBe(changedAgain);
		expect((await actionsById(vault)).get("I02")).not.toHaveProperty("applied");
	});

	it("control: without the edit all five apply and nothing is refused", async () => {
		const vault = await seed(TOPIC_AS_TOMO_READ);
		const { run, notices } = makeHarness(vault);

		const result = await run();

		expect([...result.outcomes.values()]).toEqual(Array(5).fill({ kind: "applied" }));
		expect(await vault.read(TOPIC)).toBe("# Topic\nup:: [[Home]] [[Idea]]\n\nBody.\n");
		expect(await lastRunLog(vault)).toContain("\nrefused: 0\n");
		expect(notices).toEqual([{ text: "Hashi run complete — 5 applied, 0 failed", sticky: false }]);
	});
});

// ===========================================================================
// Secondary journey 1 — a tracker that already has a value
// ===========================================================================

describe("journey: a tracker that already has 7", () => {
	// Tomo read the field without a value and proposes 6.
	const tracker: RawAction = {
		action: "update_tracker",
		id: "I01",
		daily_note_path: DAILY,
		date: "2026-12-29",
		field: "sleep",
		value: 6,
		syntax: "inline_field",
		expected_value: "",
	};
	const other: RawAction = {
		action: "update_tracker",
		id: "I02",
		daily_note_path: DAILY,
		date: "2026-12-29",
		field: "mood",
		value: "good",
		syntax: "inline_field",
		expected_value: "ok",
	};

	it("leaves the 7 the user entered and refuses only that change", async () => {
		const vault = await seedVault({ [DAILY]: "# Daily\nsleep:: 7\nmood:: ok\n" }, v5Set([tracker, other]));
		const { run, notices } = makeHarness(vault);

		const result = await run();

		expect([...result.outcomes.entries()]).toEqual([
			["I01", refusalOf("expected_value", DAILY)],
			["I02", { kind: "applied" }],
		]);
		expect(await vault.read(DAILY)).toBe("# Daily\nsleep:: 7\nmood:: good\n");
		expect(notices[0]?.text).toContain(`1 refused: update_tracker in ${DAILY}`);
		expect(await lastRunLog(vault)).toContain("\nrefused: 1\n");
		expect((await actionsById(vault)).get("I01")).toEqual(tracker);
	});

	it("keeps the 7 in the next run once the user dropped the change", async () => {
		const vault = await seedVault({ [DAILY]: "# Daily\nsleep:: 7\nmood:: ok\n" }, v5Set([tracker, other]));
		const { run } = makeHarness(vault);
		await run();

		expect(await markActionDropped(vault, JSON_PATH, "I01")).toBe(true);
		const second = await run();

		expect(second.outcomes.has("I01")).toBe(false);
		expect(second.counts).toMatchObject({ applied: 0, failed: 0 });
		expect(await vault.read(DAILY)).toBe("# Daily\nsleep:: 7\nmood:: good\n");
	});

	it("control: a field that is still empty gets the 6", async () => {
		const vault = await seedVault({ [DAILY]: "# Daily\nsleep::\nmood:: ok\n" }, v5Set([tracker, other]));
		const { run } = makeHarness(vault);

		const result = await run();

		expect([...result.outcomes.values()]).toEqual([{ kind: "applied" }, { kind: "applied" }]);
		expect(await vault.read(DAILY)).toBe("# Daily\nsleep:: 6\nmood:: good\n");
	});
});

// ===========================================================================
// Secondary journey 2 — an extended inbox note
// ===========================================================================

describe("journey: an inbox note the user extended after the proposal", () => {
	const RENDERED = `${INBOX}/2026-12-29_a_walk.md`;
	const FILED = "notes/Walk.md";
	const ORIGIN = `${INBOX}/Walk.md`;
	const ORIGIN_AS_TOMO_READ = "Walked along the river.\n";
	const ORIGIN_EXTENDED = "Walked along the river.\n\nSaw a kingfisher on the way back.\n";

	const actions: RawAction[] = [
		{ action: "move_note", id: "I01", source: RENDERED, destination: FILED, title: "Walk" },
		{
			action: "delete_source",
			id: "I02",
			source_path: ORIGIN,
			reason: "Origin consumed by 1 atomic.",
			depends_on: ["I01"],
			expected_body_sha256: bodyHash(ORIGIN_AS_TOMO_READ),
		},
	];
	const seed = (origin: string): Promise<FakeVaultFS> =>
		seedVault({ [RENDERED]: "# Walk\n", [ORIGIN]: origin }, v5Set(actions), [ORIGIN]);

	it("files the new note, keeps the source and says why", async () => {
		const vault = await seed(ORIGIN_EXTENDED);
		const { run, notices } = makeHarness(vault, { cleanupAfterFullApply: true });

		const result = await run();

		expect([...result.outcomes.entries()]).toEqual([
			["I01", { kind: "applied" }],
			["I02", refusalOf("expected_body_sha256", ORIGIN)],
		]);
		expect(await vault.read(FILED)).toBe("# Walk\n");
		expect(await vault.read(ORIGIN)).toBe(ORIGIN_EXTENDED);
		expect(notices[0]?.text).toBe(
			`Hashi run complete — 1 applied, 0 failed, 1 refused: delete_source in ${ORIGIN} ` +
				"changed since Tomo read it — decide in the Instruction Fixer",
		);
		const log = await lastRunLog(vault);
		expect(log).toContain(`delete_source refused: expected_body_sha256 in ${ORIGIN} changed since Tomo read it`);
		expect(log).not.toContain("kingfisher");

		// An undecided refusal: no clean-up yet, the set stays.
		for (const path of [JSON_PATH, MD_PATH, SUGGESTIONS]) expect(await vault.exists(path)).toBe(true);
		expect(log).not.toContain("trashed");
	});

	it("the clean-up keeps the source once the user dropped the deletion", async () => {
		const vault = await seed(ORIGIN_EXTENDED);
		const { run } = makeHarness(vault, { cleanupAfterFullApply: true });
		await run();

		expect(await markActionDropped(vault, JSON_PATH, "I02")).toBe(true);
		const second = await run();

		// Every action is handled now: the set and the suggestions doc go, the
		// source of the deletion that was not applied stays.
		for (const path of [JSON_PATH, MD_PATH, SUGGESTIONS]) expect(await vault.exists(path)).toBe(false);
		expect(await vault.read(ORIGIN)).toBe(ORIGIN_EXTENDED);
		expect(await vault.read(FILED)).toBe("# Walk\n");
		expect(second.warnings.filter((line) => line.includes("cleanup"))).toEqual([
			`[hashi:exec] cleanup ${JSON_PATH}: source kept: deletion not applied: ${ORIGIN}`,
		]);
		const log = await lastRunLog(vault);
		expect(log).toContain(`source kept: deletion not applied: ${ORIGIN}`);
		expect(log).not.toContain(`- trashed: ${ORIGIN}`);
	});

	it("control: an unchanged source is deleted and the set is cleaned up", async () => {
		const vault = await seed(ORIGIN_AS_TOMO_READ);
		const { run } = makeHarness(vault, { cleanupAfterFullApply: true });

		const result = await run();

		expect([...result.outcomes.values()]).toEqual([{ kind: "applied" }, { kind: "applied" }]);
		expect(await vault.exists(ORIGIN)).toBe(false);
		for (const path of [JSON_PATH, MD_PATH, SUGGESTIONS]) expect(await vault.exists(path)).toBe(false);
	});

	it("control: an edit to the frontmatter only is not the user's text — the source is deleted", async () => {
		const vault = await seed(`---\nstatus: read\n---\n${ORIGIN_AS_TOMO_READ}`);
		const { run } = makeHarness(vault);

		const result = await run();

		expect(result.outcomes.get("I02")).toEqual({ kind: "applied" });
		expect(await vault.exists(ORIGIN)).toBe(false);
	});
});

// ===========================================================================
// Secondary journey 3 — a destination that was taken
// ===========================================================================

describe("journey: one of three notes cannot be moved", () => {
	const names = ["Alpha", "Beta", "Gamma"] as const;
	const rendered = (name: string): string => `${INBOX}/2026-12-29_a_${name.toLowerCase()}.md`;
	const filed = (name: string): string => `notes/${name}.md`;
	const origin = (name: string): string => `${INBOX}/${name}.md`;
	const OCCUPANT = "A note the user created here meanwhile.\n";

	// Per note: move (I01-I03), MOC entry under a new heading (I04-I06),
	// source deletion (I07-I09).
	const actions: RawAction[] = [
		...names.map((name, i) => ({
			action: "move_note",
			id: `I0${i + 1}`,
			source: rendered(name),
			destination: filed(name),
			title: name,
		})),
		...names.map((name, i) => ({
			action: "link_to_moc",
			id: `I0${i + 4}`,
			target_moc: "Home",
			target_moc_path: MOC,
			line_to_add: `- [[${name}]]`,
			anchor: { type: "heading", value: "Notes" },
			placement: "before",
			new_section: "Greek letters",
			depends_on: [`I0${i + 1}`],
		})),
		...names.map((name, i) => ({
			action: "delete_source",
			id: `I0${i + 7}`,
			source_path: origin(name),
			reason: "Origin consumed by 1 atomic.",
			depends_on: [`I0${i + 1}`],
			expected_body_sha256: bodyHash(`raw ${name}\n`),
		})),
	];

	const seed = (extra: Readonly<Record<string, string>> = {}): Promise<FakeVaultFS> => {
		const files: Record<string, string> = { [MOC]: MOC_MD, ...extra };
		for (const name of names) {
			files[rendered(name)] = `# ${name}\n`;
			files[origin(name)] = `raw ${name}\n`;
		}
		return seedVault(files, v5Set(actions), names.map(origin));
	};

	it("files and lists the other two; the third is in no MOC and its source is kept", async () => {
		const vault = await seed({ [filed("Beta")]: OCCUPANT });
		const { run, notices } = makeHarness(vault);

		const result = await run();

		expect(Object.fromEntries(result.outcomes)).toEqual({
			I01: { kind: "applied" },
			I02: expect.objectContaining({ kind: "failed" }),
			I03: { kind: "applied" },
			I04: { kind: "applied" },
			I05: { kind: "skipped-dependency", dependsOn: "I02" },
			I06: { kind: "applied" },
			I07: { kind: "applied" },
			I08: { kind: "skipped-dependency", dependsOn: "I02" },
			I09: { kind: "applied" },
		});
		// A taken destination is a failure, not a refusal: nothing to decide.
		expect(isRefusal(result.outcomes.get("I02"))).toBe(false);
		expect(result.counts).toMatchObject({ applied: 6, failed: 1, "skipped-dependency": 2 });

		// The two that moved are filed, and their sources are gone.
		expect(await vault.read(filed("Alpha"))).toBe("# Alpha\n");
		expect(await vault.read(filed("Gamma"))).toBe("# Gamma\n");
		expect(await vault.exists(origin("Alpha"))).toBe(false);
		expect(await vault.exists(origin("Gamma"))).toBe(false);

		// The third: nothing written into the note in its place, source and
		// rendered note kept.
		expect(await vault.read(filed("Beta"))).toBe(OCCUPANT);
		expect(await vault.read(rendered("Beta"))).toBe("# Beta\n");
		expect(await vault.read(origin("Beta"))).toBe("raw Beta\n");

		// The MOC: the heading once, two entries, no link to the third.
		const moc = await vault.read(MOC);
		expect(moc).toBe("# Home\n\n## Greek letters\n\n- [[Alpha]]\n- [[Gamma]]\n\n## Notes\n- [[Old]]\n");
		expect(moc).not.toContain("[[Beta]]");

		expect(notices).toEqual([{ text: "Hashi run complete — 6 applied, 1 failed", sticky: false }]);
		expect(await lastRunLog(vault)).toContain("\nrefused: 0\n");
	});

	it("control: with the destination free all three are filed and listed", async () => {
		const vault = await seed();
		const { run } = makeHarness(vault);

		const result = await run();

		expect([...result.outcomes.values()]).toEqual(Array(9).fill({ kind: "applied" }));
		expect(await vault.read(MOC)).toBe(
			"# Home\n\n## Greek letters\n\n- [[Alpha]]\n- [[Beta]]\n- [[Gamma]]\n\n## Notes\n- [[Old]]\n",
		);
		for (const name of names) expect(await vault.exists(origin(name))).toBe(false);
	});
});
