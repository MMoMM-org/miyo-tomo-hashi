/**
 * summaryView — pure DOM render for summary and validation-failed states.
 *
 * Summary: stats line "✓ A · ⊘ S · ✗ F · ⚠ R (Xs)" + View errors (when a
 * failure is not a refusal) + Open instruction fixer (one per failing source,
 * when ≥1 failed/skipped action) + Close. Validation-failed: tabular per-file
 * errors + Close.
 *
 * Refusals (spec 009 ADR-2) are `failed` outcomes with a marker. They are
 * counted apart here: ✗ holds the other failures and ⚠ the refusals, so the
 * four numbers add up to the action count. A hint and a list name each
 * refused change by id, kind, note and field — never by a value (F6-AC7) —
 * and point to the Instruction Fixer, where the decision is made (ADR-7).
 *
 * [ref: PRD/F1-AC2, F3, F7; SDD/ADR-3, ADR-5; spec 009 PRD/F6-AC1, F6-AC7]
 */

import { countRefusals, isRefusal, refusalCause, splitFailures } from "../../executor/state";
import type { ActionOutcome, ActionRecord, RunState } from "../../executor/state";

import type { ModalCallbacks } from "./types";
import {
	createButtonRow,
	createHeader,
	GLYPH_APPLIED,
	GLYPH_FAILED,
	GLYPH_REFUSED,
	GLYPH_SKIPPED,
	groupByFile,
} from "./shared";

export function renderSummaryView(
	contentEl: HTMLElement,
	state: RunState,
	callbacks: ModalCallbacks,
): void {
	contentEl.empty();
	contentEl.addClass("hashi-execution-modal");

	if (state.kind === "summary") {
		renderSummary(contentEl, state, callbacks);
		return;
	}
	if (state.kind === "validation-failed") {
		renderValidationFailed(contentEl, state, callbacks);
	}
}

function renderSummary(
	contentEl: HTMLElement,
	state: Extract<RunState, { kind: "summary" }>,
	callbacks: ModalCallbacks,
): void {
	createHeader(contentEl, "Run complete");

	const skipped =
		state.counts["skipped-already"] +
		state.counts["skipped-dependency"] +
		state.counts["skipped-cancelled"];

	const seconds = (state.counts.durationMs / 1000).toFixed(1);

	// Refusals are shown apart from the other failures.
	const { failed, refused } = splitFailures(state.counts, state.records);
	const refusedLabel = refused > 0 ? `, ${refused} refused` : "";
	const refusedStat = refused > 0 ? ` · ${GLYPH_REFUSED} ${refused}` : "";

	// M12: the visible glyph text reads as "check mark five middle dot
	// prohibition sign two ..." in a screen reader. Wrap the visible
	// version aria-hidden and provide a human aria-label on a role="img"
	// container so AT announces "5 applied, 2 skipped, 0 failed,
	// 1.2 seconds" instead.
	const stats = contentEl.createDiv({
		cls: "hashi-execution-modal-stats",
		attr: {
			role: "img",
			"aria-label": `${state.counts.applied} applied, ${skipped} skipped, ${failed} failed${refusedLabel}, ${seconds} seconds`,
		},
	});
	stats.createSpan({
		text: `${GLYPH_APPLIED} ${state.counts.applied} · ${GLYPH_SKIPPED} ${skipped} · ${GLYPH_FAILED} ${failed}${refusedStat} (${seconds}s)`,
		attr: { "aria-hidden": "true" },
	});

	if (refused > 0) renderRefusals(contentEl, state.records, refused);

	if (state.logFilePath !== null) {
		contentEl.createDiv({
			cls: "hashi-execution-modal-log-link",
			text: `Run log: ${state.logFilePath}`,
		});
	}

	const btnRow = createButtonRow(contentEl);

	// The run log explains a failure; a refusal is decided in the Fixer.
	if (failed > 0) {
		const viewErrorsBtn = btnRow.createEl("button", { text: "View errors" });
		viewErrorsBtn.addEventListener("click", () => {
			callbacks.onViewErrors?.(state.logFilePath);
		});
	}

	// [ref: SDD/ADR-3a, PRD/F1-AC2] one option per source that has ≥1
	// failed/skipped-* action — derived straight from the records, so a
	// zero-failure run naturally offers nothing (no separate flag to drift
	// out of sync with the data).
	//
	// code-quality review W2: a multi-source run can have an unbounded number
	// of these buttons, each keyed to a full vault path. `.hashi-execution-
	// modal-buttons` wraps (styles.css) so a long row can never push Close out
	// of reach, and the label itself uses the basename (full path on `title`,
	// same disclosure pattern as a filesystem breadcrumb) so the common case
	// doesn't need to wrap at all.
	//
	// review follow-up: a basename is only unique-enough to READ by if it's
	// actually unique among this run's failing sources — vaults repeat
	// filenames across folders (`100 Inbox/x.json` vs. `200 Archive/x.json`).
	// Disambiguate ONLY the sources whose basename collides, falling back to
	// the full path for those; a source with a one-of-a-kind basename keeps
	// the short label. `title` always carries the full path regardless.
	const fixerSources = failingSourcePaths(state.records);
	const basenameCounts = countBasenames(fixerSources);
	for (const sourcePath of fixerSources) {
		const label =
			fixerButtonLabel(sourcePath, fixerSources.length, basenameCounts) +
			refusedSuffix(state.records, sourcePath);
		const fixerBtn = btnRow.createEl("button", { text: label });
		if (fixerSources.length > 1) {
			fixerBtn.setAttribute("title", sourcePath);
		}
		fixerBtn.addEventListener("click", () => {
			callbacks.onOpenInstructionFixer?.(sourcePath);
		});
	}

	const closeBtn = btnRow.createEl("button", { text: "Close" });
	closeBtn.addClass("mod-cta");
	closeBtn.addEventListener("click", () => {
		callbacks.onClose?.();
	});
}

