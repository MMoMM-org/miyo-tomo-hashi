---
title: "Obsidian live harness — automated QA in a temporary Obsidian"
status: draft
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

## Output Schema

### PLAN Status Report

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| specId | string | Yes | Spec identifier (NNN-name format) |
| title | string | Yes | Feature title |
| status | enum: `DRAFT`, `IN_REVIEW`, `COMPLETE` | Yes | Document readiness |
| phases | PhaseStatus[] | Yes | Status of each implementation phase |
| totalTasks | number | Yes | Total tasks across all phases |
| parallelTasks | number | Yes | Tasks marked `[parallel: true]` |
| specReferences | number | Yes | Count of `[ref: ...]` specification links |
| clarificationsRemaining | number | Yes | Count of `[NEEDS CLARIFICATION]` markers |

### PhaseStatus

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| phase | number | Yes | Phase number |
| name | string | Yes | Phase name |
| status | enum: `COMPLETE`, `NEEDS_CLARIFICATION`, `IN_PROGRESS` | Yes | Current state |
| tasks | number | Yes | Task count in this phase |
| file | string | Yes | Path to phase file (phase-N.md) |
| detail | string | No | What needs clarification or what's in progress |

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
- `[activity: type]` - Activity hint for specialist selection
- `[model: routine|hard|frontier]` - Overrides the spec's model tier for this task

### Success Criteria

**Validate** = Process verification ("did we follow TDD?")
**Success** = Outcome verification ("does it work correctly?")

---

## Context Priming

*GATE: Read all files in this section before starting any implementation.*

**Specification**:

- `docs/XDD/specs/008-obsidian-live-harness/requirements.md` - Product Requirements (10 features, 30 ACs)
- `docs/XDD/specs/008-obsidian-live-harness/solution.md` - Solution Design (11 ADRs, component table, directory map, interfaces)
- `docs/XDD/specs/007-declarative-settings/plan/manual-qa-checklist.md` - the 93-row coverage inventory (manual rows 6.3, 6.4, 6.5, 10.2)
- Reference implementation (MIT, same owner): `MMoMM-org/obsidian-manabi` — `test/live/*`, `test/live-unit/*`, `scripts/fetch-obsidian-asar.mjs`, `scripts/docs-screenshots.ts`, `vitest.live.config.ts`, `docs/live-testing.md`, `docs/ai/memory/tools.md`. Fetch with `gh api repos/MMoMM-org/obsidian-manabi/contents/<path> --jq .content | base64 -d` (session copies may exist under the scratchpad `manabi/` and `manabi-extra/`). `MMoMM-org/obsidian-story-forge` for `test/live/globalSetup.ts` and the jiti scripts.

**Key Design Decisions**:

- **ADR-1**: Port manabi's CDP harness into `test/obsidian-live/` — every ported file carries a source header; drop IME/mobile/perf/linker/mockup/viewport modules.
- **ADR-2**: Distinct names (`test/obsidian-live/`, `vitest.obsidian.config.ts`, `npm run test:obsidian|docs:screenshots|obsidian:open`); `test/live/` (Docker suite) is never touched; harness unit tests in `test/unit/obsidian-live/` run in `npm test`.
- **ADR-3**: jiti runs the scripts; scripts never import `src/` modules that import `obsidian`.
- **ADR-4**: vitest 4 — `pool: "forks"`, `maxWorkers: 1`, `fileParallelism: false`; one launch per test file; `restart(mutate)` for reseeding.
- **ADR-6**: Row ids in titles `[007 x.y] …`; static coverage gate in `npm test`; per-row `summary.md`.
- **ADR-7**: Console capture on every window; evidence on failure before `afterEach` cleanup.
- **ADR-11**: The first host run is a discovery self-test; helpers carry fallbacks.

**Implementation Context**:

