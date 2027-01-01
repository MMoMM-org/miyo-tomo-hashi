/**
 * Spec 009 T5.1 — how the execution modal reports refusals and drops.
 *
 * A refusal is a `failed` outcome with a `refusal` marker (ADR-2). The modal
 * counts it apart from the other failures (⚠ beside ✗, so the four numbers add
 * up to the action count), names note, kind and field, and points to the
 * Instruction Fixer, where the decision is made (ADR-7). The preview shows
 * dropped actions without counting them as remaining.
 *
 * [ref: PRD/F6-AC1, F6-AC7; SDD/User Interface & UX]
 */

import "obsidian";
import { describe, expect, it, vi } from "vitest";

import { refusalReason } from "../../../../src/actions/guards/refusal";
import { isRefusal } from "../../../../src/executor/state";
import type { ActionRecord, RunCounts, RunState } from "../../../../src/executor/state";
import { renderPreviewView } from "../../../../src/ui/modalContent/previewView";
import { renderProgressView, updateProgressView } from "../../../../src/ui/modalContent/progressView";
import { GLYPH_REFUSED, glyphForOutcome, rowAriaLabel } from "../../../../src/ui/modalContent/shared";
import { renderSummaryView } from "../../../../src/ui/modalContent/summaryView";

const SET_A = "inbox/2026-03-01_a_instructions.json";
const SET_B = "inbox/2026-03-01_b_instructions.json";
const DAILY = "Daily/2026-03-01.md";

function record(overrides: Partial<ActionRecord> = {}): ActionRecord {
	return { fileId: SET_A, id: "I01", kind: "create_moc", summary: "a → b", outcome: null, ...overrides };
}

function refusedTracker(overrides: Partial<ActionRecord> = {}): ActionRecord {
	return record({
		id: "I07",
		kind: "update_tracker",
		summary: `${DAILY} :: mood`,
		outcome: {
			kind: "failed",
			reason: refusalReason("update_tracker", "expected_value", DAILY),
			refusal: { field: "expected_value", path: DAILY },
		},
		...overrides,
	});
}

function failed(overrides: Partial<ActionRecord> = {}): ActionRecord {
	return record({ id: "I09", outcome: { kind: "failed", reason: "heading not found" }, ...overrides });
}

function counts(overrides: Partial<RunCounts> = {}): RunCounts {
	return {
		applied: 0,
		"skipped-already": 0,
		"skipped-dependency": 0,
		"skipped-cancelled": 0,
		failed: 0,
		pending: 0,
		durationMs: 0,
		...overrides,
	};
}

function summary(records: ActionRecord[], c: Partial<RunCounts>): Extract<RunState, { kind: "summary" }> {
	return { kind: "summary", mode: "confirm", records, counts: counts(c), logFilePath: null };
}

function running(records: ActionRecord[], currentIndex = 0): Extract<RunState, { kind: "running" }> {
	return { kind: "running", mode: "auto-run", records, currentIndex };
}

function host(): HTMLElement {
	return document.createElement("div");
}

function buttonLabels(el: HTMLElement): string[] {
	return Array.from(el.querySelectorAll("button")).map((b) => b.textContent ?? "");
}

describe("isRefusal", () => {
	it("is true only for a failed outcome that carries the refusal marker", () => {
		expect(isRefusal(refusedTracker().outcome)).toBe(true);
		expect(isRefusal({ kind: "failed", reason: "heading not found" })).toBe(false);
		// The marker decides, never the reason text.
		expect(isRefusal({ kind: "failed", reason: refusalReason("update_tracker", "expected_value", DAILY) })).toBe(false);
		expect(isRefusal({ kind: "applied" })).toBe(false);
		expect(isRefusal(null)).toBe(false);
	});
});

