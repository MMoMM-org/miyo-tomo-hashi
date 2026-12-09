---
title: "Declarative settings tab (Kokoro ADR-032)"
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
- `[activity: type]` - Activity hint for specialist agent selection
- `[model: routine|hard|frontier]` - Overrides the spec's model tier for this task

### Success Criteria

**Validate** = Process verification ("did we follow TDD?")
**Success** = Outcome verification ("does it work correctly?")

```markdown
# Single-line format
- Success: [Criterion] `[ref: PRD/AC-X.Y]`

# Multi-line format
- Success:
  - [ ] [Criterion 1] `[ref: PRD/AC-X.Y]`
  - [ ] [Criterion 2] `[ref: SDD/Section]`
```

PRD acceptance criteria are referenced as `PRD/F<feature> AC<n>` (n = position in that feature's criteria list).

---

## Context Priming

*GATE: Read all files in this section before starting any implementation.*

**Specification**:

- `docs/XDD/specs/007-declarative-settings/requirements.md` - Product Requirements (10 features, 37 ACs)
- `docs/XDD/specs/007-declarative-settings/solution.md` - Solution Design (ADR-1..9, 26 SDD ACs)
- `node_modules/obsidian/obsidian.d.ts` (1.14.4) - `PluginSettingTab`, `SettingDefinitionItem`, `SettingControl`, `SettingDefinitionList`, `SettingDefinitionRender`
- `src/settings/SettingsTab.ts` (pre-migration) - every name, description, guard and side effect being migrated

**Key Design Decisions**:

- **ADR-1**: Pure definition builder (`definitions.ts`) + thin `SettingsTab` adapter — tests assert on the definition array, not rendered DOM.
- **ADR-2**: One write path — `setControlValue` → pure `applySettingValue` → `plugin.saveSettings()` → after-write hook (Enable → start/stop + `update()`).
- **ADR-3**: Header, connection, IDE status, auth token are `render` rows that own subscriptions/timers and always return a cleanup function.
- **ADR-6**: Location folders / Tag filters are `list` groups; every mutation saves and calls `update()` (definitions are built once — forum #117735).
- **ADR-7**: 橋 icon = path outline extracted once from Noto Sans JP (OFL), registered with `addIcon` before `addSettingTab`.

**Implementation Context**:

```bash
# Testing
npm test                          # vitest unit tests
npx vitest run <file>             # scoped run (skips typecheck — always finish with npm run build)

# Quality
npm run lint                      # eslint src/ manifest.json && stylelint styles.css
npm run build                     # tsc -noEmit -skipLibCheck && esbuild production (the real type gate)

# Manual QA
HASHI_DEPLOY_VAULT=1 npm run build   # deploy into test/Hashi/.obsidian/plugins/miyo-tomo-hashi
bash test/Hashi/reset-vault.sh       # restore vault content
```

---

## Implementation Phases

Each phase is defined in a separate file. Tasks follow red-green-refactor: **Prime** (understand context), **Test** (red), **Implement** (green), **Validate** (refactor + verify).

> **Tracking Principle**: Track logical units that produce verifiable outcomes. The TDD cycle is the method, not separate tracked items.

- [x] [Phase 1: Pure foundations](phase-1.md)
- [x] [Phase 2: Render rows and lists](phase-2.md)
- [x] [Phase 3: Definition tree and tab cut-over](phase-3.md)
- [ ] [Phase 4: Documentation and release validation](phase-4.md)

Dependencies: Phase 1 → Phase 2 → Phase 3 → Phase 4. Phase 3 is the cut-over: until T3.2 lands, the old imperative tab stays wired and working.

---

## Plan Verification

Before this plan is ready for implementation, verify:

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

### PRD acceptance criteria → task

| PRD AC | Task |
|---|---|
| F1 AC1, AC2, AC3 | T2.1 (row), T3.1 (placement + flags), T4.2 (QA: repeated open/switch/close) |
| F2 AC1, AC2 | T1.3 (glyph + registration), T3.2 (icon wiring), T4.2 (QA light/dark, disabled) |
| F3 AC1, AC2, AC3 | T3.1 |
| F4 AC1, AC2, AC3 | T1.2 (apply), T3.2 (get/setControlValue) |
| F4 AC4, AC5, AC6 | T1.2 (validators, allow-lists), T3.1 (validate hookups, dropdown options) |
| F4 AC7 | T3.1 (folder controls) |
| F5 AC1, AC2 | T2.1 |
| F5 AC3, AC4 | T2.2 (status row), T3.1 (Port disabled), T3.2 (after-write hook) |
| F5 AC5, AC6, AC7 | T2.2 (token row, cleanups), T2.1 (connection cleanup) |
| F6 AC1, AC2, AC3 | T3.1 (names, aliases), T2.3 (entry rows not searchable), T4.2 (QA search hits) |
| F7 AC1–AC6 | T2.3, T1.4 (tag prompt), T3.1 (name+desc row before each list) |
| F8 AC1, AC2 | T3.2 (manifest), T4.2 (QA/installer note) |
| F9 AC1, AC2 | T4.1 |
| F10 AC1, AC2 | T2.3 |

### SDD component → task

| Component | Task |
|---|---|
| `settingValues.ts` | T1.2 |
| `hashiIcon.ts` | T1.3 |
| `TextPromptModal.ts` | T1.4 |
| `rows.ts` | T2.1, T2.2 |
| `lists.ts` | T2.3 |
| `definitions.ts` | T3.1 |
| `SettingsTab.ts` (adapter) + `main.ts` + config | T3.2 |
| Obsidian mock | T1.1 |
| Styles | T3.3 |
| Docs | T4.1 |
