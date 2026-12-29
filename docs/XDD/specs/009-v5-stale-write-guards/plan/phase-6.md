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

- [x] **T6.2 Live walk in the QA vault** `[activity: validate]`

  1. Prime: `test/Hashi/SETUP.md`; a real Tomo set built on Tomo's feature branch
  2. Test: owner runs the walk on the host: one edit per guarded kind, one rename, no-edit run (0 needless refusals), Apply anyway, Drop
  3. Implement: record results in this file; honest accepted-gap notes where the walk cannot be done
  4. Validate: run log reviewed for values (none)
  5. Success: KPIs "0 user edits overwritten" and "0 needless refusals" `[ref: PRD/Success Metrics]`

  <details><summary>Walk checklist (owner)</summary>

  Goal: confirm the two KPIs on a real Tomo set: **0 user edits overwritten** and **0 needless refusals**.

  #### Prepare
  1. Build the set with Tomo **on Tomo's spec-052 feature branch**, so it carries the v5 guard fields
     (`expected_line`, `expected_value`, `expected_block_sha256`, `expected_body_sha256`, …).
     If that branch can't build one yet, note it and skip to "If no v5 set".
  2. `bash test/Hashi/reset-vault.sh`, then copy the new set and its notes into `100 Inbox/`.
  3. Build and deploy from `feat/052-v5-stale-write-guards`: `HASHI_DEPLOY_VAULT=1 npm run build`, then reload Obsidian.
  4. Settings: Execution mode `confirm`, Run log retention `always`, Hooks `disabled`.
  5. Snapshot the vault (copy the folder) so you can rerun each walk.

  #### Walk A: no edits (0 needless refusals)
  - Apply the set without touching any note.
  - Expect: every action applied, `⚠` absent, the run log frontmatter shows `refused: 0`.
  - **A single refusal here is a defect.** Note the action id, kind and field.

  #### Walk B: one edit per guarded kind (restore the snapshot first)
  Before applying, edit one guarded place per kind that the set contains:
  | Kind | Edit |
  |---|---|
  | add_relationship | change the `up::` (or other marker) line |
  | update_tracker | type a value into the tracker field |
  | replace_section | change one line in the section |
  | replace_between_markers | change one line between the markers |
  | delete_source | add a sentence to the inbox source note |
  | insert_under_marker (with expected_absent_marker) | add the marker line yourself |
  | edit_frontmatter | change the guarded property |
  - Apply. Expect: each edited action is ⚠ refused; your text is still there; the rest applied.
  - The summary, the run-end notice, and the run log each name the note and the kind, and contain **none of your text or values**.
  - The status bar 橋 shows the attention state (orange, dashed) for about 10 s.

  #### Walk C: one rename (restore the snapshot)
  - Rename one note that the set targets (a move_note destination, a MOC, or a note with a relationship).
  - Apply. Record what happens: the expected result is a plain failure (place not found), not an overwrite.

  #### Walk D: decide in the Instruction Fixer (continue from Walk B)
  - Open the set in the Instruction Fixer; the refused cards show **Current in note** beside **Tomo proposes**.
  - **Apply anyway** on one card → confirm → only that change is written; dependents wait.
  - On another card: edit the note again, then press Apply anyway → nothing written, "The note changed again — review the new text."
  - **Drop** on another card → it turns muted, "You dropped this change…".
  - edit_frontmatter and expected_absent_marker refusals: only Drop is offered.
  - Apply the set again → nothing is entered twice; the dropped change is not tried; its dependents are skipped.

  #### Record
  For each walk: pass/fail, the action ids involved, and a screenshot if something looks off.
  Read the run logs once for any note value or text (there must be none).
  Send me the results; I write them into plan/phase-6.md T6.2 and then open the release PR.

  #### If no v5 set can be built yet
  Say so. T6.2 then gets an accepted-gap note. The release waits, or proceeds on your call.

  **Results (2026-12-29, owner's macOS host, Obsidian 1.15.0, automated walk `npm run test:obsidian:guards`, suite d730db7/51c937c/97636bb):** 8 passed, 0 failed, 1 skipped. Isolation OK.

  | Walk | What | Result | Counts | Notes |
  |---|---|---|---|---|
  | A | no edits | PASS | 10 applied · 0 refused · 0 failed · 0 skipped | run log refused: 0 |
  | B | one edit per guarded kind | PASS | 2 applied · 7 refused · 0 failed · 1 skipped | run log refused: 7 |
  | D.1 | Fixer cards of the refused changes | PASS | — | 7 refused cards; Drop only on I03, I06 |
  | D.2 | Apply anyway | PASS | — | I07 applied; the other edited notes unchanged |
  | D.3 | note changed again | PASS | — | I04: "The note changed again — review the new text." |
  | D.4 | Drop | PASS | — | I08 dropped; I10 withheld |
  | D.5 | the set applied again | PASS | 0 applied · 5 refused · 0 failed · 1 skipped | run log refused: 5 |
  | C | one target note renamed | PASS | 8 applied · 0 refused · 1 failed · 1 skipped | I02 failed without a refusal marker; run log refused: 0 |

  KPIs on the seeded v5 set: 0 user edits overwritten (walk B and D: every edited note byte-identical), 0 needless refusals (walk A). Run logs, notices and summaries carried no seeded value.

  Accepted gap: walk E (a real Tomo-built v5 set, `HASHI_LIVE_SET`) not run: Tomo's spec-052 branch has no committed v5 set and Tomo vendors the schema only after this release. The seeded set's guard fields are computed by Hashi's guard code, which passes Tomo's shared vectors; Tomo-Hashi drift on real sets is checked when Tomo runs walk E after vendoring.

  </details>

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
