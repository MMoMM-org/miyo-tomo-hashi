---
title: "Phase 3: Guarded handlers"
status: in_progress
version: "1.0"
phase: 3
---

# Phase 3: Guarded handlers

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/Implementation Examples; one guarded handler in contract order]`
- `[ref: SDD/Acceptance Criteria; Relationship lines, Trackers, Review blocks, Sources]`
- `[ref: SDD/Architecture Decisions; ADR-3, ADR-9]`
- `[ref: Tomo SDD 052 v1.2/Consumer contract §1, §2, §5, §7]`

**Key Decisions**:
- Order in every handler: locate → already done → guard → write; `expected_absent_marker` after block-present.
- Today's locate-failure texts stay; refusals use `refusalReason` only.

**Dependencies**:
- Phase 2 complete.

---

## Tasks

Every guarded kind refuses a stale write and still applies an unchanged one. Each task: happy path, already done (before compare), refusal (nothing written), CRLF note, v3/v4 unchanged.

- [x] **T3.1 add_relationship guard** `[activity: backend-api]` `[parallel: true]`

  1. Prime: `src/actions/addRelationship.ts`
  2. Test: line unchanged → replaced `[ref: PRD/F1-AC1]`; changed → kept, refusal `[ref: PRD/F1-AC2]`; already as proposed → skipped-already `[ref: PRD/F1-AC4]`; trailing whitespace only → unchanged `[ref: PRD/F1-AC5]`
  3. Implement: guard call after the skip check
  4. Validate: handler tests, `crlfLastLine.test.ts` still green
  5. Success: F1-AC1, F1-AC2, F1-AC4, F1-AC5

- [x] **T3.2 update_tracker guard** `[activity: backend-api]` `[parallel: true]`

  1. Prime: `src/actions/updateTracker.ts` (post-#234)
  2. Test: unchanged value → written `[ref: PRD/F2-AC4]`; changed → refused `[ref: PRD/F2-AC5]`; `""` expected with blank field → written, with `0` → refused `[ref: PRD/F2-AC6]`; checkbox → no check `[ref: PRD/F2-AC7]`; inline, callout_body, CRLF
  3. Implement: guard on the located value for non-checkbox syntaxes
  4. Validate: tracker tests and the 134 vectors
  5. Success: F2-AC4 to F2-AC7

- [x] **T3.3 replace_between_markers and replace_section** `[activity: backend-api]` `[parallel: true]`

  1. Prime: `replaceBetweenMarkers.ts` (:55-91), `replaceSection.ts` (:79-121)
  2. Test: unchanged block → replaced, rest of note intact `[ref: PRD/F3-AC1]`; edited block → refused, other blocks of the note still replaced in the same set `[ref: PRD/F3-AC2]`; CRLF block → unchanged `[ref: PRD/F3-AC3]`; replace_section: already-done now checked before the hash, refusal text replaces the old message
  3. Implement: block-hash guard; reorder replace_section; the handler takes its section body from the registry (`EXPECTATIONS.replace_section`, T2.4) so the two section locations cannot drift; the texts.json `section_of` vectors also run through `EXPECTATIONS.replace_section.observe` (`value === sha256`)
  4. Validate: handler tests
  5. Success: F3-AC1 to F3-AC3

- [x] **T3.4 delete_source guard** `[activity: backend-api]` `[parallel: true]`

  1. Prime: `src/actions/deleteSource.ts` (:26-39), `src/vault/VaultFS.ts` (:17)
  2. Test: unchanged body → trashed `[ref: PRD/F4-AC1]`; body changed → kept, refusal `[ref: PRD/F4-AC2]`; only frontmatter changed → trashed `[ref: PRD/F4-AC3]`; trailing spaces, CRLF, outer blank lines → trashed `[ref: PRD/F4-AC4]`; `.m4a` → trashed without a check; `.MD` is checked like `.md` (`isMarkdown`) `[ref: PRD/F4-AC5]`; read error → failed without refusal, kept; missing → skipped-already
  3. Implement: uncached read, `canonicalBody` hash, guard, then trash
  4. Validate: handler tests; the binary guard (memory: vault.process on binaries) untouched
  5. Success: F4-AC1 to F4-AC5

- [x] **T3.5 insert_under_marker absent marker** `[activity: backend-api]` `[parallel: true]`

  1. Prime: `src/actions/insertUnderMarker.ts` (:84-149)
  2. Test: block already present → skipped-already first; marker line present anywhere, also `> up::` inside the `[!connect]` callout and in frontmatter → refused, nothing written `[ref: PRD/F1-AC3]`; absent → inserted
  3. Implement: `expected_absent_marker` check via `locateMarkerLine`
  4. Validate: handler tests
  5. Success: F1-AC3

- [x] **T3.6 edit_frontmatter refusal text** `[activity: backend-api]` `[parallel: true]`

  1. Prime: `src/actions/editFrontmatter.ts` (`describeMismatch` :115-131)
  2. Test: mismatch of `expected` and of `expected_absent` → `failed` with `refusalReason` and refusal marker; the reason contains neither value nor type names `[ref: PRD/F6-AC7]`
  3. Implement: replace `describeMismatch` / `describeValue`
  4. Validate: handler tests
  5. Success: F6-AC7 for frontmatter

- [x] **T3.7 link_to_moc new_section** `[activity: backend-api]`

  1. Prime: `src/actions/linkToMoc.ts`, `markdownStructure.ts`, `blockInsert.ts` `[ref: SDD/ADR-9]`
  2. Test: `sectionPlacement.test.ts` and `linkToMoc.test.ts` - heading found at any level, any case (`toLowerCase()` only: `Straße` and `straße` match, `STRASSE` does not); entry after the last list item before a sub-heading or callout; no list → directly under heading; already done only within the section; missing heading → `## <text>`, blank, entry, blank at anchor/placement; three entries, one dependency failed → heading once, two entries in id order `[ref: PRD/F5-AC4]`; no entry applied → no heading `[ref: PRD/F5-AC5]`; existing heading reused `[ref: PRD/F5-AC6]`; footer-callout example from Tomo ADR-4
  3. Implement: `src/actions/sectionPlacement.ts`; `linkToMoc` uses it when `new_section` is set
  4. Validate: handler tests, CRLF matrix extended with a new_section case
  5. Success: F5-AC4, F5-AC5, F5-AC6

- [ ] **T3.8 Phase Validation** `[activity: validate]`

  - Full suite, build, lint. Every guarded handler has happy, already-done, refusal and CRLF tests (Constitution L1). `crlfLastLine.test.ts` covers the new write path of T3.7.