function renderValidationFailed(
	contentEl: HTMLElement,
	state: Extract<RunState, { kind: "validation-failed" }>,
	callbacks: ModalCallbacks,
): void {
	createHeader(contentEl, "Validation failed");

	const table = contentEl.createEl("table", {
		cls: "hashi-execution-modal-validation-table",
	});
	const thead = table.createEl("thead");
	const headerRow = thead.createEl("tr");
	headerRow.createEl("th", { text: "File" });
	headerRow.createEl("th", { text: "Error" });

	const tbody = table.createEl("tbody");
	for (const [fileId, message] of state.perFileFailures) {
		const tr = tbody.createEl("tr");
		tr.createEl("td", { text: fileId });
		tr.createEl("td", { text: message });
	}

	const btnRow = createButtonRow(contentEl);
	const closeBtn = btnRow.createEl("button", { text: "Close" });
	closeBtn.addClass("mod-cta");
	closeBtn.addEventListener("click", () => {
		callbacks.onClose?.();
	});
}

/**
 * The hint above the list. A `text_at_top` refusal is not a change since Tomo
 * read the note (#257), so the hint says "changed" only when every refusal is
 * one.
 */
function refusalHint(records: readonly ActionRecord[], refused: number): string {
	const cause = refusalCause(records);
	const decide = " Decide in the Instruction Fixer.";
	if (cause === "text-at-top") {
		return refused === 1
			? `1 change was refused: the note has text between its first two --- lines.${decide}`
			: `${refused} changes were refused: the notes have text between their first two --- lines.${decide}`;
	}
	if (cause === "changed") {
		return refused === 1
			? `1 change was refused: the note changed since Tomo read it.${decide}`
			: `${refused} changes were refused: the notes changed since Tomo read them.${decide}`;
	}
	return `${refused} changes were refused to protect your text.${decide}`;
}

/**
 * The hint line and the list of refused changes. Each entry is built from the
 * record and its refusal marker: id, kind, note path and guard field.
 */
function renderRefusals(
	contentEl: HTMLElement,
	records: readonly ActionRecord[],
	refused: number,
): void {
	contentEl.createDiv({ cls: "hashi-execution-modal-refusal-hint", text: refusalHint(records, refused) });
	const list = contentEl.createEl("ul", {
		cls: "hashi-execution-modal-refusal-list",
		attr: { role: "list" },
	});
	for (const record of records) {
		if (!isRefusal(record.outcome)) continue;
		const { path, field } = record.outcome.refusal;
		list.createEl("li", { text: `${record.id} ${record.kind} — ${path} · ${field}` });
	}
}

/** ` (N refused)` for a source with refusals, so the button says what waits there. */
function refusedSuffix(records: readonly ActionRecord[], sourcePath: string): string {
	const refused = countRefusals(records.filter((r) => r.fileId === sourcePath));
	return refused > 0 ? ` (${refused} refused)` : "";
}

/** Last path segment, for the multi-source button label (full path on `title`). */
function basename(path: string): string {
	const slash = path.lastIndexOf("/");
	return slash === -1 ? path : path.slice(slash + 1);
}

/** How many of `paths` share each basename — collisions need a longer label. */
function countBasenames(paths: readonly string[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const path of paths) {
		const name = basename(path);
		counts.set(name, (counts.get(name) ?? 0) + 1);
	}
	return counts;
}

/**
 * `"Open instruction fixer"` when it's the only failing source; otherwise
 * `"Open instruction fixer: <name>"`, where `<name>` is the basename UNLESS
 * it collides with another failing source's basename, in which case the full
 * path is used instead — two buttons must never read identically on the
 * screen whose job is "pick the set you want to repair". Sentence case to
 * match every other button on this surface ("View errors", "Cancel",
 * "Execute", "Close") and the command-palette entry point of the same
 * action (`registerCommands.ts`'s `OPEN_INSTRUCTION_FIXER_LABEL`).
 */
function fixerButtonLabel(
	sourcePath: string,
	sourceCount: number,
	basenameCounts: ReadonlyMap<string, number>,
): string {
	if (sourceCount === 1) return "Open instruction fixer";
	const name = basename(sourcePath);
	const disambiguated = (basenameCounts.get(name) ?? 0) > 1 ? sourcePath : name;
	return `Open instruction fixer: ${disambiguated}`;
}

/**
 * Distinct `fileId`s (source paths) that carry at least one failed/skipped-*
 * outcome, in first-seen order. Reuses `groupByFile` rather than a bespoke
 * Set scan so this stays consistent with how previewView/progressView already
 * group records by source.
 */
function failingSourcePaths(records: readonly ActionRecord[]): string[] {
	const result: string[] = [];
	for (const [fileId, fileRecords] of groupByFile(records)) {
		if (fileRecords.some((r) => r.outcome !== null && isFailedOrSkipped(r.outcome))) {
			result.push(fileId);
		}
	}
	return result;
}

/**
 * Exhaustive switch (not a string-prefix test) so a future 6th
 * `ActionOutcome` variant is a compile error here, not a silent
 * fall-through — same discipline as `editGate` (outcomeSource.ts).
 */
function isFailedOrSkipped(outcome: ActionOutcome): boolean {
	switch (outcome.kind) {
		case "failed":
		case "skipped-already":
		case "skipped-dependency":
		case "skipped-cancelled":
			return true;
		case "applied":
			return false;
	}
}
