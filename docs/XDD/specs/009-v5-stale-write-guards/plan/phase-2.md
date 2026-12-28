---
title: "Phase 2: Guard foundations"
status: in_progress
version: "1.0"
phase: 2
---

# Phase 2: Guard foundations

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/Building Block View; CanonicalText, GuardRegistry]`
- `[ref: SDD/Application Data Models; ExpectationSpec, ActionOutcome]`
- `[ref: SDD/Implementation Examples; refusal reason and its round trip]`
- `[ref: SDD/Implementation Gotchas]` - trim semantics, fence rule, first match wins
- `[ref: Tomo SDD 052 v1.2/Canonical texts]`

**Key Decisions**:
- ADR-2 (refusal marker), ADR-3 (one registry, shared locators), ADR-8 (sync SHA-256).

**Dependencies**:
- Phase 1 complete. PR #234 merged to `main` and rebased into the spec branch (CON-6).

---

## Tasks

Establishes the shared, vector-tested building blocks every guard uses.

- [x] **T2.1 Canonical text and vectors** `[activity: domain-modeling]` `[parallel: true]`

  1. Prime: Tomo "Canonical texts"; `src/actions/replaceSection.ts` `sectionSha256` (:128-131) `[ref: SDD/Directory Map; src/actions/guards/canonical.ts]`
  2. Test: copy Tomo's three vector files to `test/fixtures/052-guard-vectors/`; `test/unit/actions/guards/canonical.test.ts` runs all 14 blocks and 53 bodies (canonical text and SHA-256); `normalizeLinkTargets` cases: `[[Old]]` vs `[[folder/New|Old]]`, alias-only change, `![[x]]`, `](url)`, text change outside links
  3. Implement: `src/actions/guards/canonical.ts` with `sha256Hex`, `canonicalBlock`, `canonicalBody`, `normalizeLinkTargets`; `replaceSection` hashes through it
  4. Validate: vectors pass; the existing replace_section tests unchanged
  5. Success: body hash ignores frontmatter, trailing `[ \t\r]` and outer blank lines `[ref: PRD/F4-AC3, F4-AC4]`; block hash ignores CRLF `[ref: PRD/F3-AC3]`

- [x] **T2.2 Shared locators** `[activity: domain-modeling]` `[parallel: true]`

  1. Prime: `addRelationship.ts` (:56-93), `updateTracker.ts` (post-#234), `replaceBetweenMarkers.ts` (:55-91) `[ref: SDD/ADR-3]`
  2. Test: `test/unit/actions/guards/locators.test.ts` runs the 32 `lines.json` `find_line` cases (callout prefix and bullet stripped, `-up::`, `> > up::`, ` > up::` are not markers, first match even in frontmatter or code) and the 134 `trackers.json` cases (priority own line, `[f:: v]`, `(f:: v)`; callout; checkbox; CRLF)
  3. Implement: `src/actions/guards/locators.ts` (`locateMarkerLine`, `locateTracker`, `locateMarkerBlock`); the three handlers call them with unchanged behaviour
  4. Validate: all existing handler tests pass unchanged; vectors pass
  5. Success: handler and guard read the same place `[ref: SDD/ADR-3]`

- [x] **T2.3 Refusal marker and text** `[activity: domain-modeling]` `[parallel: true]`

  1. Prime: `src/executor/state.ts` (:26-31), `src/actions/processResolved.ts` `[ref: SDD/ADR-2]`
  2. Test: `refusal.test.ts` - `refusalReason` text exactly as the SDD example; `parseRefusalReason` round trip for every guarded kind and field, paths with spaces, `—` and non-ASCII; `null` for today's locate-failure texts; the text contains no value
  3. Implement: `src/actions/guards/refusal.ts`; `failed.refusal?: {field, path}` in `ActionOutcome`
  4. Validate: build passes (Extract types flow through `processResolved`)
  5. Success: a refusal is typed and recoverable from the log `[ref: PRD/F6-AC7, F6-AC8]`

- [ ] **T2.4 Expectation registry** `[activity: domain-modeling]`

  1. Prime: `[ref: SDD/Application Data Models; ExpectationSpec]`; depends on T2.1-T2.3
  2. Test: `expectations.test.ts` per guarded kind (`add_relationship`, `update_tracker` non-checkbox, `replace_between_markers`, `replace_section`, `delete_source` `.md` in any case, via `isMarkdown`): observe on sample content, holds true / false, `patch` returns the right field; `trimEnd` semantics for the line (NBSP), `""` for blank / unticked, `0` and `false` as values; v3/v4 actions have no spec; `guard()` returns `null` or a `failed` with refusal
  3. Implement: `src/actions/guards/expectations.ts` with `EXPECTATIONS` and `guard(action, observed)`
  4. Validate: unit tests, build, lint
  5. Success: one place decides hold or refuse per kind `[ref: PRD/F1-AC5, F2-AC6]`

- [ ] **T2.5 Phase Validation** `[activity: validate]`

  - Full suite, build, lint. All 233 vector cases pass. No handler behaviour changed yet.