describe("summary — refusals", () => {
	// 5 applied + 2 skipped + 1 failed + 2 refused = 10 actions; the executor's
	// `counts.failed` is 3, because a refusal stays a failure there.
	const records = [
		...Array.from({ length: 5 }, (_, i) => record({ id: `I0${i + 1}`, outcome: { kind: "applied" } })),
		record({ id: "I06", outcome: { kind: "skipped-dependency", dependsOn: "I07" } }),
		refusedTracker(),
		refusedTracker({ id: "I08", summary: "Daily/2026-03-02.md :: mood" }),
		failed(),
		record({ id: "I10", outcome: { kind: "skipped-cancelled" } }),
	];
	const state = summary(records, {
		applied: 5,
		"skipped-dependency": 1,
		"skipped-cancelled": 1,
		failed: 3,
		durationMs: 3200,
	});

	it("counts refusals apart from the other failures in the stats line and its aria label", () => {
		const el = host();
		renderSummaryView(el, state, {});
		const stats = el.querySelector(".hashi-execution-modal-stats");
		expect(stats?.textContent).toBe("✓ 5 · ⊘ 2 · ✗ 1 · ⚠ 2 (3.2s)");
		expect(stats?.getAttribute("aria-label")).toBe("5 applied, 2 skipped, 1 failed, 2 refused, 3.2 seconds");
		expect(GLYPH_REFUSED).toBe("⚠");
	});

	it("omits the refused count when nothing was refused", () => {
		const el = host();
		renderSummaryView(el, summary([failed()], { failed: 1, durationMs: 1000 }), {});
		const stats = el.querySelector(".hashi-execution-modal-stats");
		expect(stats?.textContent).toBe("✓ 0 · ⊘ 0 · ✗ 1 (1.0s)");
		expect(stats?.getAttribute("aria-label")).toBe("0 applied, 0 skipped, 1 failed, 1.0 seconds");
		expect(el.querySelector(".hashi-execution-modal-refusal-hint")).toBeNull();
		expect(el.querySelector(".hashi-execution-modal-refusal-list")).toBeNull();
	});

	it("says in a hint line what happened and where to decide", () => {
		const el = host();
		renderSummaryView(el, state, {});
		expect(el.querySelector(".hashi-execution-modal-refusal-hint")?.textContent).toBe(
			"2 changes were refused: the notes changed since Tomo read them. Decide in the Instruction Fixer.",
		);
	});

	it("uses the singular for one refusal", () => {
		const el = host();
		renderSummaryView(el, summary([refusedTracker()], { failed: 1 }), {});
		expect(el.querySelector(".hashi-execution-modal-refusal-hint")?.textContent).toBe(
			"1 change was refused: the note changed since Tomo read it. Decide in the Instruction Fixer.",
		);
	});

	it("says what it found for one text_at_top refusal, not a change (#257)", () => {
		const el = host();
		const topText = refusedTracker({
			id: "I08",
			kind: "delete_source",
			outcome: {
				kind: "failed",
				reason: refusalReason("delete_source", "text_at_top", "inbox/Top.md"),
				refusal: { field: "text_at_top", path: "inbox/Top.md" },
			},
		});
		renderSummaryView(el, summary([topText], { failed: 1 }), {});
		expect(el.querySelector(".hashi-execution-modal-refusal-hint")?.textContent).toBe(
			"1 change was refused: the note has text between its first two --- lines. Decide in the Instruction Fixer.",
		);

		const mixed = host();
		renderSummaryView(mixed, summary([refusedTracker(), topText], { failed: 2 }), {});
		expect(mixed.querySelector(".hashi-execution-modal-refusal-hint")?.textContent).toBe(
			"2 changes were refused to protect your text. Decide in the Instruction Fixer.",
		);
	});

	it("names id, kind, note and field of every refusal", () => {
		const el = host();
		renderSummaryView(el, state, {});
		const items = Array.from(el.querySelectorAll(".hashi-execution-modal-refusal-list li")).map(
			(li) => li.textContent,
		);
		expect(items).toEqual([
			`I07 update_tracker — ${DAILY} · expected_value`,
			"I08 update_tracker — Daily/2026-03-01.md · expected_value",
		]);
	});

	it("labels the Fixer button with the refusal count of its source", () => {
		const el = host();
		const onOpenInstructionFixer = vi.fn();
		renderSummaryView(el, state, { onOpenInstructionFixer });
		const button = Array.from(el.querySelectorAll("button")).find((b) =>
			(b.textContent ?? "").startsWith("Open instruction fixer"),
		);
		expect(button?.textContent).toBe("Open instruction fixer (2 refused)");
		button?.click();
		expect(onOpenInstructionFixer).toHaveBeenCalledWith(SET_A);
	});

	it("offers the Fixer for a source whose only problem is a refusal, each source with its own count", () => {
		const el = host();
		renderSummaryView(
			el,
			summary(
				[refusedTracker(), failed({ fileId: SET_B }), record({ fileId: "inbox/c.json", outcome: { kind: "applied" } })],
				{ applied: 1, failed: 2 },
			),
			{},
		);
		expect(buttonLabels(el).filter((l) => l.startsWith("Open instruction fixer"))).toEqual([
			"Open instruction fixer: 2026-03-01_a_instructions.json (1 refused)",
			"Open instruction fixer: 2026-03-01_b_instructions.json",
		]);
	});

	it("keeps View errors for failures that are not refusals", () => {
		const el = host();
		renderSummaryView(el, state, {});
		expect(buttonLabels(el)).toContain("View errors");
	});

	it("offers no View errors when every failure is a refusal", () => {
		const el = host();
		renderSummaryView(el, summary([refusedTracker()], { failed: 1 }), {});
		expect(buttonLabels(el)).toEqual(["Open instruction fixer (1 refused)", "Close"]);
	});
});

