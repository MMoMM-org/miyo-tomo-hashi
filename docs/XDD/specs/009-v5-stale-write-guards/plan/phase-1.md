---
title: "Phase 1: Schema text and Tomo handoff"
status: completed
version: "1.0"
phase: 1
---

# Phase 1: Schema text and Tomo handoff

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/Data Storage Changes]` - every new field, its type and when it is required
- `[ref: SDD/Architecture Decisions; ADR-1]`
- `[ref: SDD/Deployment View; Multi-Component Coordination]`
- `[ref: Tomo SDD 052 v1.2/Application Data Models]`

**Key Decisions**:
- Hashi writes the schema text; Tomo vendors it byte-identical (CON-3).
- Versions stay `"5"` / `"4"`; every action definition stays `additionalProperties: false`.

**Dependencies**:
- None. This phase does not wait for PR #234.

---

## Tasks

Delivers the final wire contract and sends it to Tomo before any guard is built.

- [x] **T1.1 Instruction and suggestions schema text** `[activity: domain-modeling]`

  1. Prime: `src/schema/instructions.schema.json` (top-level v5 `if/then` :9-15, per-kind `$defs`), `suggestions-wire.schema.json` (trackers item :~104), `src/schema/types.ts`, `src/types/suggestions.ts` `[ref: SDD/Data Storage Changes]`
  2. Test: `test/unit/schema/validator.test.ts` - v5 accepts each new field; v5 rejects a set missing `expected_line`, `expected_block_sha256`, `expected_value` (non-checkbox), `expected_body_sha256` (`.md` only, case-sensitive; `.MD` and `.m4a` not required); checkbox tracker needs no `expected_value`; hex pattern enforced; `dropped: true` accepted on every kind, `dropped` with `applied: true` rejected; `depends_on` accepted on `link_to_moc`, `add_relationship`, `insert_under_marker`, `edit_frontmatter`; v3/v4 sets unchanged; an unknown extra field still rejected. Suggestions validator accepts `current_value` string, `null` and absent.
  3. Implement: the schema text and the matching TypeScript types (`ActionBase.dropped?: true`, per-kind fields, `DailyTrackerWire.current_value?: string | null`).
  4. Validate: full `npm test`, `npm run build`, `npm run lint`; the two kind-enumeration test sites still pass.
  5. Success: v5 rules match the SDD table `[ref: PRD/F7-AC2]`; v3/v4 unaffected `[ref: PRD/F7-AC3]`

- [x] **T1.2 Schema handoff to Tomo** `[activity: integration]`

  1. Prime: `_inbox/from-tomo/2026-12-27_tomo-to-hashi_spec-052-contract-settled-and-vectors.md`, `~/Kouzou/projects/miyo/miyo-handoff-protocol.md`
  2. Test: the handoff's schema text is byte-identical to the T1.1 files (diff in the session)
  3. Implement: `_outbox/for-tomo/<date>_hashi-to-tomo_spec-052-schema-text.md` with both schema files, the release plan, and the interpretation points to confirm: `expected_absent_marker` = no marker line found by the shared locator anywhere in the note; replaced expectations overwrite `expected_*` in place; `.md` case-sensitive; link-target rule only after `move_note` / `move_asset`; `dropped` with `applied` rejected in the schema
  4. Validate: handoff frontmatter per protocol (`status: pending`, `requires_action: true`)
  5. Success: Tomo has the schema text before the release `[ref: PRD/F7-AC5]`

- [x] **T1.1a Schema: the delete_source `.md` condition ignores case** `[activity: domain-modeling]` (added 2026-12-28, Tomo's answer point 3; supersedes "case-sensitive" in T1.1 and T1.2)

  1. Prime: `src/schema/instructions.schema.json` (delete_source if/then rule), `src/util/paths.ts` `isMarkdown`, `_inbox/from-tomo/2026-12-28_tomo-to-hashi_spec-052-schema-text-answers.md` §3
  2. Test: v5 `delete_source` of `a.MD` / `.Md` / `.mD` without `expected_body_sha256` rejected; `memo.m4a`, `a.md.bak`, `amd` accepted; parity test schema pattern vs `isMarkdown`
  3. Implement: pattern `\\.[mM][dD]$`, `$comment` and descriptions reworded (8762d4c)
  4. Validate: npm test, build, lint
  5. Success: schema and handler condition agree `[ref: PRD/F4-AC5]`

- [x] **T1.3 Phase Validation** `[activity: validate]`

  - Full suite, build and lint pass. Tomo's answer is read before Phase 4 locks the validator; a changed interpretation becomes a deviation in this file.