```bash
npm run build                 # tsc (incl. test/**) + esbuild → build/ — the live suite needs this
npm test                      # vitest unit suite (incl. test/unit/obsidian-live/**, row-coverage gate)
npm run lint                  # eslint (src/ only)
npm run test:obsidian         # NEW — live suite (host only; skips with exit 0 in container/CI)
npm run docs:screenshots      # NEW — regenerate assets/*.png (host only)
npm run obsidian:open         # NEW — open a temporary seeded instance (host only)
```

**Static gates**: `npm run lint` covers `src/` only; `npm run build` (tsc over `test/**`) is the static gate for harness code. Harness unit tests use `// @vitest-environment node` (jsdom only for in-page snippet tests).

**Environment note**: implementation happens in the Docker container, which has no Obsidian. Every task's automated validation is `npm run build` + `npm test` (+ `npm run test:obsidian` exiting 0 with a skip). Live behaviour is proven only by the owner's host run (T5.2).

---

## Implementation Phases

Each phase is defined in a separate file. Tasks follow red-green-refactor: **Prime** (understand context), **Test** (red), **Implement** (green), **Validate** (refactor + verify).

> **Tracking Principle**: Track logical units that produce verifiable outcomes. The TDD cycle is the method, not separate tracked items.

- [x] [Phase 1: Harness foundation](phase-1.md)
- [ ] [Phase 2: Launch and driving layer](phase-2.md)
- [ ] [Phase 3: Spec 007 live suites](phase-3.md)
- [ ] [Phase 4: Docs screenshots, version pin and open command](phase-4.md)
- [ ] [Phase 5: Documentation and host validation](phase-5.md)

---

## Plan Verification

| Criterion | Status |
|-----------|--------|
| A developer can follow this plan without additional clarification | ✅ |
| Every task produces a verifiable deliverable | ✅ |
| All PRD acceptance criteria map to specific tasks | ✅ |
| All SDD components have implementation tasks | ✅ |
| Dependencies are explicit with no circular references | ✅ |
| Parallel opportunities are marked with `[parallel: true]` | ✅ |
| Each task has specification references `[ref: ...]` | ✅ |
| Project commands in Context Priming are accurate | ✅ |
| All phase files exist and are linked from this manifest as `[Phase N: Title](phase-N.md)` | ✅ |

### PRD acceptance criteria → tasks

| PRD AC | Task(s) |
|---|---|
| F1 AC1 (owner profile untouched) | T1.6 (isolation), T2.3, T2.4 |
| F1 AC2 (seeded vault, plugin enabled) | T1.3, T2.3, T2.4 |
| F1 AC3 (cleanup incl. Ctrl-C) | T1.2 (emergency/cleanups), T2.3 |
| F1 AC4 (no Docker, no writes outside) | T1.3 (seed), T2.4 |
| F2 AC1 (skip with reason, exit 0) | T1.1 |
| F2 AC2 (excluded from npm test/CI) | T1.1 |
| F2 AC3 (version gate) | T1.1 (version), T2.3 |
| F3 AC1 (89 rows, row ids) | T1.4, T3.1–T3.6, T3.7 |
| F3 AC2 (stand-ins) | T1.5, T3.4 |
| F3 AC3 (summary incl. manual rows) | T1.4 |
| F3 AC4 (console errors per check) | T1.6, T2.3, T2.4 |
| F4 AC1 (failure screenshot + console) | T1.6, T2.3 |
| F4 AC2 (run log, gitignored) | T1.1, T1.4 |
| F5 AC1–AC3 (review shots) | T2.2, T3.1, T3.4, T3.6 |
| F6 AC1–AC5 (docs shots) | T4.2, T4.3 |
| F7 AC1–AC3 (coexistence) | T1.5, T3.2, T3.4 |
| F8 AC1 (guide) | T5.1 |
| F8 AC2 (Automated-by column) | T3.7 |
| F9 AC1 (pinned version used + reported) | T4.1, T2.3 |
| F9 AC2 (ignored asar → abort) | T1.1, T2.3 |
| F10 AC1–AC2 (open command) | T4.4 |