describe("progress — refusals", () => {
	it("shows a refused row with its own glyph, class and accessible state", () => {
		const el = host();
		const refused = refusedTracker();
		renderProgressView(el, running([refused, record()], 1), {});
		const row = el.querySelector(".hashi-execution-modal-row");
		expect(row?.classList.contains("is-refused")).toBe(true);
		expect(row?.classList.contains("is-failed")).toBe(false);
		expect(row?.querySelector(".hashi-execution-modal-row-glyph")?.textContent).toBe("⚠");
		expect(row?.getAttribute("aria-label")).toBe(`refused: I07 update_tracker — ${DAILY} :: mood`);
		expect(glyphForOutcome(refused, false)).toBe("⚠");
		expect(rowAriaLabel(failed())).toBe("failed: I09 create_moc — a → b");
	});

	it("announces refusals in a polite banner and leaves the assertive one to failures", () => {
		const el = host();
		renderProgressView(el, running([refusedTracker(), refusedTracker({ id: "I08" }), failed(), record()], 3), {});
		const polite = el.querySelector(".hashi-execution-modal-refusal-banner");
		expect(polite?.getAttribute("aria-live")).toBe("polite");
		expect(polite?.textContent).toBe("2 refused — changed since Tomo read them");
		const assertive = el.querySelector(".hashi-execution-modal-error-banner");
		expect(assertive?.getAttribute("aria-live")).toBe("assertive");
		expect(assertive?.textContent).toBe("1 failed: heading not found");
	});

	it("shows no assertive banner for a run whose only failures are refusals", () => {
		const el = host();
		renderProgressView(el, running([refusedTracker(), record()], 1), {});
		expect(el.querySelector(".hashi-execution-modal-error-banner")).toBeNull();
		expect(el.querySelector(".hashi-execution-modal-refusal-banner")?.textContent).toBe(
			"1 refused — changed since Tomo read it",
		);
	});

	it("names text at the top for text_at_top refusals, not a change (#257)", () => {
		const topText = (id: string) =>
			refusedTracker({
				id,
				kind: "delete_source",
				outcome: {
					kind: "failed",
					reason: refusalReason("delete_source", "text_at_top", "inbox/Top.md"),
					refusal: { field: "text_at_top", path: "inbox/Top.md" },
				},
			});
		const banner = (records: ActionRecord[]) => {
			const el = host();
			renderProgressView(el, running(records, records.length), {});
			return el.querySelector(".hashi-execution-modal-refusal-banner")?.textContent;
		};
		expect(banner([topText("I08")])).toBe("1 refused — text between the first two --- lines of the note");
		expect(banner([topText("I08"), topText("I09")])).toBe(
			"2 refused — text between the first two --- lines of the notes",
		);
		expect(banner([refusedTracker(), topText("I08")])).toBe("2 refused — to protect your text");
	});

	it("adds banner and row state on an in-place tick, the failure banner first", () => {
		const el = host();
		const records = [record({ id: "I07", kind: "update_tracker" }), record({ id: "I09" }), record({ id: "I10" })];
		renderProgressView(el, running(records, 0), {});
		expect(el.querySelector(".hashi-execution-modal-refusal-banner")).toBeNull();

		(records[0] as ActionRecord).outcome = refusedTracker().outcome;
		updateProgressView(el, running(records, 1));
		const row = el.querySelectorAll(".hashi-execution-modal-row")[0];
		expect(row?.classList.contains("is-refused")).toBe(true);
		expect(row?.classList.contains("is-failed")).toBe(false);
		expect(row?.querySelector(".hashi-execution-modal-row-glyph")?.textContent).toBe("⚠");
		expect(row?.getAttribute("aria-label")).toContain("refused: I07");
		expect(el.querySelector(".hashi-execution-modal-refusal-banner")?.getAttribute("aria-live")).toBe("polite");
		expect(el.querySelector(".hashi-execution-modal-error-banner")).toBeNull();

		(records[1] as ActionRecord).outcome = { kind: "failed", reason: "heading not found" };
		updateProgressView(el, running(records, 2));
		const order = Array.from(el.children).map((c) => c.className);
		expect(order.slice(0, 3)).toEqual([
			"hashi-execution-modal-header",
			"hashi-execution-modal-error-banner",
			"hashi-execution-modal-refusal-banner",
		]);
	});
});

