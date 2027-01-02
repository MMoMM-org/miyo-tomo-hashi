---
title: "Hashi never overwrites what the user changed after Tomo read it"
status: approved
version: "1.0"
---

# Implementation Plan

## Validation Checklist

### CRITICAL GATES (Must Pass)

- [x] All `[NEEDS CLARIFICATION: ...]` markers have been addressed
- [x] All specification file paths are correct and exist
- [x] Each phase follows TDD: Prime → Test → Implement → Validate
- [x] Every task has verifiable success criteria
- [x] A developer could follow this plan independently

### QUALITY CHECKS (Should Pass)

- [x] Context priming section is complete
- [x] All implementation phases are defined with linked phase files
- [x] Dependencies between phases are clear (no circular dependencies)
- [x] Parallel work is properly tagged with `[parallel: true]`
- [x] Activity hints provided for specialist selection `[activity: type]`
- [x] Every phase references relevant SDD sections
- [x] Every test references PRD acceptance criteria
- [x] Integration & E2E tests defined in final phase
- [x] Project commands match actual project setup

---

## Specification Compliance Guidelines

### How to Ensure Specification Adherence

1. **Before Each Phase**: Complete the Pre-Implementation Specification Gate
2. **During Implementation**: Reference specific SDD sections in each task
3. **After Each Task**: Run Specification Compliance checks
4. **Phase Completion**: Verify all specification requirements are met

### Deviation Protocol

When implementation requires changes from the specification:
1. Document the deviation with clear rationale
2. Obtain approval before proceeding
3. Update SDD when the deviation improves the design
4. Record all deviations in this plan for traceability

## Metadata Reference

- `[parallel: true]` - Tasks that can run concurrently
- `[component: component-name]` - For multi-component features
- `[ref: document/section; lines: 1, 2-3]` - Links to specifications, patterns, or interfaces and (if applicable) line(s)
- `[activity: type]` - Activity hint for specialist agent selection
- `[model: routine|hard|frontier]` - Overrides the spec's model tier for this task

### Success Criteria

**Validate** = Process verification ("did we follow TDD?")
**Success** = Outcome verification ("does it work correctly?")

---

## Context Priming

*GATE: Read all files in this section before starting any implementation.*

**Specification**:

- `docs/XDD/specs/009-v5-stale-write-guards/requirements.md` - Product Requirements (46 criteria)
- `docs/XDD/specs/009-v5-stale-write-guards/solution.md` - Solution Design (ADR-1 to ADR-9)
- Tomo `docs/XDD/specs/052-v5-stale-write-guards/solution.md` v1.2 - Hashi was built from v1.2, which lived only on the deleted 052 branch; Tomo `main` carries v1.3, a later revision - "Consumer contract (Hashi)" and "Canonical texts" (fetch with `gh api repos/MMoMM-org/miyo-tomo/contents/...`)
- Tomo `tests/fixtures/052-guard-vectors/{texts,trackers,lines}.json`, on Tomo `main` - the shared vectors; they decide
- `_inbox/from-tomo/2026-12-27_tomo-to-hashi_spec-052-contract-settled-and-vectors.md` - settled answers

**Key Design Decisions**:

- **ADR-2**: A refusal is `failed` with a structured `refusal: {field, path}`; the reason text is fixed and parsed back from the run log; the UI counts refusals separately.
- **ADR-3**: One GuardRegistry (`src/actions/guards/`) with observe / holds / patch per kind, reusing the handlers' locators; handlers keep locate → already done → guard → write.
- **ADR-4**: ExpectationLedger snapshots after the before-hook and reconciles before the after-hook; the link-target rule applies to `move_note` / `move_asset` / `create_moc` only (Tomo, 2026-12-28); replaced expectations flush with the `applied` flags.
- **ADR-5/6**: `dropped` is permanently unsatisfied and counts as handled; clean-up keeps sources whose deletion was not applied; Apply anyway = write the shown text as expectation, then a silent single-action run.
- **ADR-1**: Hashi writes the schema rules; the text goes to Tomo before the release.

**Implementation Context**:

```bash
npm test               # vitest unit tests (full suite; a scoped run skips typecheck)
npm run lint           # eslint (obsidianmd) + stylelint
npm run build          # tsc -noEmit + esbuild production: the real type gate
HASHI_DEPLOY_VAULT=1 npm run build && bash test/Hashi/reset-vault.sh   # QA vault
```

**Branch and release rule**: semantic-release publishes on every push to `main`. Nothing of this spec reaches `main` before Phase 6, or Hashi would accept the new fields without guarding them. Work lands on `feat/052-v5-stale-write-guards` (phase PRs into it are owner-merged); the final PR to `main` is the release.

---

## Implementation Phases

Each phase is defined in a separate file. Tasks follow red-green-refactor: **Prime** (understand context), **Test** (red), **Implement** (green), **Validate** (refactor + verify).

> **Tracking Principle**: Track logical units that produce verifiable outcomes. The TDD cycle is the method, not separate tracked items.

- [x] [Phase 1: Schema text and Tomo handoff](phase-1.md)
- [x] [Phase 2: Guard foundations](phase-2.md)
- [x] [Phase 3: Guarded handlers](phase-3.md)
- [x] [Phase 4: Executor, planner and schema gate](phase-4.md)
- [x] [Phase 5: Reporting, Fixer decisions and tracker display](phase-5.md)
- [x] [Phase 6: Integration, docs and release](phase-6.md)

**Phase dependencies**: 1 → 2 (and PR #234 on `main`, rebased in) → 3 → 4 → 5 → 6. Within phases, `[parallel: true]` tasks touch disjoint files.

---

## Plan Verification

| Criterion | Status |
|-----------|--------|
| A developer can follow this plan without additional clarification | ✅ |
| Every task produces a verifiable deliverable | ✅ |
| All PRD acceptance criteria map to specific tasks | ✅ (see the trace table in phase-6.md) |
| All SDD components have implementation tasks | ✅ |
| Dependencies are explicit with no circular references | ✅ |
| Parallel opportunities are marked with `[parallel: true]` | ✅ |
| Each task has specification references `[ref: ...]` | ✅ |
| Project commands in Context Priming are accurate | ✅ |
| All phase files exist and are linked from this manifest as `[Phase N: Title](phase-N.md)` | ✅ |
