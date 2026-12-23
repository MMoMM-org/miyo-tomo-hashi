/**
 * `renderCandidateChips` (spec-005 Phase 5, T5.3) — the scored candidate chip
 * rows beneath a fixable card's target field. Extracted as a sibling module
 * rather than inlined in `tabs/GardenAuditTab.ts` — mirrors
 * `TargetControl.ts`/`SuggestControl.ts`'s plain-function widget idiom (no
 * lifecycle of its own; rebuilt on every re-render) and keeps the tab file
 * inside the repo's ~300-500 LOC soft band (Constitution L2 — Code Quality).
 *
 * Chips are advisory input (SDD "User Interface & UX" / Handoff Q2): this
 * module only reports the picked stem through `onPick`. The caller writes it
 * into the SAME per-check target field the TargetControl uses and, as of
 * 2026-07-25, auto-selects Apply — see `commitTargetSelectingApply` in
 * `tabs/GardenAuditTab.ts`, the one definition of that rule.
 */

import type { FindingWire } from "../../types/garden-audit.js";
import type { ChipCandidate } from "./findingDetail.js";
import { readScanCandidates } from "./findingDetail.js";

/** Mockup format `⟨stem .60⟩` — a leading "0." on the score reads as noise at chip size. */
function formatScore(score: number): string {
	const fixed = score.toFixed(2);
	return fixed.startsWith("0.") ? fixed.slice(1) : fixed;
}

/**
 * Renders both candidate chip rows — `decision.candidates` (LLM, all checks)
 * and, when present, the scan row from `detail.candidate_mocs`
 * (unparented/orphan only in practice, but driven by whatever `detail`
 * actually carries rather than gated by `finding.check`). Absent/empty sources
 * render no row at all (T5.4 owns the pending/none hint states, not this
 * function).
 */
export function renderCandidateChips(
	card: HTMLElement,
	finding: FindingWire,
	committedValue: string | undefined,
	onPick: (stem: string) => void,
): void {
	const llmCandidates = finding.decision?.candidates ?? [];
	if (llmCandidates.length > 0) {
		renderChipRow(card, "hashi-ga-chip-row--llm", "Suggested", llmCandidates, committedValue, onPick);
	}

	const scanCandidates = readScanCandidates(finding.detail);
	if (scanCandidates.length > 0) {
		renderChipRow(card, "hashi-ga-chip-row--scan", "Scan candidates", scanCandidates, committedValue, onPick);
	}
}

/** One scored chip row — `<button>`s so chips are keyboard-activatable. */
function renderChipRow(
	card: HTMLElement,
	rowClass: string,
	label: string,
	candidates: readonly ChipCandidate[],
	committedValue: string | undefined,
	onPick: (stem: string) => void,
): void {
	const row = card.createDiv({ cls: ["hashi-ga-chip-row", rowClass] });
	row.createSpan({ cls: "hashi-ga-chip-row-label", text: label });

	for (const candidate of candidates) {
		const isActive = candidate.stem === committedValue;
		const chip = row.createEl("button", {
			cls: isActive ? ["hashi-ga-chip", "is-active"] : ["hashi-ga-chip"],
			text: `⟨${candidate.stem} ${formatScore(candidate.score)}⟩`,
			attr: { type: "button", "aria-pressed": String(isActive) },
		});
		chip.addEventListener("click", () => onPick(candidate.stem));
	}
}
