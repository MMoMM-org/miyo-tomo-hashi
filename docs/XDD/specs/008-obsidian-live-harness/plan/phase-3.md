---
title: "Phase 3: Spec 007 live suites"
status: completed
version: "1.0"
phase: 3
---

# Phase 3: Spec 007 live suites

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `docs/XDD/specs/007-declarative-settings/plan/manual-qa-checklist.md` — each row's expected result is the assertion
- `[ref: SDD/Directory Map]` — test file → rows mapping
- `[ref: SDD/Implementation Examples — launch with a seeded vault (traced)]`
- `[ref: SDD/Test Examples as Interface Documentation]` — row-coverage gate
- `[ref: PRD/Detailed Feature Specifications — Feature 3]` — business rules 1–5, edge cases

**Key Decisions**:
- ADR-6 every title starts `[007 x.y(, x.y)]`; a check never depends on another check's side effects (PRD Rule 2).
- ADR-8 default-port rows (7.1/7.2) skip when 23027 is busy; 6.2 only asserts the picker opens; stand-ins are started/stopped by the check.
- ADR-5 9.20 uses `test/fixtures/suggestions/1115.json` + an invented `.md`.
- Review shots (F5 AC1): brand header, sidebar icon light + dark, the four groups, IDE bridge status + token rows, tag-filter prompt — named after their rows.
- Drag checks assert `DragOutcome.ok` and log `via`/`tried` (the helper never throws). Search checks must not trust `driver.search`'s 150 ms two-equal-reads settle heuristic blindly — harden it in T3.5 (wait until the hits reflect the query).
- All files are host-only and skip in the container. Each task is verified in the container by `npm run build` (type-check) and by the row-coverage gate after T3.7; behaviour is proven in T5.2.

**Dependencies**:
- Phase 2 complete (launch, driver, page, capture, evidence).
- T3.1–T3.6 run sequentially: each may add helpers to the shared `driver.ts`/`page.ts`. T3.7 runs last.

---

## Tasks

Turns the 89 automatable rows of spec 007's checklist into live checks with a static coverage gate.

- [x] **T3.1 Layout, header, icon and manifest checks** `[activity: testing]`

  1. Prime: checklist rows 1.1–1.5, 2.1–2.3, 3.1–3.6, 10.1 `[ref: SDD/Directory Map — settings-layout.test.ts]`
  2. Test: `test/obsidian-live/settings-layout.test.ts` — one check per row (shared checks allowed when titles list all their rows); review shots for header, icon light/dark, the four groups
  3. Implement: the suite file; helpers it needs that do not exist yet go into `driver.ts`/`page.ts` (pure parts unit-tested in `test/unit/obsidian-live/page.test.ts`)
  4. Validate: build; lint; coverage gate (after T3.7) lists these rows as covered
  5. Success: rows covered and titled `[ref: PRD/F3 AC1]`; review shots `[ref: PRD/F5 AC1]`

- [x] **T3.2 Carry-over and fresh-install checks** `[activity: testing]`

  1. Prime: rows 4.1, 9.19 (upgrade seed) and 4.2, 4.3, 4.5, 7.1, 7.2 (fresh seed); 4.2 default Container component is "tomo" `[ref: SDD/Directory Map — settings-carryover.test.ts, settings-fresh.test.ts; SDD/Implementation Examples — fresh-seed relaunch trace]`
  2. Test: `settings-carryover.test.ts` and `settings-fresh.test.ts`; 4.5 uses `restart(mutate)`; carry-over checks assert the carried values, not `settings_version` on disk (Hashi migrates 2 → 3 on load); 7.1/7.2 probe 23027 first and `ctx.skip("port 23027 in use")` when busy
  3. Implement: the suite file; helpers it needs that do not exist yet go into `driver.ts`/`page.ts` (pure parts unit-tested in `test/unit/obsidian-live/page.test.ts`)
  4. Validate: build; lint
  5. Success: rows covered `[ref: PRD/F3 AC1]`; default-port check skips instead of failing `[ref: PRD/F7 AC2]`

