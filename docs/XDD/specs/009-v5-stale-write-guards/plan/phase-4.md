---
title: "Phase 4: Executor, planner and schema gate"
status: completed
version: "1.0"
phase: 4
---

# Phase 4: Executor, planner and schema gate

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/Complex Logic; ExpectationLedger.reconcile]`
- `[ref: SDD/Implementation Examples; the set's own change (traced); who counts as handled (traced)]`
- `[ref: SDD/Internal API Changes]` - single-action invocation, writer patches, markActionDropped
- `[ref: SDD/Architecture Decisions; ADR-1, ADR-4, ADR-5, ADR-6]`
- `[ref: SDD/Error Handling]`

**Key Decisions**:
- Ledger reads after the before-hook and before the after-hook; rename rule only after `move_note` / `move_asset` / `create_moc` (Tomo, 2026-12-28).
- Dropped ids are seeded as permanently unsatisfied; handled = applied, already done, dropped, or withheld by a dropped dependency.

**Dependencies**:
- Phase 3 complete. Tomo's answer to T1.2 read (interpretation points).

---

## Tasks

Makes the run respect refusals, the set's own changes, drops, and a single-action run.

- [x] **T4.1 Schema gate: rebuild message and semantic checks** `[activity: backend-api]` `[parallel: true]`

  1. Prime: `src/schema/validator.ts` (`findUnknownActionKind` :57-72, `formatErrors`), `src/executor/planner.ts` `KIND_ORDER` (:39-57)
  2. Test: pre-update v5 set → whole set refused with `/actions/N: <kind> lacks <field>. This set predates the guard update — have Tomo rebuild it` `[ref: PRD/F7-AC1]`; the same check after Ajv passes; table of required fields diffed against the schema's `if/then`; `dropped` + `applied` refused; forward `depends_on` (later kind, same kind with larger id) refused, backward accepted, dangling unchanged
  3. Implement: `src/schema/kindOrder.ts` (moved, same order; planner imports it), `src/schema/semanticChecks.ts`, validator wiring
  4. Validate: validator and planner tests, KIND_ORDER regression guards
  5. Success: F7-AC1; forward dependencies cannot pass silently `[ref: SDD/ADR-1]`

- [x] **T4.2 Dropped actions and the handled definition** `[activity: backend-api]`

  1. Prime: `planner.ts` (`buildFileRecords` :~165, `computeRemaining`), `InstructionExecutor.ts` (:353-438, `isFullyApplied` :799-805)
  2. Test: dropped action not planned, not run on a re-run `[ref: PRD/F6-AC5]`; its dependents `skipped-dependency`; applied and dropped skipped, undecided refusals planned again `[ref: PRD/F6-AC6]`; refused or failed dependency of a deletion → deletion skipped `[ref: PRD/F5-AC2]`; failed `move_note` / `create_moc` → all dependents skipped, derived and declared `[ref: PRD/F5-AC3]`; one refusal leaves the rest applied `[ref: PRD/F5-AC1]`; handled per the traced table `[ref: PRD/F6-AC9]`
  3. Implement: `dropped` filter, `droppedKeys`, seeding, `droppedRooted` cascade, `isHandled`
  4. Validate: executor and planner tests
  5. Success: F5-AC1, F5-AC2, F5-AC3, F6-AC5, F6-AC6, F6-AC9

- [x] **T4.3 Set writer: patches and drop** `[activity: backend-api]` `[parallel: true]`

  1. Prime: `src/executor/jsonAppliedWriter.ts`
  2. Test: `markActionsApplied` with patches writes flags and expectations in one `processJSON`; patches skip already-applied actions; a file with patches but no new ids is written; `markActionDropped` sets the flag, refuses an applied action, keeps the JSON otherwise byte-stable
  3. Implement: optional `patches` parameter; `markActionDropped`
  4. Validate: writer tests
  5. Success: replaced expectations and drops persist `[ref: SDD/Internal API Changes]`

- [x] **T4.4 Expectation ledger** `[activity: backend-api]` `[model: frontier]`

  1. Prime: `[ref: SDD/Complex Logic]`, `[ref: SDD/Implementation Examples; the set's own change]`, `InstructionExecutor.ts` (:452-549, flush :583-596); depends on T4.2, T4.3
  2. Test: `expectationLedger.test.ts` with `FakeVaultFS` - earlier non-rename change re-expected and persisted, second run uses it `[ref: PRD/F5-AC7]`; rename with link-only difference absorbed, `[[Old]]` → `[[folder/New|Old]]` `[ref: PRD/F5-AC8]`; user edit before the run stays a conflict, text change across a rename stays a conflict, hook edit stays a conflict `[ref: PRD/F5-AC9]`; `expected_absent_marker` never registered; note missing at snapshot never replaced; zero reads for a set without guarded actions
  3. Implement: `src/executor/expectationLedger.ts`; executor calls snapshot / reconcile and passes patches to the flush
  4. Validate: ledger and executor tests; read counts asserted
  5. Success: F5-AC7, F5-AC8, F5-AC9

- [x] **T4.5 Clean-up keeps withheld deletions' sources** `[activity: backend-api]` `[parallel: true]`

  1. Prime: `src/executor/fullApplyCleanup.ts` (:47-116), `InstructionExecutor.ts` (:599-624)
  2. Test: fully handled set with one dropped deletion → that source kept, the others trashed, warning names the path only `[ref: PRD/F4-AC6]`; a refusal blocks clean-up; md-then-json order and the inbox / deny-list checks unchanged
  3. Implement: `withheldSources` built from `delete_source` paths that are not applied (`normalizeAndContain` on both sides); sources no deletion names are trashed as before (owner, 2026-12-29)
  4. Validate: clean-up tests
  5. Success: F4-AC6

- [x] **T4.6 Single-action invocation** `[activity: backend-api]`

  1. Prime: `InstructionExecutor.ts` (`Invocation` :65-67, `execute`), `planner.ts`; depends on T4.2, T4.4
  2. Test: `executeAction` runs only the target; dependents not run `[ref: PRD/F6-AC3]`; own pending dependency → `skipped-dependency`; mode forced silent; returns the outcome; refused when a run is active; the ledger runs around the one action
  3. Implement: `{kind:"single-action"}`, `computeRemaining(..., {only})` with `deferredKeys`, `executeAction`
  4. Validate: executor tests
  5. Success: F6-AC3 (executor side)

- [x] **T4.7 Run log: refusal total and retention** `[activity: backend-api]` `[parallel: true]`

  1. Prime: `src/executor/runLog.ts` (:147-148, :198-206, :344-375)
  2. Test: top-level frontmatter field `refused` (not under `totals`, Kokoro ADR-014; changed 2026-12-29); table rows stay `failed` with the refusal reason; retention `only-after-failed` keeps a refusal-only log; `LOG_FORMAT_VERSION` unchanged
  3. Implement: count refusals from the marker; retention predicate
  4. Validate: run-log tests
  5. Success: F6-AC1 (log side)

- [x] **T4.8 Phase Validation** `[activity: validate]`

  - Full suite, build, lint. Executor integration test: a set with a rename, a guarded line on the renamed note's referrer, one user edit, one drop and two deletions ends with exactly the traced outcomes of the SDD.
