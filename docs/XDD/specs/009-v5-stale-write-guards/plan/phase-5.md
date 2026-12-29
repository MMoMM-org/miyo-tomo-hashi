---
title: "Phase 5: Reporting, Fixer decisions and tracker display"
status: in_progress
version: "1.0"
phase: 5
---

# Phase 5: Reporting, Fixer decisions and tracker display

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/User Interface & UX]` - wireframe, per-kind current text, buttons, states
- `[ref: SDD/Error Handling]` - Apply anyway and Drop cases
- `[ref: SDD/Architecture Decisions; ADR-2, ADR-6, ADR-7]`

**Key Decisions**:
- Refusals counted separately (⚠) while staying `failed`; decisions only in the Instruction Fixer; Drop without confirmation and without undo.
- Fixer: capture the store before every await, compare by reference after (memory note on retargeted state).

**Dependencies**:
- Phase 4 complete.

---

## Tasks

Lets the user see every refusal and decide it in Hashi.

- [ ] **T5.1 Outcome reporting** `[activity: frontend-ui]` `[parallel: true]`

  1. Prime: `src/ui/modalContent/{summaryView,progressView,previewView,shared}.ts`, `src/ui/statusBar.ts`, `InstructionExecutor.ts` notice (:675)
  2. Test: stats line and aria with ⚠ count, omitted at 0; hint line; Fixer button for sources with refusals, labelled with the count; View errors only for non-refusal failures; polite progress banner; `is-refused` rows; dropped rows in preview not counted as remaining; notice text, one-refusal variant, sticky in silent mode; status bar `is-attention`; privacy: no value in any of these `[ref: PRD/F6-AC1, F6-AC7]`
  3. Implement: `isRefusal()`, `GLYPH_REFUSED`, the views, notice, status bar, `styles.css`
  4. Validate: UI unit tests, lint (stylelint)
  5. Success: F6-AC1

- [x] **T5.2 Fixer outcome source** `[activity: frontend-ui]` `[parallel: true]`

  1. Prime: `src/ui/instruction-fixer/{outcomeSource,sections,fixerContract}.ts`
  2. Test: run-log `failed` row with a refusal reason parses to a refusal; other failures do not; badges `refused` / `dropped`; edit gate unchanged for failed
  3. Implement: `parseRefusalReason` in `parseOutcome`; badge texts
  4. Validate: Fixer unit tests
  5. Success: refusals recognised after a reload `[ref: PRD/F6-AC8]`

- [ ] **T5.3 Refusal panel: Apply anyway and Drop** `[activity: frontend-ui]` `[model: frontier]`

  1. Prime: `renderFixerBody.ts`, `cards/renderActionCard.ts`, `InstructionFixerView.ts` (`handleRerun` :526), `src/ui/ConfirmModal.ts`, `src/main.ts` (:713-719); depends on T5.2
  2. Test: panel shows live current text and proposal for each guarded kind (source body for deletions) `[ref: PRD/F6-AC2]`; Apply anyway confirm → patch then `executeAction` → card applied `[ref: PRD/F6-AC3]`; note changed between show and confirm → nothing written, new text shown `[ref: PRD/F6-AC4]`; Drop → `dropped: true` saved, card muted, dependents shown skipped `[ref: PRD/F6-AC5]`; no buttons for a locate failure, Drop only for an `expected_absent_marker` refusal `[ref: PRD/F6-AC8]`; disabled while running, saving or dirty; reference-identity check after each await
  3. Implement: `src/ui/instruction-fixer/refusalPanel.ts`, view handlers, `main.ts` wiring, CSS
  4. Validate: Fixer tests; manual check in the QA vault
  5. Success: F6-AC2, F6-AC3, F6-AC4, F6-AC5 (UI), F6-AC8

- [ ] **T5.4 Tracker display** `[activity: frontend-ui]` `[parallel: true]`

  1. Prime: `src/ui/suggestions-view/tabs/DailyTab.ts` (:187-208)
  2. Test: `7 → 6` with aria label `[ref: PRD/F2-AC1]`; `current unknown → 6` `[ref: PRD/F2-AC2]`; `(empty) → 6`; absent → `6` as today `[ref: PRD/F2-AC3]`
  3. Implement: value span rendering
  4. Validate: Suggestions Editor tests
  5. Success: F2-AC1 to F2-AC3

- [ ] **T5.5 Phase Validation** `[activity: validate]`

  - Full suite, build, lint. Privacy test across summary, notice, status bar, console and run log for every guarded kind.