describe("preview — dropped actions", () => {
	const pending = [record({ id: "I01" }), record({ id: "I02" })];
	const dropped = [record({ id: "I04", kind: "move_note", summary: "inbox/skip.md → notes/skip.md" })];
	const state: RunState = {
		kind: "previewing",
		mode: "confirm",
		records: pending,
		remaining: 2,
		total: 2,
		dropped,
	};

	it("shows a dropped action as ⊘ dropped, in its set", () => {
		const el = host();
		renderPreviewView(el, state, {});
		const rows = Array.from(el.querySelectorAll(".hashi-execution-modal-row"));
		expect(rows).toHaveLength(3);
		const row = rows[2];
		expect(row?.classList.contains("is-dropped")).toBe(true);
		expect(row?.querySelector(".hashi-execution-modal-row-glyph")?.textContent).toBe("⊘");
		expect(row?.querySelector(".hashi-execution-modal-row-tag")?.textContent).toBe("dropped");
		expect(row?.getAttribute("aria-label")).toBe("dropped: I04 move_note — inbox/skip.md → notes/skip.md");
		expect(el.querySelectorAll(".hashi-execution-modal-file-heading")).toHaveLength(1);
	});

	it("does not count it as an action that remains", () => {
		const el = host();
		renderPreviewView(el, state, {});
		expect(el.querySelector(".hashi-execution-modal-header")?.textContent).toBe("1 file · 2 actions");
		expect(el.querySelector(".hashi-execution-modal-banner")?.textContent).toBe(
			"2 remaining · 1 dropped, not attempted",
		);
	});

	it("keeps the remaining count in the partial-resume banner", () => {
		const el = host();
		renderPreviewView(el, { ...state, remaining: 1, total: 2 }, {});
		expect(el.querySelector(".hashi-execution-modal-banner")?.textContent).toBe(
			"1 of 2 remaining (1 already applied — re-run safe) · 1 dropped, not attempted",
		);
	});

	it("shows no banner and no dropped row for a set without drops", () => {
		const el = host();
		renderPreviewView(el, { kind: "previewing", mode: "confirm", records: pending, remaining: 2, total: 2 }, {});
		expect(el.querySelector(".hashi-execution-modal-banner")).toBeNull();
		expect(el.querySelector(".is-dropped")).toBeNull();
	});
});