- [x] **T3.3 Value validation and folder checks** `[activity: testing]`

  1. Prime: rows 4.4, 5.1–5.12 `[ref: SDD/Directory Map — settings-values.test.ts]`
  2. Test: `settings-values.test.ts` — type, commit, read back from `data.json` on disk and from the UI; invalid input shows the inline error (ADR-11 fallback element)
  3. Implement: the suite file; helpers it needs that do not exist yet go into `driver.ts`/`page.ts` (pure parts unit-tested in `test/unit/obsidian-live/page.test.ts`)
  4. Validate: build; lint
  5. Success: rows covered `[ref: PRD/F3 AC1]`

- [x] **T3.4 Connection and IDE bridge checks** `[activity: testing]`

  1. Prime: rows 6.1, 6.2 and 7.3–7.9 (stand-ins for 7.4, 7.5, 7.8, 7.9) `[ref: SDD/Directory Map — settings-connection.test.ts, settings-bridge.test.ts; SDD/Implementation Examples — settings-bridge shape]`
  2. Test: `settings-connection.test.ts` (6.2 asserts only that the instance picker opens; no Docker change), `settings-bridge.test.ts` (bridge on a `freePort`; `bridgeClient` / `holdPort` started inside the check, stopped via `onTestFinished`; Copy check 7.6 skips with reason when the clipboard is unavailable); review shots for status + token rows
  3. Implement: the suite file; helpers it needs that do not exist yet go into `driver.ts`/`page.ts` (pure parts unit-tested in `test/unit/obsidian-live/page.test.ts`)
  4. Validate: build; lint
  5. Success: rows covered `[ref: PRD/F3 AC1]`; stand-ins per check `[ref: PRD/F3 AC2]`; owner bridge undisturbed and picker read-only `[ref: PRD/F7 AC1, AC3]`; review shots `[ref: PRD/F5 AC1]`

- [x] **T3.5 Settings search checks** `[activity: testing]`

  1. Prime: rows 8.1–8.26 `[ref: SDD/Directory Map — settings-search.test.ts]`
  2. Test: `settings-search.test.ts` — search term → click the hit → verify the target row is shown (highlight class logged for discovery; ADR-11 search-class fallback)
  3. Implement: the suite file; helpers it needs that do not exist yet go into `driver.ts`/`page.ts` (pure parts unit-tested in `test/unit/obsidian-live/page.test.ts`)
  4. Validate: build; lint
  5. Success: rows covered `[ref: PRD/F3 AC1]`

- [x] **T3.6 List group checks** `[activity: testing]`

  1. Prime: rows 9.1–9.18, 9.20 `[ref: SDD/Directory Map — settings-lists.test.ts; SDD/ADR-5]`
  2. Test: `settings-lists.test.ts` — add via the text prompt (Add/Cancel), remove, drag reorder (bounded retries), persistence on disk; 9.20 seeds the pre-anonymised suggestions fixture + invented `.md`; review shot of the tag-filter prompt
  3. Implement: the suite file; helpers it needs that do not exist yet go into `driver.ts`/`page.ts` (pure parts unit-tested in `test/unit/obsidian-live/page.test.ts`)
  4. Validate: build; lint
  5. Success: rows covered `[ref: PRD/F3 AC1]`; review shot `[ref: PRD/F5 AC1]`

- [x] **T3.7 Row-coverage gate and "Automated by" column** `[activity: testing]`

  1. Prime: `[ref: SDD/Test Examples as Interface Documentation]`, `[ref: SDD/ADR-6]`
  2. Test: `test/unit/obsidian-live/row-coverage.test.ts` (in `npm test`) — no automatable row uncovered, no manual row claimed, no unknown row id; a test helper checks the checklist's "Automated by" column agrees with the titles
  3. Implement: the gate (static scan of `test/obsidian-live/*.test.ts` titles); add the "Automated by" column to the 007 checklist (test file + check for each automatable row, "manual" for 6.3, 6.4, 6.5, 10.2)
  4. Validate: `npm test` green with the gate; build; lint
  5. Success: 89/89 rows mapped and guarded in the container `[ref: PRD/F3 AC1]`; checklist marks every row `[ref: PRD/F8 AC2]`

- [x] **T3.8 Phase Validation** `[activity: validate]`

  - `npm run build`, `npm test` (incl. the coverage gate), `npm run lint` green; `npm run test:obsidian` skips with exit 0. Drift check: every SDD-mapped test file exists with the listed rows.
