---
title: "Phase 6: Integration, docs and release"
status: in_progress
version: "1.0"
phase: 6
---

# Phase 6: Integration, docs and release

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/Deployment View; Multi-Component Coordination]`
- `[ref: SDD/Quality Requirements]`
- `[ref: PRD/Feature 7, Feature 8]`

**Key Decisions**:
- The final PR to `main` is the release; Tomo vendors the released schema.

**Dependencies**:
- Phase 5 complete.

---

## Tasks

Proves the whole flow, documents it and ships it in the agreed order.

- [x] **T6.1 End-to-end tests** `[activity: test-strategy]`

  1. Prime: `[ref: PRD/User Journey Maps]`
  2. Test: one integration test per PRD journey on `FakeVaultFS`: edited `up::` refused and applied anyway; tracker 7 stays; extended inbox note kept; taken destination → no MOC entry, source kept; re-run after Drop; pre-update v5 set refused whole; silent mode notice. Two-run test: replaced expectation survives the flush. v3 and v4 fixtures run unchanged `[ref: PRD/F7-AC3]`
  3. Implement: cases under `test/integration/`
  4. Validate: full suite, build, lint
  5. Success: every PRD journey passes end to end

- [ ] **T6.2 Live walk in the QA vault** `[activity: validate]`

  1. Prime: `test/Hashi/SETUP.md`; a real Tomo set built on Tomo's feature branch
  2. Test: owner runs the walk on the host: one edit per guarded kind, one rename, no-edit run (0 needless refusals), Apply anyway, Drop
  3. Implement: record results in this file; honest accepted-gap notes where the walk cannot be done
  4. Validate: run log reviewed for values (none)
  5. Success: KPIs "0 user edits overwritten" and "0 needless refusals" `[ref: PRD/Success Metrics]`

- [x] **T6.3 Documentation and release notes** `[activity: documentation]` `[parallel: true]`

  1. Prime: `docs/instruction-executor.md`, `run-log.md`, `instruction-fixer.md`, `hooks.md`, `action-reference.md`, `troubleshooting.md`, `configuration.md`, `suggestions-editor.md`, `README.md`
  2. Test: every page names what is protected, what a refusal looks like, how to decide it `[ref: PRD/F8-AC1]`; deletions page says audio and attachments are not checked `[ref: PRD/F8-AC2]`; grep for stale outcome counts and kind counts
  3. Implement: page updates — `action-reference.md` documents every v5 field (`expected_line`, `expected_value`, `expected_block_sha256`, `expected_body_sha256`, `expected_absent_marker`, `new_section`, `depends_on`, `dropped`), each kind's refusal, `minLength: 1` on `marker` / `expected_absent_marker`, the `link_to_moc` failure `new_section: heading not found and placement: inside cannot hold a new heading`, and the `delete_source` failures (refusal, `Could not read source: <path>`) (Phase 3 drift 18, 19); `troubleshooting.md` "Fix" paragraph for edit_frontmatter refusals points to the Fixer's Apply anyway / Drop; Phase 4 drift: clean-up runs when every action is handled, not on "100% success" (`instruction-executor.md:134`, `configuration.md:84`, `README.md:81`), and keeps a source whose deletion was not applied while trashing the others (`instruction-executor.md:137`, `configuration.md:84`); `skipped-dependency` also comes from refused and dropped dependencies, and a forward `depends_on` is refused by the schema check (`instruction-executor.md:104,148-155`, `troubleshooting.md:78` incl. the advice for a dropped dependency, `action-reference.md:7,106`); the run log's top-level `refused` field (subset of `totals.failed`, always written) and `single_action: <id>` on Apply anyway logs (the Fixer overlays them on the newest full run) and the `source kept: deletion not applied` line (`run-log.md:117-130`); the new validation refusals — rebuild message, forward dependency, dropped with applied (`instruction-executor.md:83`); Phase 5: every run now ends with a run-end notice (the executor's notice was never wired before T5.1), sticky for a silent run with refusals; summary ⚠ count, refusal list and Fixer button; status bar `is-attention`; preview `⊘ dropped` (`instruction-executor.md:30-40`); Phase 5 drift: glyph legend gains ⚠ and ⊘ dropped (`instruction-executor.md:87-93`), status bar table and image alt gain the attention state (`instruction-executor.md:160,165-171`, `README.md:82`), View errors only for failures that are not refusals and the "(N refused)" Fixer label (`instruction-executor.md:70-78`, `run-log.md:148`, `troubleshooting.md:191`), the Fixer page gets the refused/dropped badges, the "Dropped" group, the Apply anyway / Drop panel, the Drop-only panel and the button label (`instruction-fixer.md:22,57-61,83`), the Suggestions Editor's tracker row `current → new` / `current unknown → 6` / `(empty) → 6` (`suggestions-editor.md:113-120`); release-note text (apply waiting sets, update Hashi, then Tomo; how to have a refused set rebuilt) in the PR body and commit for semantic-release `[ref: PRD/F7-AC4]`
  4. Validate: doc review; `/validate` drift check across PRD, SDD, plan
  5. Success: F7-AC4, F8-AC1, F8-AC2

- [ ] **T6.4 Release and reply to Tomo** `[activity: integration]`

  1. Prime: T1.2 handoff and Tomo's answer
  2. Test: `src/schema/*.json` byte-identical to the text sent to Tomo, or the deviation sent first `[ref: PRD/F7-AC5]`
  3. Implement: PR `feat/052-v5-stale-write-guards` → `main` (auto-merge per the repo rules); after the release, a reply handoff with the version; mark the Tomo inbox item done; also send Kokoro the released version and the final schema commit, and name the second optional run-log field `single_action: <id>` (T5.3, 3bfc0bb) for ADR-014 (Kokoro then amends ADR-038, ADR-029, ADR-014 and ADR-018 §4; Tomo merges after that record)
  4. Validate: release exists; Tomo handoff `pending`
  5. Success: F7-AC5; Tomo can vendor and merge

- [ ] **T6.5 Phase Validation** `[activity: validate]`

  - Full suite, build, lint on the release commit. Spec README finalized via xdd-meta.

---

## PRD trace

| PRD criteria | Task |
|---|---|
| F1-AC1, F1-AC2, F1-AC4, F1-AC5 | T3.1 (T2.4 for AC5) |
| F1-AC3 | T3.5 |
| F2-AC1, F2-AC2, F2-AC3 | T5.4 |
| F2-AC4 to F2-AC7 | T3.2 |
| F3-AC1 to F3-AC3 | T3.3 (T2.1 for AC3) |
| F4-AC1 to F4-AC5 | T3.4 (T2.1 for AC3, AC4) |
| F4-AC6 | T4.5 |
| F5-AC1, F5-AC2, F5-AC3 | T4.2 |
| F5-AC4, F5-AC5, F5-AC6 | T3.7 |
| F5-AC7, F5-AC8, F5-AC9 | T4.4 |
| F6-AC1 | T5.1, T4.7 |
| F6-AC2, F6-AC4 | T5.3 |
| F6-AC3 | T4.6, T5.3 |
| F6-AC5, F6-AC6 | T4.2, T5.3 (Drop) |
| F6-AC7 | T2.3, T3.6, T5.1 |
| F6-AC8 | T2.3, T5.2, T5.3 |
| F6-AC9 | T4.2 |
| F7-AC1 | T4.1 |
| F7-AC2, F7-AC3 | T1.1, T6.1 |
| F7-AC4 | T6.3 |
| F7-AC5 | T1.2, T6.4 |
| F8-AC1, F8-AC2 | T6.3 |
