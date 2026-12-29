# Specification: 009-v5-stale-write-guards

## Status

| Field | Value |
|-------|-------|
| **Created** | 2026-12-27 |
| **Current Phase** | Implemented |
| **Decomposition tier** | Incremental |
| **Model tier** | frontier |
| **Last Updated** | 2026-12-29 |

## Documents

| Document | Status | Notes |
|----------|--------|-------|
| requirements.md | completed | v1.0, 46 acceptance criteria, approved 2026-12-27 |
| solution.md | completed | v1.0, ADR-1 to ADR-9 confirmed, approved 2026-12-28 |
| plan/ | completed | Incremental tier; 6 phases, 34 tasks (17 parallel), approved 2026-12-28 |

**Status values**: `pending` | `in_progress` | `completed` | `skipped`

**Decomposition tier**: `Direct` (no plan) | `Incremental` (phase plan). Set by the classifier at the decomposition step and confirmed by the user; leave the placeholder until then. Read back by `spec.py --read`, which treats anything it does not recognise as absent.

**Model tier**: `routine` | `hard` | `frontier`. The classifier recommends it at the decomposition step and the user confirms it; leave the placeholder until then. `spec.py --read` treats anything it does not recognise as absent.

## Decisions Log

| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-12-27 | Spec created as the Hashi side of Tomo spec 052 | Tomo spec 052 (v5 stale-write guards) is settled; Hashi must accept and enforce the new guard fields. Sequence agreed with Tomo: schema text to Tomo first, then implementation, then release. |
| 2026-12-27 | Scope: everything Hashi does for 052 | Owner: schema, guards, outcomes, clean-up, Instruction Fixer decisions (Apply anyway / Drop, side-by-side) and the tracker `current → new` display in one spec. Without the decisions a refusal could only be solved by a Tomo rebuild. |
| 2026-12-27 | Built from Tomo SDD v1.2 | The v1.1 copy predates the settled answers; v1.2 on Tomo branch feature/052-v5-stale-write-guards folds them in. |
| 2026-12-27 | Refusal = failed with fixed reason; dropped = user decision flag | Per the settled contract, not a new outcome kind. |
| 2026-12-27 | PRD approved | Owner approved v1.0; continue to SDD. |
| 2026-12-27 | Refusal typed as failed + structured marker (SDD ADR-2) | Owner chose it over a new outcome kind: keeps the contract wording, run-log format and exhaustive switches; the UI still counts refusals separately. |
| 2026-12-27 | Drop without undo (SDD ADR-7) | Owner: two decision states only; an accidental Drop is undone by editing the set or a rebuild. |
| 2026-12-27 | SDD ADR-1, 3-6, 8, 9 confirmed | Owner confirmed all: Hashi writes the schema rules, guard registry, expectation ledger, dropped and clean-up, single-action Apply anyway, sync hashing, new_section. |
| 2026-12-28 | SDD approved | Owner approved v1.0; continue to decomposition. |
| 2026-12-28 | Decomposition tier: Incremental | Classifier recommended Incremental (change_type=feature; 7 Must-Have features, 46 PRD criteria; at least 5 new units: guards/, expectationLedger, semanticChecks+kindOrder, sectionPlacement, refusalPanel). Accepted. |
| 2026-12-28 | Model tier: frontier | Classifier recommended frontier (novel_pattern=true: guard registry; high_risks=5). Accepted. |
| 2026-12-28 | Plan approved, spec Ready | Owner approved the plan. Nothing reaches main before Phase 6: semantic-release publishes every merge, and Hashi must not accept the new fields unguarded. Phase 2 waits for PR #234 on main. |
| 2026-12-28 | Bundle ceiling raised to 1030 KB | Owner: T1.1's schema text pushed build/main.js to 982.18 KB (cap 980 KB); 1030 KB leaves ~5% for the rest of the spec. Recorded in spec 002 CON-7; spec 001's 1000 KB marked superseded. |
| 2026-12-28 | Schema text sent to Tomo | Handoff `_outbox/for-tomo/2026-12-28_hashi-to-tomo_spec-052-schema-text.md` carries the files of commit b0efdb7 byte-identical, with five interpretation points to confirm. |
| 2026-12-28 | Phase 1 drift resolved by updating the spec | Owner: the new fields are schema-optional in v3/v4 (as expected_section_sha256 already is; guards run only for v5), and dropped+applied is rejected in every version. SDD Data Storage Changes reworded; code unchanged. |
| 2026-12-28 | PR #234-#237 merged in from main (06028ef) | Merge commit instead of a rebase (force-push is an owner action). New suite baseline on 06028ef: npm test 4000 passed, 0 failing. |
| 2026-12-28 | Deviation: Tomo's answer to the schema text accepted | Owner accepted all three. (3) `delete_source` needs `expected_body_sha256` when `source_path` matches `\.[mM][dD]$`: Tomo and `isMarkdown` treat `.MD` as a note; schema pattern and handler change, one-line schema text resent before release. (4) `create_moc` renames too: the link-target rule applies after `move_note`, `move_asset` and `create_moc` (ADR-4, reconcile, EARS). (open case) a refusal for `expected_absent_marker` offers Drop only in the Fixer (ADR-7, F6-AC8, T5.3). Points 1, 2, 5 confirmed. |
| 2026-12-28 | Deviation (T2.4): guards key on the field's presence, not on `schema_version` | `guard(action, observed)` keeps the SDD signature; an action is guarded when it carries its `expected_*` field. Actions, records and handler contexts carry no `schema_version`; `replace_section` already guards by presence in every version. Tomo emits none of the new fields in v3/v4, so those sets run unguarded; a hand-written v3/v4 set that carries one is refused (stricter, never looser). If strict "5 only" is needed later, gate in the ledger/executor where the set version is known. Debt: the registry duplicates replace_section's section location until T3.3 makes the handler use it. |
| 2026-12-28 | Phase 2 complete; drift resolved by updating the spec | Drift check: 0 FAIL, 4 LOW WARN. Owner chose "Update spec": SDD Directory Map drops findAbsentMarker (the absent-marker check reuses locateMarkerLine), ExpectationSpec gains `kind` and `expected(action)`, T3.3 also runs the `section_of` vectors through the registry. Gate: npm test 4495 passed / 0 failed (baseline 4000/0 on 06028ef), build and lint clean, bundle 983.81 KB, 233 vector cases pass. |
| 2026-12-28 | Empty markers refused by the schema | Owner: `add_relationship.marker` and `insert_under_marker.expected_absent_marker` get `minLength: 1` (like `start_marker`/`end_marker`); the shared locator matches an empty marker on every line. Schema text change goes to Tomo with the next handoff. |
| 2026-12-28 | `new_section` + missing heading + `placement: "inside"` fails | Owner: keep the refusal (a `##` heading inside a callout would not be found by later entries); ask Tomo never to emit `placement: "inside"` with `new_section`; document the reason text in Phase 6. |
| 2026-12-28 | Phase 3 complete; drift: tests added, docs to Phase 6 | All seven guarded handlers follow locate → already done → guard → write. Drift check: 0 FAIL, 4 LOW WARN; owner chose "tests now, docs to Phase 6": CRLF tests for edit_frontmatter and CRLF refusals for the three hash kinds (a4d67b5); action-reference gaps recorded in T6.3. Gate: npm test 4655 passed / 0 failed, build and lint clean, bundle 988.59 KB. Schema text change (minLength 1) and the `inside` + `new_section` rule sent to Tomo in `_outbox/for-tomo/2026-12-28_hashi-to-tomo_spec-052-empty-markers-and-inside-new-section.md`. |
| 2026-12-29 | Deviation (T4.5): clean-up keeps only sources of withheld deletions | Owner, after T4.5 built the literal rule: `tomo.sources` names the suggestions doc, which no `delete_source` names, so "trash only sources of applied deletions" kept the approved suggestions doc while trashing the instructions doc, and Tomo would build the set again. Now a source is kept only when a `delete_source` names it and that deletion is not applied; every other source is trashed as before. F4-AC6, SDD (SourceCleanup, Error Handling, ADR-5, EARS) and T4.5 reworded. |
| 2026-12-29 | Forward `depends_on` refused in every schema_version (T4.1) | Narrows CON-2 for invalid sets only: the planner never enforced a forward edge (the dependent ran before its dependency, unchecked), the defect the SDD lists under Known Technical Issues. A v3/v4 set with a forward edge, also to an applied action, is now refused whole; valid v3/v4 sets are unchanged. |
| 2026-12-29 | Phase 4 drift: fix code, update SDD, docs to T6.3 | Drift check 0 FAIL, 15 WARN. Owner: code fixes C1–C4 now (clean-up notice counts only clean-ups that stopped; `bareId` via `refOfKey`; one key format; executor test for skipped-already as handled). SDD updated to the code: `executeAction` resolves with an outcome (busy, unknown, dropped, applied, unusable set), ledger API as built (`current`, `reconcile` with outcome), only `markActionDropped` returns false (the Fixer catches `markActionFields` errors, T5.3). Doc drift D1–D7 listed in T6.3. |
| 2026-12-29 | Phase 4 complete | Schema gate (rebuild message, dropped+applied, forward depends_on), set writer patches and drop, clean-up keeps withheld deletions' sources, run-log `refused` total, dropped/handled, expectation ledger, single-action `executeAction`, integration test of the traced set. Drift fixes 99bd5b5 (clean-up notice counts only stopped clean-ups via `CleanupReport.stopped`; one key format). Gate: npm test 4932 passed / 0 failed (baseline 4000/0), build and lint clean, bundle 1,019,884 bytes. Every implementer served on fable. Phase 5 notes: the Fixer must expect the set files to vanish after Apply anyway (clean-up), branch on the `refusal` marker, and catch `markActionFields` errors. |
| 2026-12-29 | Run-log `refused` moves to a top-level frontmatter field | Kokoro handoff `2026-12-29_kokoro-to-hashi_run-log-refused-top-level-field.md` (owner decision): ADR-014 requires a format version bump for a new `totals` key but not for an optional top-level field. T4.7 had written `totals.refused` at version 1. Now `refused: N` is top-level, always written (`0` too, Hashi's choice), meaning unchanged (subset of `totals.failed`); `log_format_version` stays 1. SDD Logging/Auditing, T4.7 and T6.3 reworded. After the release Kokoro wants the version and final schema commit, to amend ADR-038, ADR-029, ADR-014 and ADR-018 §4. |
| 2026-12-29 | Run log: `single_action` field; Drop for every refusal | T5.3 spec review FAIL, fixed in 3bfc0bb: an Apply anyway run wrote a one-row run log that, read alone after a reload, hid the set's other refusals. A single-action log now carries the optional top-level field `single_action: <id>` (after `refused:`, omitted for full runs, `log_format_version` 1 per ADR-014) and the Fixer overlays it on the newest full run; fail closed otherwise. Every refusal offers Drop: a Drop-only panel covers refusals the guard registry cannot show, today `edit_frontmatter` (no Apply anyway there). Kokoro is told about `single_action` with the release reply (T6.4). |
| 2026-12-29 | Phase 5 drift: update SDD, docs to T6.3 | Drift check 0 FAIL, 12 WARN (all LOW for code). Owner: no code change. SDD brought in line: buttons disabled for this leaf's runs, other runs refused on press with a note; Apply anyway disabled while the current text is unavailable; per-refusal summary list; attention state expires after 10 s; Directory Map and Internal API gain runEndNotice.ts, refusalDecisions.ts, state.ts helpers, `busy`, `notify` sticky, `single_action`, `previewing.dropped`, decision deps, `markActionsApplied` returning ids, the "dropped" gate and Drop-only panel, the clean-up end state. Seven doc locations added to T6.3. Accepted gap: no test makes the run-log write fail (pre-existing, also for full runs). |
| 2026-12-29 | Phase 5 complete | Outcome reporting (⚠ refusals, hint and list, Fixer button, polite banner, notice wired for every mode and sticky for silent runs with refusals, status bar `is-attention`), Fixer refusal recognition (run log and summary, `dropped` gate), refusal panel with Apply anyway and Drop (Drop for every refusal, `single_action` overlay so a reload keeps the other refusals, busy checks before every write), tracker `current → new`. Writer never sets applied on a dropped action and returns the ids it flagged. Gate: npm test 5133 passed / 0 failed (baseline 4000/0), build and lint clean, bundle 1,037,451 bytes (~1013 of 1030 KB). Every implementer served on fable. Manual QA-vault check of the Fixer panel is for the owner. |
| 2026-12-29 | Phase 6 drift: fix docs, SDD and the F7-AC2 test; hook-note gap as an issue; release waits for the live walk (owner) | Drift check 1 FAIL (stale Counts reference in troubleshooting.md), 13 WARN. Fixed: docs gaps (Fixer disabled states, move_asset, .md any case, live-testing caption), SDD (run-log sections, clean-up warning in the run log, guards keyed on the field, handled.ts in the Directory Map), and a schema test that pins additionalProperties:false behind F7-AC2. A before-hook note dropped when a handler throws predates this spec: filed as an issue, fixed after the release. The owner runs T6.2 before the release PR is opened. |
| 2026-12-29 | Phase 6 complete | T6.1 end-to-end journeys (2678ee5, c411923); T6.2 automated as a live suite (`npm run test:obsidian:guards`), owner's host run on Obsidian 1.15.0: A, B, C, D.1-D.5 pass, walk E (real Tomo set) an accepted gap; T6.3 docs and release notes; T6.4 release PR #240. CodeQL on the PR: two test-code findings fixed (07dcab8). Gate on the release commit: npm test 5231 passed / 0 failed (baseline 4000/0), build and lint clean, bundle 1,037,451 bytes. Every implementer served on fable. |
| 2026-12-29 | Implementation complete | Released as Hashi 0.36.0 (merge bd029b2, PR #240). Schema files byte-identical to c1eca6a, the text Tomo confirmed. Replies sent: Tomo (vendor from 0.36.0; forward depends_on refused in every version) and Kokoro (final schema commit, run-log fields `refused` and `single_action`). Follow-up: #239. |

## Context

- Tomo spec: `docs/XDD/specs/052-v5-stale-write-guards/` on `MMoMM-org/miyo-tomo` `main`.
- Settled contract: `_inbox/from-tomo/2026-12-27_tomo-to-hashi_spec-052-contract-settled-and-vectors.md`.
- Shared vectors: `tests/fixtures/052-guard-vectors/` (`texts.json`, `trackers.json`, `lines.json`) on Tomo branch `feature/052-v5-stale-write-guards`.
- Hashi's review of the contract: `_outbox/for-tomo/2026-12-27_hashi-to-tomo_spec-052-contract-review.md`.
- Precondition, not yet merged: exact-line tracker rewrites and central CRLF handling (PR #234). Implementation starts after it lands on main.

---
*This file is managed by the xdd-meta skill.*
