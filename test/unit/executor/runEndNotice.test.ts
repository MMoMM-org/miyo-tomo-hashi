/**
 * Spec 009 T5.1 — the text of the notice a run ends with.
 *
 * Refusals are counted apart from the other failures and the notice points to
 * the Instruction Fixer; one refusal is named by kind and note. The text is
 * built from kind and path only, never from a value (F6-AC7).
 *
 * [ref: PRD/F6-AC1, F6-AC7; SDD/User Interface & UX]
 */

import { describe, expect, it } from "vitest";

import { refusalReason } from "../../../src/actions/guards/refusal.js";
import { runEndNotice } from "../../../src/executor/runEndNotice.js";
import type { ActionRecord, RunCounts } from "../../../src/executor/state.js";

const DAILY = "Daily/2026-03-01.md";

function record(id: string, outcome: ActionRecord["outcome"], kind: ActionRecord["kind"] = "move_note"): ActionRecord {
	return { fileId: "inbox/a_instructions.json", id, kind, summary: "", outcome };
}

function refused(id: string): ActionRecord {
	return record(
		id,
		{
			kind: "failed",
			reason: refusalReason("update_tracker", "expected_value", DAILY),
			refusal: { field: "expected_value", path: DAILY },
		},
		"update_tracker",
	);
}

function counts(applied: number, failed: number): RunCounts {
	return {
		applied,
		failed,
		"skipped-already": 0,
		"skipped-dependency": 0,
		"skipped-cancelled": 0,
		pending: 0,
		durationMs: 0,
	};
}

const boom = record("I09", { kind: "failed", reason: "boom" });

describe("runEndNotice", () => {
	it("keeps today's text when nothing was refused", () => {
		expect(runEndNotice({ counts: counts(5, 1), records: [boom], cleanupSkipped: 0 })).toEqual({
			text: "Hashi run complete — 5 applied, 1 failed",
			refused: 0,
			notRun: 0,
		});
	});

	it("counts refusals apart from the other failures and points to the Fixer", () => {
		expect(
			runEndNotice({ counts: counts(5, 3), records: [refused("I07"), refused("I08"), boom], cleanupSkipped: 0 }),
		).toEqual({
			text: "Hashi run complete — 5 applied, 1 failed, 2 refused — decide in the Instruction Fixer",
			refused: 2,
			notRun: 0,
		});
	});

	it("names kind and note when exactly one change was refused", () => {
		expect(runEndNotice({ counts: counts(5, 2), records: [refused("I07"), boom], cleanupSkipped: 0 })).toEqual({
			text:
				"Hashi run complete — 5 applied, 1 failed, 1 refused: update_tracker in Daily/2026-03-01.md " +
				"changed since Tomo read it — decide in the Instruction Fixer",
			refused: 1,
			notRun: 0,
		});
	});

	it("says what it found for a single text_at_top refusal, not a change (#257)", () => {
		const topText = record(
			"I08",
			{
				kind: "failed",
				reason: refusalReason("delete_source", "text_at_top", "inbox/Top.md"),
				refusal: { field: "text_at_top", path: "inbox/Top.md" },
			},
			"delete_source",
		);

		expect(runEndNotice({ counts: counts(0, 1), records: [topText], cleanupSkipped: 0 }).text).toBe(
			"Hashi run complete — 0 applied, 0 failed, 1 refused: delete_source in inbox/Top.md " +
				"has text between its first two --- lines — decide in the Instruction Fixer",
		);
	});

	it("keeps the clean-up note, after the refusals", () => {
		expect(runEndNotice({ counts: counts(0, 0), records: [], cleanupSkipped: 2 }).text).toBe(
			"Hashi run complete — 0 applied, 0 failed · cleanup skipped for 2 set(s), see the developer console",
		);
		expect(
			runEndNotice({ counts: counts(1, 2), records: [refused("I07"), refused("I08")], cleanupSkipped: 1 }).text,
		).toBe(
			"Hashi run complete — 1 applied, 0 failed, 2 refused — decide in the Instruction Fixer" +
				" · cleanup skipped for 1 set(s), see the developer console",
		);
	});
});

describe("runEndNotice — sets that did not run", () => {
	it("names how many sets failed validation and did not run", () => {
		const notice = runEndNotice({ counts: counts(1, 0), records: [], cleanupSkipped: 0, notRun: 2 });

		expect(notice.text).toBe("Hashi run complete — 1 applied, 0 failed · 2 set(s) not run, see the run log");
		expect(notice.notRun).toBe(2);
	});

	it("says nothing about it when every set ran", () => {
		const notice = runEndNotice({ counts: counts(1, 0), records: [], cleanupSkipped: 0 });

		expect(notice.text).toBe("Hashi run complete — 1 applied, 0 failed");
		expect(notice.notRun).toBe(0);
	});
});
