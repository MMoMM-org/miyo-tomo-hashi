---
title: "Hashi never overwrites what the user changed after Tomo read it"
status: approved
version: "1.0"
---

# Solution Design Document

## Validation Checklist

### CRITICAL GATES (Must Pass)

- [x] All required sections are complete
- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Architecture pattern is clearly stated with rationale
- [x] **All architecture decisions confirmed by user**
- [x] Every interface has specification

### QUALITY CHECKS (Should Pass)

- [x] All context sources are listed with relevance ratings
- [x] Project commands are discovered from actual project files
- [x] Constraints → Strategy → Design → Implementation path is logical
- [x] Every component in diagram has directory mapping
- [x] Error handling covers all error types
- [x] Quality requirements are specific and measurable
- [x] Component names consistent across diagrams
- [x] A developer could implement from this design
- [x] Implementation examples use actual schema column names (not pseudocode), verified against migration files
- [x] Complex queries include traced walkthroughs with example data showing how the logic evaluates

---

## Constraints

- CON-1 **Platform.** TypeScript Obsidian plugin, desktop-only (`manifest.json` `isDesktopOnly: true`). `vault.process` callbacks are synchronous, so anything computed inside them (hashes included) must be synchronous: `node:crypto`, already used in `src/actions/replaceSection.ts`.
- CON-2 **Wire versions stay.** Instruction wire `"5"` and suggestions wire `"4"` are extended in place (owner, 2026-12-27; Kokoro ADR-038 amendment). v3 and v4 sets behave exactly as today.
- CON-3 **Hashi writes the schema text.** Hashi's `src/schema/instructions.schema.json` and `suggestions-wire.schema.json` become Tomo's vendored copies byte-identical (Tomo SDD 052, Deployment §2). The text goes to Tomo before Hashi's release.
- CON-4 **The contract and the shared vectors decide.** Tomo SDD 052 v1.2 "Consumer contract (Hashi)" §1–8 and `tests/fixtures/052-guard-vectors/` define what is compared and how. Where this SDD and the vectors disagree, the vectors win.
- CON-5 **Privacy (Constitution L1/L2).** Messages, notices, console and run log carry note path, kind and field only: no values, no note text. Note text appears only in the local Instruction Fixer panel.
- CON-6 **Builds on PR #234.** Exact-line tracker rewrites and the central CRLF handling in `processResolved` (LF view for uniformly CRLF notes) must be on `main` before implementation starts.
- CON-7 **Performance (Constitution L1).** No blocking work on the UI thread beyond what one handler already does; extra reads are bounded by the notes that carry a pending expectation.

## Implementation Context

### Required Context Sources

#### Documentation Context

```yaml
- doc: docs/XDD/specs/009-v5-stale-write-guards/requirements.md
  relevance: CRITICAL
  why: "Approved PRD; every acceptance criterion traces to a component below"

- doc: Tomo docs/XDD/specs/052-v5-stale-write-guards/solution.md v1.2 (v1.2 lived only on the deleted 052 branch; Tomo `main` carries v1.3, a later revision)
  relevance: CRITICAL
  why: "Wire additions, canonical texts, consumer contract §1-8, ADR-3/4/6"

- doc: _inbox/from-tomo/2026-12-27_tomo-to-hashi_spec-052-contract-settled-and-vectors.md
  relevance: CRITICAL
  why: "Settled answers: dropped on every kind, definition of handled, new_section, Apply anyway without dependents"

- doc: Tomo tests/fixtures/052-guard-vectors/{texts,trackers,lines}.json
  relevance: CRITICAL
  why: "Shared vectors; copied into Hashi test/fixtures/052-guard-vectors/"

- doc: docs/instruction-executor.md, docs/run-log.md, docs/instruction-fixer.md, docs/hooks.md, docs/action-reference.md, docs/troubleshooting.md
  relevance: HIGH
  why: "User docs that describe outcomes; all gain the refusal and dropped behaviour (F8)"

- doc: docs/XDD/specs/006-instruction-editor/
  relevance: MEDIUM
  why: "Instruction Fixer design: edit gate, outcome source, re-run"
```

#### Code Context

```yaml
- file: src/schema/instructions.schema.json
  relevance: CRITICAL
  why: "v5 if/then (:9-15), per-kind defs with additionalProperties:false"
- file: src/schema/validator.ts
  relevance: CRITICAL
  why: "Ajv2020; findUnknownActionKind pre-scan (:57-72) is the template for the v5 message"
- file: src/schema/types.ts
  relevance: HIGH
  why: "ActionBase (:19-22), per-kind action types"
- file: src/actions/processResolved.ts (after #234)
  relevance: CRITICAL
  why: "Synchronous edit closure inside vault.process; Abort sentinel on outcome"
- file: src/actions/replaceSection.ts
  relevance: HIGH
  why: "Existing hash guard (:108-114), sectionSha256 (:128-131)"
- file: src/actions/{addRelationship,updateTracker,replaceBetweenMarkers,deleteSource,insertUnderMarker,editFrontmatter,linkToMoc}.ts
  relevance: CRITICAL
  why: "The guarded handlers and their locate / already-done steps"
- file: src/actions/markdownStructure.ts, blockInsert.ts, anchorResolver.ts
  relevance: HIGH
  why: "Heading, callout and block helpers used by new_section and the guards"
- file: src/executor/InstructionExecutor.ts
  relevance: CRITICAL
  why: "Run loop (:392-581), dependency cascade (:422-438), flush (:583-596), isFullyApplied (:799-805), Invocation (:65-67)"
- file: src/executor/planner.ts
  relevance: CRITICAL
  why: "KIND_ORDER (:39-57), computeRemaining, dependency edges, dangling ids"
- file: src/executor/state.ts
  relevance: HIGH
  why: "ActionOutcome (:26-31), RunCounts"
- file: src/executor/jsonAppliedWriter.ts
  relevance: HIGH
  why: "markActionsApplied (monotonic), markActionFields (whitelisted patch writer)"
- file: src/executor/fullApplyCleanup.ts
  relevance: HIGH
  why: "Trashes every tomo.sources path today (:47-116)"
- file: src/executor/runLog.ts
  relevance: HIGH
  why: "Row rendering, totals, retention only-after-failed (:147-148)"
- file: src/ui/instruction-fixer/{InstructionFixerView,renderFixerBody,outcomeSource,sections}.ts, cards/renderActionCard.ts
  relevance: CRITICAL
  why: "Fixer card, edit gate, re-run bridge, outcome parsing (:302-313)"
- file: src/ui/modalContent/{summaryView,progressView,previewView,shared}.ts, src/ui/statusBar.ts
  relevance: HIGH
  why: "Outcome display: stats line, banners, glyphs, status bar"
- file: src/ui/suggestions-view/tabs/DailyTab.ts, src/types/suggestions.ts
  relevance: HIGH
  why: "Tracker row (:187-208), DailyTrackerWire (:159-173)"
- file: src/ui/ConfirmModal.ts
  relevance: MEDIUM
  why: "Existing confirmation dialog reused for Apply anyway"
- file: src/main.ts
  relevance: MEDIUM
  why: "Executor ↔ modal ↔ Fixer wiring (:521-575, :713-719)"
```

#### External APIs

```yaml
- service: Obsidian Vault API (vault.process, vault.read, fileManager.processFrontMatter, renameFile, trashFile)
  doc: https://docs.obsidian.md/Reference/TypeScript+API/Vault
  relevance: HIGH
  why: "process is the atomic read-modify-write; renameFile resolves after links are rewritten (measured by Tomo on 1.15.0)"
```

### Implementation Boundaries

- **Must Preserve:** v3/v4 behaviour; the outcome kinds `applied | skipped-already | skipped-dependency | skipped-cancelled | failed`; the run-log table format (`LOG_FORMAT_VERSION` 1); monotonic `applied` flags; existing locate-failure texts; the execution modes (confirm, auto-run, silent).
- **Can Modify:** the guarded handlers; planner and executor loop; `fullApplyCleanup`; validator; Fixer and summary UI; the tracker row; `KIND_ORDER`'s location (moved, same order).
- **Must Not Touch:** `.githooks/`, `.github/workflows/`; Tomo's repo (handoff only); the order of `KIND_ORDER`.

### External Interfaces

#### System Context Diagram

```mermaid
graph TB
    Tomo[Tomo: builds sets with expectations] -->|instruction set JSON v5 + .md peer| Inbox[(Vault inbox)]
    Tomo -->|suggestions document v4 with current_value| Inbox
    User[Applier / Approver] --> Hashi
    Inbox --> Hashi[Hashi plugin]
    Hashi -->|reads and writes notes| Vault[(Vault notes)]
    Hashi -->|applied / dropped flags, replaced expectations| Inbox
    Hashi -->|run log .md| Inbox
    Hashi -.->|schema text, by handoff| Tomo
```

#### Interface Specifications

```yaml
inbound:
  - name: "Instruction set"
    type: Vault file (JSON + Markdown peer)
    format: instructions.schema.json, schema_version "3" | "4" | "5"
    authentication: none (local vault)
    data_flow: "Actions with expectations; Hashi writes applied, dropped and replaced expected_* back"
  - name: "Suggestions document"
    type: Vault file (JSON)
    format: suggestions-wire.schema.json "4"
    data_flow: "daily_updates[].trackers[].current_value shown in the Suggestions Editor"

outbound:
  - name: "Run log"
    type: Vault file (Markdown)
    format: docs/run-log.md, unchanged table; refusals are failed rows with the refusal reason
    criticality: MEDIUM
  - name: "Schema handoff"
    type: _outbox/for-tomo/ Markdown
    data_flow: "The final schema text before the release"
    criticality: HIGH

data:
  - name: "Vault"
    type: Obsidian Vault API
    data_flow: "Live note content read inside vault.process; delete_source reads uncached before trash"
```

### Cross-Component Boundaries

- **API Contracts:** the instruction wire and suggestions wire are shared with Tomo; changes are additive and fixed by the schema handoff.
- **Team Ownership:** Hashi owns the schema text, the guards and the decisions UI; Tomo owns building sets and recording expectations; Kokoro records ADR-038's amendment.
- **Shared Resources:** the inbox files of a set (JSON + `.md` peer) are written by both: Tomo creates, Hashi flags.
- **Breaking Change Policy:** none here: older Hashi refuses new sets as a whole (closed schemas), new Hashi refuses pre-update v5 sets with a rebuild message.

### Project Commands

```bash
Install: npm ci
Dev:     npm run dev
Test:    npm test
Lint:    npm run lint
Build:   npm run build          # tsc -noEmit + esbuild production
QA vault: HASHI_DEPLOY_VAULT=1 npm run build; bash test/Hashi/reset-vault.sh
```

## Solution Strategy

- **Architecture Pattern:** extend Hashi's existing layered pipeline (schema → planner → executor → handlers → UI) with one shared guard layer. Handlers keep their control flow; the guard layer supplies the "observe, compare, re-expect" logic per guarded kind, and the executor carries expectations across a run.
- **Integration Approach:** additive fields on the wire; a structured marker on the existing `failed` outcome; a new invocation for a single action; the Fixer gains a refusal panel.
- **Justification:** the replace_section guard of 0.35.0 already proves the in-handler pattern. A single registry per guarded kind keeps the handler, the carry ledger and the Fixer reading the same place the same way, which is what the shared vectors test.
- **Key Decisions:** ADR-1 to ADR-9 below.

## Building Block View

### Components

```mermaid
graph LR
    Schema[SchemaGate] --> Planner
    Planner --> Executor
    Executor --> Ledger[ExpectationLedger]
    Executor --> Handlers[Guarded handlers]
    Handlers --> Guards[GuardRegistry]
    Ledger --> Guards
    Guards --> Canonical[CanonicalText]
    Executor --> Writer[SetWriter]
    Executor --> Cleanup[SourceCleanup]
    Executor --> Report[OutcomeReporting]
    Fixer[FixerDecision] --> Guards
    Fixer --> Writer
    Fixer --> Executor
    Editor[TrackerDisplay]
```

| Component | Responsibility (single) | PRD criteria owned |
|---|---|---|
| **SchemaGate** | Accept or refuse a set: v5 per-kind requirements, readable "rebuild" message, dropped+applied, forward `depends_on` | F7-AC1, F7-AC2, F7-AC3, F7-AC5 |
| **CanonicalText** | Canonical block, canonical body, SHA-256, link-target placeholder | F3-AC3, F4-AC3, F4-AC4 (via vectors) |
| **GuardRegistry** | Per guarded kind: locate the guarded place in content, observe its value, decide hold / refuse, build the refusal reason and the new expectation | F1-AC2, F1-AC3, F1-AC5, F2-AC5, F2-AC6, F2-AC7, F3-AC2, F4-AC2, F4-AC5, F6-AC7 |
| **Guarded handlers** | Carry out a change in contract order: locate → already done → guard → write | F1-AC1, F1-AC4, F2-AC4, F3-AC1, F4-AC1, F5-AC1, F5-AC4, F5-AC5, F5-AC6 |
| **ExpectationLedger** | Carry expectations over a run: re-expect after the set's own changes, rename rule, user edits stay conflicts | F5-AC7, F5-AC8, F5-AC9 |
| **Planner** | Order, remaining actions, dependency edges; excludes dropped; restricts to one action | F5-AC2, F5-AC3, F6-AC5 (never attempted), F6-AC6 |
| **Executor** | Run loop: cascade from refused / failed / dropped, handled definition, single-action invocation | F6-AC3 (single action), F6-AC9 |
| **SetWriter** | Persist `applied`, `dropped` and replaced expectations atomically per set file | (persistence for F5-AC7, F6-AC3, F6-AC5) |
| **SourceCleanup** | Full-apply clean-up keeps sources whose deletion was not applied | F4-AC6 |
| **OutcomeReporting** | Summary, progress, notice, status bar, run log: refusal counts and texts, run-log retention | F6-AC1 |
| **FixerDecision** | Refusal panel: live current text beside the proposal, Apply anyway with re-check, Drop | F6-AC2, F6-AC4, F6-AC8 |
| **TrackerDisplay** | Suggestions Editor `current → new`, unknown, absent | F2-AC1, F2-AC2, F2-AC3 |
| **Docs & release** | User docs, changelog, schema handoff | F7-AC4, F8-AC1, F8-AC2 |

### Directory Map

**Component**: SchemaGate
```
src/schema/
├── instructions.schema.json      # MODIFY: v5 if/then per kind, new fields, dropped, depends_on on 4 kinds
├── suggestions-wire.schema.json  # MODIFY: trackers[].current_value string|null
├── types.ts                      # MODIFY: ActionBase.dropped, new fields per kind
├── kindOrder.ts                  # NEW: KIND_ORDER moved from planner.ts, shared with validator
├── semanticChecks.ts             # NEW: dropped+applied, forward depends_on, missing v5 field
└── validator.ts                  # MODIFY: call the v5 pre-scan in formatErrors, semantic checks after Ajv
```

**Component**: CanonicalText, GuardRegistry
```
src/actions/guards/
├── canonical.ts                  # NEW: sha256Hex, canonicalBlock, canonicalBody, normalizeLinkTargets
├── expectations.ts               # NEW: EXPECTATIONS registry (observe / holds / patch per kind)
├── locators.ts                   # NEW: locateMarkerLine, locateTracker, locateMarkerBlock (moved out of handlers); the expected_absent_marker check reuses locateMarkerLine
└── refusal.ts                    # NEW: refusalReason / parseRefusalReason
```

**Component**: Guarded handlers
```
src/actions/
├── addRelationship.ts            # MODIFY: use locateMarkerLine + guard
├── updateTracker.ts              # MODIFY: use locateTracker + guard (non-checkbox)
├── replaceBetweenMarkers.ts      # MODIFY: guard on block hash
├── replaceSection.ts             # MODIFY: already-done before compare; refusal text; canonical.ts hash
├── deleteSource.ts               # MODIFY: uncached read + body hash for .md
├── insertUnderMarker.ts          # MODIFY: expected_absent_marker after block-present check
├── editFrontmatter.ts            # MODIFY: refusalReason instead of "expected X, found Y"
├── linkToMoc.ts                  # MODIFY: new_section
└── sectionPlacement.ts           # NEW: findHeadingSection, entry position under a heading (new_section)
```

**Component**: ExpectationLedger, Planner, Executor, SetWriter, SourceCleanup
```
src/executor/
├── expectationLedger.ts          # NEW: build, snapshot, reconcile, patches
├── planner.ts                    # MODIFY: skip dropped, droppedKeys, droppedRecords(), only: actionId
├── InstructionExecutor.ts        # MODIFY: ledger hooks, dropped seeding, droppedRooted, handled, single-action
├── state.ts                      # MODIFY: failed.refusal?, isRefusal(), countRefusals(), splitFailures() (UI failed = failed − refused, clamped)
├── runEndNotice.ts               # NEW: run-end notice text (refusal count, one-refusal variant, clean-up note)
├── jsonAppliedWriter.ts          # MODIFY: patches with markActionsApplied; markActionDropped
├── fullApplyCleanup.ts           # MODIFY: withheldSources param + withheldDeletionSources
├── handled.ts                    # NEW: isHandled, isWithheldByDrop, unsatisfiedDependencies (contract §4)
└── runLog.ts                     # MODIFY: retention keeps logs with refusals; top-level `refused`; `single_action` on Apply anyway logs
```

**Component**: OutcomeReporting, FixerDecision, TrackerDisplay
```
src/ui/
├── modalContent/summaryView.ts   # MODIFY: refused count, hint line, one line per refusal (id kind — path · field), Fixer button for refusals
├── modalContent/progressView.ts  # MODIFY: polite "N refused" banner, is-refused rows
├── modalContent/previewView.ts   # MODIFY: dropped rows, banner "N remaining · M dropped, not attempted"
├── modalContent/shared.ts        # MODIFY: GLYPH_REFUSED ⚠ (isRefusal lives in executor/state.ts)
├── statusBar.ts                  # MODIFY: is-attention for refusals
├── instruction-fixer/
│   ├── refusalPanel.ts           # NEW: side-by-side panel, Apply anyway, Drop; Drop-only variant
│   ├── refusalDecisions.ts       # NEW: Apply anyway and Drop flows (FixerDecisionDeps, DecisionHost), reference checks after each await
│   ├── renderFixerBody.ts        # MODIFY: refusal card branch
│   ├── sections.ts               # MODIFY: badge "refused" / "dropped", "Dropped" section, withheldByDrop()
│   ├── fixerContract.ts          # MODIFY: FixerCardContext.refusal, .note, .withheldBy
│   ├── cards/renderActionCard.ts # MODIFY: refusal card, dropped and withheld-by-drop texts
│   ├── outcomeSource.ts          # MODIFY: parseRefusalReason on failed rows; overlay of single-action logs; EditGateResult "dropped"
│   └── InstructionFixerView.ts   # MODIFY: handleApplyAnyway, handleDrop
├── suggestions-view/tabs/DailyTab.ts  # MODIFY: current → new
src/types/suggestions.ts          # MODIFY: DailyTrackerWire.current_value
src/main.ts                       # MODIFY: wire executeAction and drop to the Fixer
styles.css                        # MODIFY: is-refused, refusal panel, is-attention
```

**Tests**
```
test/fixtures/052-guard-vectors/  # NEW: texts.json, trackers.json, lines.json copied from Tomo
test/unit/actions/guards/         # NEW: canonical (vectors), locators (vectors), expectations, refusal round trip
test/unit/actions/*.test.ts       # MODIFY: per guarded handler: hold, already done, refuse, CRLF
test/unit/executor/expectationLedger.test.ts  # NEW
test/unit/executor/*.test.ts      # MODIFY: dropped, cascade, cleanup, single action, two-run persistence
test/unit/schema/*.test.ts        # MODIFY: v5 rules, rebuild message, semantic checks, v3/v4 unchanged
test/unit/ui/**                   # MODIFY: summary counts, refusal panel, tracker row, privacy of texts
```

### Interface Specifications

#### Interface Documentation References

```yaml
interfaces:
  - name: "Instruction wire v5"
    doc: src/schema/instructions.schema.json
    relevance: CRITICAL
    sections: [$defs per action, top-level if/then]
    why: "Hashi writes the text; Tomo vendors it"
  - name: "Suggestions wire v4"
    doc: src/schema/suggestions-wire.schema.json
    relevance: HIGH
    sections: [daily_updates.trackers]
    why: "current_value"
  - name: "Run log"
    doc: docs/run-log.md
    relevance: MEDIUM
    sections: [Frontmatter, Refused changes, Retention]
    why: "Refusal rows and retention"
```

#### Data Storage Changes

No database. Two vault files change shape, additively:

```yaml
Instruction set JSON (per action; every field is schema-optional in "3" and "4", as
expected_section_sha256 already is; "required in v5" applies to "5" only, and the ledger tracks them only in "5"; a handler
guards whenever the field is present, which in "3" and "4" sets it never is):
  ADD add_relationship.expected_line: string, required in v5
  ADD update_tracker.expected_value: string, required in v5 when syntax != "checkbox"
  ADD replace_between_markers.expected_block_sha256: ^[0-9a-f]{64}$, required in v5
  ADD delete_source.expected_body_sha256: ^[0-9a-f]{64}$, required in v5 when source_path matches \.[mM][dD]$ (case-insensitive, Tomo 2026-12-28; the handler uses isMarkdown)
  ADD insert_under_marker.expected_absent_marker: string, optional
  ADD link_to_moc.new_section: string, optional
  ADD depends_on (array of action ids) on link_to_moc, add_relationship, insert_under_marker, edit_frontmatter: optional
  ADD dropped: const true on every action kind, optional, Hashi-written
  RULE dropped: true and applied: true never together (every schema_version)
  WRITE-BACK Hashi may replace expected_line, expected_value, expected_block_sha256,
             expected_body_sha256, expected_section_sha256 in place (ledger, Apply anyway)

Suggestions JSON (schema_version "4"):
  ADD daily_updates[].trackers[].current_value: string | null, optional
      "" = no value, null = unknown, absent = document from before the update
```

#### Internal API Changes

```yaml
Invocation (InstructionExecutor):
  existing: { kind: "single-file", sourcePath } | { kind: "batch", ... }
  + { kind: "single-action", sourcePath: string, actionId: string }
    behaviour: mode forced to silent; planner restricted to the action; every other
               pending record seeded as unsatisfied; returns the action's ActionOutcome

executor.executeAction(sourcePath, actionId): Promise<ActionOutcome>
  resolves, never rejects for these; answered before any run (no hook, log or write):
    run active      → { kind: "failed", reason: "Execution already in progress" } + the existing notice
    unknown id      → { kind: "failed", reason: "Action <id> not found in source" }
    dropped action  → { kind: "failed", reason: "Action <id> is dropped" }
    applied action  → { kind: "skipped-already" }
    set unusable    → { kind: "failed", reason: <validator or read message> }
  a `failed` outcome is a refusal only when it carries `refusal`; the Fixer branches on that marker

writer.markActionsApplied(vault, path, ids, patches?): Promise<string[]>
  + patches: ReadonlyMap<actionId, Partial<Action>> applied in the same processJSON;
    never patches an action that is already applied
  never sets applied on an action that is dropped on disk; returns the ids that carry
    applied: true after the write (file order); the executor ticks peer checkboxes only for these

executor.busy: boolean                      // true for the whole locked run, single-action included
executor deps.notify(msg, { sticky? })      // main.ts: Notice, timeout 0 when sticky
RunLogStartMeta.singleAction?: actionId     // written as top-level `single_action: <id>`
RunState.previewing.dropped?: ActionRecord[] // preview shows them, not counted as remaining

InstructionFixerViewDeps.decisions: FixerDecisionDeps
  readNote, patchAction (markActionFields), executeAction, dropAction (markActionDropped),
  docExists, runActive (executor.busy) — Apply anyway and Drop check runActive() right
  before their write, with no await in between

writer.markActionDropped(vault, path, actionId)
  sets dropped: true; refuses when the action is applied (returns false)
```

#### Application Data Models

```pseudocode
ENTITY: ActionOutcome (MODIFIED)    // src/executor/state.ts
  failed: { kind: "failed"; reason: string; + refusal?: Refusal }
  Refusal (NEW): { field: string; path: string }
  // run log and wire keep "failed"; the marker is rebuilt from the fixed reason text

ENTITY: ActionBase (MODIFIED)       // src/schema/types.ts
  id: string; applied?: boolean; + dropped?: true

ENTITY: ExpectationSpec (NEW)       // src/actions/guards/expectations.ts
  field: "expected_line" | "expected_value" | "expected_block_sha256"
       | "expected_body_sha256" | "expected_section_sha256"
  kind: the guarded action kind
  expected(action): string | undefined      // the action's expectation in compared form; undefined = unguarded (field absent, checkbox, non-Markdown source)
  path(action): string                       // the note the expectation is about
  observe(content, action): Observed | null  // null = locate failure
  holds(action, observed): boolean
  patch(observed): Partial<Action>           // the new expectation
  Observed: { text: string; value: string }  // text = region shown/compared for links; value = compared form (text or hash)

ENTITY: LedgerEntry (NEW)           // src/executor/expectationLedger.ts
  key: fileId::actionId; spec; path; action (current, carries the replaced expectation)
  BEHAVIORS:
    build(vault, sources, pendingRecords): ExpectationLedger   // v5 sets only (F7-AC3)
    current(ref): Action | undefined                   // the action as later steps must see it
    snapshot(ref, action): Promise<Map<key, Observed>> // entries that held before; never rejects
    reconcile(ref, action, outcome, snapshot): Promise<void>
        // replaces only when outcome is applied; retires the action's own entry on
        // applied or skipped-already; never rejects (a failure logs a path-free warning)
    patchesByFile(): Map<fileId, Map<actionId, Partial<Action>>>
    ref = { fileId, id }

ENTITY: RemainingPlan (MODIFIED)    // src/executor/planner.ts
  + droppedKeys: string[]   // fileId::id of dropped actions
  + deferredKeys: string[]  // single-action: every other pending record
```

#### Integration Points

```yaml
- from: Executor
  to: Guarded handlers
    - protocol: in-process call, Handler<A>
    - data_flow: "action + VaultFS; returns ActionOutcome (failed may carry refusal)"
- from: Executor
  to: ExpectationLedger
    - data_flow: "snapshot before handler (after before-hook), reconcile after handler (before after-hook)"
- from: FixerDecision
  to: SetWriter, Executor
    - data_flow: "markActionFields(patch from the shown text) then executeAction; markActionDropped"
- from: OutcomeReporting
  to: FixerDecision
    - data_flow: "run summary in memory, else run log rows parsed with parseRefusalReason"

Tomo (by handoff):
  - doc: _outbox/for-tomo/<date>_hashi-to-tomo_spec-052-schema-text.md
  - integration: "final schema text + the four interpretation points; Tomo vendors it after Hashi's release"
  - critical_data: [instructions.schema.json, suggestions-wire.schema.json]
```

### Implementation Examples

#### Example: one guarded handler in contract order

**Why this example**: every guarded handler follows this shape; the order decides F1-AC4 vs F1-AC2.

```typescript
// addRelationship inside processResolved (synchronous)
const loc = locateMarkerLine(content, action.marker);       // shared locator
if (!loc) return { kind: "failed", reason: `Marker not found: ${action.marker}` }; // unchanged text
if (loc.stripped === withoutTrailingWs(action.line)) return { kind: "skipped-already" };
const refusal = guard(action, { text: loc.stripped, value: loc.stripped.trimEnd() });
if (refusal) return refusal;                                 // failed + refusal marker, nothing written
return replaceLine(content, loc.index, action.line);
```

`guard` returns `null` for v3/v4 sets and when the expectation holds; otherwise
`{ kind: "failed", reason: refusalReason("add_relationship", "expected_line", path), refusal: { field, path } }`.

#### Example: the refusal reason and its round trip

```typescript
refusalReason("update_tracker", "expected_value", "Daily/2026-03-01.md")
// "update_tracker refused: expected_value in Daily/2026-03-01.md changed since Tomo read it — decide in the Instruction Fixer"
parseRefusalReason(thatText) // { field: "expected_value", path: "Daily/2026-03-01.md" }
parseRefusalReason("Marker not found: up::") // null  → not a refusal, no Apply anyway (F6-AC8)
```

#### Example: the set's own change (traced, ledger)

Set: `I01 move_note` renames `Old.md` to `Areas/New.md`. `I02 add_relationship` on `Topic.md`, marker `up::`, expects `up:: [[Old]] [[Home]]`.

| Step | `Topic.md` marker line | Ledger | Result |
|---|---|---|---|
| Snapshot before I01 | `up:: [[Old]] [[Home]]` | holds → kept in snapshot | – |
| I01 runs; Obsidian rewrites links | `up:: [[Areas/New\|Old]] [[Home]]` | – | applied |
| Reconcile after I01 | observed differs; I01 is a rename; `normalizeLinkTargets` of both is `up:: [[§]] [[§]]` | equal → expected becomes `up:: [[Areas/New\|Old]] [[Home]]`, patch recorded | – |
| I02 | compares with the replaced expectation | holds | applied |

Variant A: the user had added `[[Inbox]]` before the run. The snapshot does not hold, the entry is not replaced, and I02 is refused (F5-AC9).
Variant B: I01 is `update_tracker`, not a rename, on the same note, and the line changes. Replaced without the link-target test (F5-AC7).
Variant C: the line changed in text, not only in link targets, across a rename. Not replaced, I02 refused.

#### Example: who counts as handled (traced, clean-up)

| Action | State at run end | Handled? | Source deleted by clean-up? |
|---|---|---|---|
| I01 move_note | applied | yes | – |
| I02 update_tracker | refused | **no** → set not fully handled, no clean-up | – |
| I02 after Drop | dropped | yes | – |
| I03 delete_source `a.md` (depends on I01) | applied | yes | yes |
| I04 delete_source `b.md` (depends on I02) | skipped-dependency, rooted in dropped I02 | yes | **no**: not an applied deletion |

#### Test Examples as Interface Documentation

```typescript
describe("guards: delete_source", () => {
  it("deletes when only frontmatter and trailing whitespace changed", async () => { /* F4-AC3, F4-AC4 */ });
  it("keeps the source and returns a refusal when the body changed", async () => {
    const out = await deleteSource(action, vault);
    expect(out).toEqual({ kind: "failed", reason: refusalReason("delete_source", "expected_body_sha256", "Inbox/a.md"),
                          refusal: { field: "expected_body_sha256", path: "Inbox/a.md" } });
    expect(vault.exists("Inbox/a.md")).toBe(true);
  });
  it("deletes audio sources without a check", async () => { /* F4-AC5 */ });
});
```

## Runtime View

### Primary Flow

#### Primary Flow: apply a set with one collision

1. User runs the set; SchemaGate accepts it (v5 fields present, no forward `depends_on`).
2. Planner orders it by `KIND_ORDER`, skipping applied and dropped actions; dropped ids are seeded as unsatisfied.
3. Executor builds the ExpectationLedger from pending guarded actions.
4. Per action: dependency check → before-hook → ledger snapshot → handler (locate → done → guard → write) → ledger reconcile (replaces only after applied) → after-hook (not on failure).
5. The refused change returns `failed` + refusal; its dependents get `skipped-dependency`.
6. Flush: `applied` flags and ledger patches in one write per set file; peer checkboxes ticked.
7. OutcomeReporting shows `✓ 4 · ⚠ 1` and "1 refused — the note changed since Tomo read it. Decide in the Instruction Fixer."
8. The user opens the Fixer, sees both texts, chooses Apply anyway → confirm → `markActionFields(patch)` → `executeAction` → the card shows applied.

```mermaid
sequenceDiagram
    actor User
    participant Exec as Executor
    participant Led as ExpectationLedger
    participant H as Handler
    participant G as GuardRegistry
    participant W as SetWriter
    participant Fx as FixerDecision
    User->>Exec: run set
    loop each action
        Exec->>Led: snapshot(action)
        Exec->>H: handle(action)
        H->>G: observe + holds
        G-->>H: null or refusal
        H-->>Exec: outcome
        Exec->>Led: reconcile(action, snapshot)
    end
    Exec->>W: markActionsApplied(ids, patches)
    Exec-->>User: summary "1 refused"
    User->>Fx: open refused change
    Fx->>G: observe live content
    User->>Fx: Apply anyway, confirm
    Fx->>G: observe again
    Fx->>W: markActionFields(patch)
    Fx->>Exec: executeAction(id)
    Exec-->>Fx: applied | refused again
```

### Error Handling

| Situation | Behaviour |
|---|---|
| v5 set lacks a required field | Set refused whole: `/actions/N: <kind> lacks <field>. This set predates the guard update — have Tomo rebuild it` (F7-AC1) |
| `dropped` with `applied` | Set refused whole, schema/semantic error |
| `depends_on` on a later action | Set refused whole: `/actions/i: I05 depends on I09, which runs later` |
| Expectation does not hold | `failed` + refusal, fixed reason, nothing written; dependents skipped |
| Guarded place not found | `failed` with today's text, no refusal, no Apply anyway |
| Refused for `expected_absent_marker` | Panel shows the user's line beside the proposal; Drop only, no Apply anyway |
| `delete_source` read fails | `failed` (no refusal), source kept |
| Apply anyway: text changed again | Nothing written; the panel shows the new current text and "The note changed again — review the new text." |
| Apply anyway: own dependency pending | `skipped-dependency`; panel says "Run its dependencies first by applying the set" |
| Apply anyway / Drop while a run is active or the Fixer has unsaved edits | Buttons disabled with the reason as hint |
| Writer cannot patch (file changed shape, action applied meanwhile) | `markActionDropped` returns false; `markActionFields` throws on an unknown id or a malformed file and the Fixer catches it; an action applied meanwhile answers `skipped-already` from `executeAction`. In each case the Fixer reloads and shows the current state (T5.3) |
| Clean-up finds a source named by a deletion that was not applied | Kept, warning `source kept: deletion not applied: <path>` in the run log's Cleanup section (path only) |

### Complex Logic

```
ALGORITHM: ExpectationLedger.reconcile
INPUT: action A (outcome applied), snapshot S (entries that held before A)
OUTPUT: replaced expectations, patches

1. paths = touchedPaths(A)        // own target(s); for move_note, move_asset, create_moc: every ledger path
2. FOR each path in paths with ledger entries (excluding A's own entry):
     content = read(path) or MISSING
     FOR each entry e on path with e.key in S:
        obs = content == MISSING ? null : e.spec.observe(content, e.action)
        IF obs != null AND NOT e.spec.holds(e.action, obs):
           IF A.kind in {move_note, move_asset, create_moc}
              AND normalizeLinkTargets(S[e.key].text) != normalizeLinkTargets(obs.text): SKIP   // a real edit
           e.expected = obs.value; patches[e.file][e.actionId] = e.spec.patch(obs)
3. Entries for expected_absent_marker are never registered.
4. An entry whose note was missing at snapshot is not in S, so it is never replaced; its first
   comparison happens when its own action runs (a path created by the set is thus checked
   right after the creating action changed it).
```

## Deployment View

### Single Application Deployment

- **Environment:** the user's Obsidian desktop; no settings added.
- **Configuration:** none. Existing `executionMode`, clean-up and run-log retention settings keep their meaning; retention `only-after-failed` also keeps logs with refusals.
- **Dependencies:** none new (`node:crypto` is built in).
- **Performance:** see Quality Requirements.

### Multi-Component Coordination

- **Deployment Order:** (1) Hashi sends the schema text to Tomo by handoff; (2) Hashi implements, merges, releases (semantic-release, minor bump, `feat:`); (3) Hashi replies with the version; (4) Tomo vendors the schemas byte-identical and merges after Kokoro records the amendment; (5) the user applies waiting sets, updates Hashi, then Tomo.
- **Version Dependencies:** no runtime gate; Hashi ≤ 0.35.x refuses new sets (closed schemas).
- **Feature Flags:** none; guards apply to every v5 set.
- **Rollback Strategy:** reinstalling 0.35.x refuses new sets as a whole; no data is lost (sets stay in the inbox).
- **Data Migration Sequencing:** none; pre-update v5 sets are refused with the rebuild message.

## Cross-Cutting Concepts

### Pattern Documentation

```yaml
- pattern: replace_section expected_section_sha256 (0.35.0)
  relevance: CRITICAL
  why: "In-handler hash guard; generalised into the GuardRegistry"
- pattern: processResolved LF view (#234)
  relevance: HIGH
  why: "Handlers see LF for uniformly CRLF notes; guards observe the same view"
- pattern: async completes against retargeted state (memory)
  relevance: HIGH
  why: "Fixer Apply anyway / Drop must check the store by reference identity after every await"
- pattern: guard registry (NEW)
  relevance: HIGH
  why: "One observe/holds/patch per guarded kind, used by handler, ledger and Fixer"
```

### User Interface & UX

**Information Architecture:** decisions live only in the Instruction Fixer (ADR-7); the execution modal points there.

**Design System:** Obsidian CSS variables; existing classes `hashi-execution-modal-*`, `hashi-if-*`; new `is-refused`, `is-attention`, `hashi-if-refusal-*`. Sentence case, no i18n.

**Interaction Design:**
- Refusal card in the Fixer replaces the repair fields:

```
I07 · update_tracker                 [refused] [needs your decision]
Set mood in Daily/2026-03-01.md
Changed since Tomo read it — Daily/2026-03-01.md · mood
┌─ Current in note ─────────────┐ ┌─ Tomo proposes ─────────────┐
│ mood:: 4                      │ │ mood:: 7                    │
└───────────────────────────────┘ └─────────────────────────────┘
 Read just now  · Refresh        [Apply anyway]  [Drop]   → Open note
```

- Current text per kind: `add_relationship` the found marker line (also inside a callout); `update_tracker` the value or `(empty)`; `replace_between_markers` and `replace_section` the block (scrollable `<pre>`, `tabindex=0`); `delete_source` the source body, proposal `(delete this note)`; `insert_under_marker` the existing marker line, proposal the content.
- Narrow width: panels stacked, "Current in note" first.
- Apply anyway: secondary button with warning border, not `mod-cta`; `ConfirmModal` "Overwrite the current text in <note> with Tomo's proposal? Only this change is made. Changes that depend on it wait for the next run." The panel re-reads on confirm; a change shows the new text with a polite live region.
- Drop: secondary button, no confirmation, no undo (owner, 2026-12-27); card turns muted with "You dropped this change. It will not be attempted again."
- Disabled while this leaf runs ("A run is in progress") or saves ("Saving your repairs"), and while the Fixer has unsaved edits ("Save your repairs first"). A run started elsewhere does not disable the buttons; pressing them then writes nothing and says "A run is in progress — nothing was applied / dropped. Try again when it is done." Apply anyway is also disabled while the current text is loading, not found or unreadable (the pane says why).
- Apply anyway keeps the other cards' outcomes across its reload; when the clean-up removes the set after the last open change, the leaf shows "Applied. That was the last open change, so Hashi cleaned up this instruction set."
- A refusal the guard registry cannot show (today `edit_frontmatter`) gets a Drop-only panel: head line, "Tomo proposes" (`property: value` or `(remove this property)`), "The current value is not shown here", Drop; its repair fields stay.
- Fixer grouping: a dropped action is read-only in a last "Dropped" section; its badge "dropped" outranks "refused".
- Modal: stats `✓ 5 · ⊘ 2 · ✗ 1 · ⚠ 2 (3.2s)` (⚠ omitted at 0; ✗ counts failures that are not refusals), aria "5 applied, 2 skipped, 1 failed, 2 refused, 3.2 seconds"; hint line; one line per refusal `I07 update_tracker — <path> · <field>`; the Fixer button also for refusals, "Open instruction fixer (2 refused)". View errors stays for non-refusal failures. Progress: `aria-live="polite"` "N refused" banner; failures keep the assertive banner.
- Preview: dropped actions shown with `⊘ dropped`, not counted as remaining.
- Notice: `Hashi run complete — 5 applied, 1 failed, 2 refused — decide in the Instruction Fixer`; with exactly one refusal it names kind and note. Sticky (timeout 0) in silent mode when refusals > 0.
- Status bar: `is-attention` with tooltip "N changes need a decision"; `is-error` stays for failures. Both return to idle after the same 10 s.
- Tracker row: `7 → 6` (arrow `aria-hidden`, span `aria-label="Current value 7, new value 6"`), `current unknown → 6`, `(empty) → 6`, absent field = today's `6`.

```mermaid
stateDiagram-v2
    [*] --> Refused
    Refused --> Confirming: Apply anyway
    Confirming --> Refused: Cancel
    Confirming --> Applied: text unchanged
    Confirming --> Refused: text changed again (new text shown)
    Confirming --> Waiting: own dependency pending
    Refused --> Dropped: Drop
    Applied --> [*]
    Dropped --> [*]
```

### System-Wide Patterns

- **Security / privacy:** refusal texts are built only by `refusalReason`; a test asserts that notice, console, run log and reasons contain no expected or observed value and no note text.
- **Error Handling:** failures stay local to one action; set-level refusals only at SchemaGate.
- **Performance:** ledger reads only notes with pending expectations; nothing is read when a set has none (v3/v4 sets).
- **i18n/L10n:** none (English, sentence case).
- **Logging/Auditing:** run log rows unchanged in format; an optional top-level frontmatter field `refused` (the subset of `totals.failed` that are refusals, always written, `0` too) — not a `totals` key, so `log_format_version` stays 1 under Kokoro ADR-014; a single-action run (Apply anyway) also writes the optional top-level field `single_action: <id>`, and the Fixer lays such a log over the newest full run of the set instead of reading it alone; retention keeps refusal runs.

## Architecture Decisions

- [x] ADR-1 **Hashi writes the schema rules; SchemaGate adds a readable rebuild message and semantic checks.**
  - Rationale: Hashi's schema is the contract Tomo vendors (CON-3). Ajv's `oneOf` noise hides a missing v5 field; a pre-scan like `findUnknownActionKind` gives the user a cause. Forward `depends_on` cannot be expressed in JSON Schema (needs `KIND_ORDER`) and would silently pass a dependency.
  - Trade-offs: the "required field per kind" table exists twice (schema and pre-scan); a test diffs them.
  - User confirmed: yes (2026-12-27)
- [x] ADR-2 **A refusal is `failed` with a structured `refusal` marker; the UI counts refusals separately.**
  - Rationale: keeps the contract's wording, the run-log format and every exhaustive switch; the marker gives F6-AC8 a typed predicate instead of string matching. The run log carries it through the fixed reason, parsed back in one module with a round-trip test.
  - Trade-offs: a log row is told apart only by its reason text; builder and parser must stay together.
  - User confirmed: yes (2026-12-27)
- [x] ADR-3 **One GuardRegistry, reusing the handlers' locators; handlers keep the contract order.**
  - Rationale: handler, ledger and Fixer must agree on "first matching line"; one locator, tested against Tomo's vectors, guarantees it. "Already done" is handler-specific, so the check stays in the handler. `replace_section` is reordered to match.
  - Trade-offs: locators move out of four handlers; slightly larger diff.
  - User confirmed: yes (2026-12-27)
- [x] ADR-4 **ExpectationLedger in the executor around each handler; rename rule only for `move_note`/`move_asset`/`create_moc`; replaced expectations patched in place with the `applied` flags.**
  - Rationale: implements Tomo ADR-3; placing the reads after the before-hook and before the after-hook makes hook edits count as user edits, as the contract says. One atomic `processJSON` per set file keeps flags and expectations consistent. Amended 2026-12-28 (Tomo answer, owner accepted): `create_moc` calls `vault.rename`, so Obsidian may rewrite links after it too.
  - Trade-offs: two extra reads per touched guarded note per action; Tomo's tools see Hashi-written expectations (confirmed with Tomo in the schema handoff).
  - User confirmed: yes (2026-12-27)
- [x] ADR-5 **`dropped` is excluded by the planner, seeded as permanently unsatisfied, and counts as handled with its dependents; clean-up keeps sources whose deletion was not applied.**
  - Rationale: settled contract §4; without seeding, a dropped id would be neither dangling nor recorded and its dependents would run.
  - Trade-offs: `fullApplyCleanup` gains a parameter; sources of withheld deletions stay until the user removes them.
  - User confirmed: yes (2026-12-27)
- [x] ADR-6 **"Apply anyway" is a single-action invocation, silent, returning the outcome; the Fixer writes the shown text as the new expectation first.**
  - Rationale: the normal comparison then catches a change between showing and confirming (F6-AC4) with no second comparison path. Every other pending record is seeded unsatisfied, so dependents never run and the action's own pending dependencies skip it.
  - Trade-offs: a new Invocation variant and planner option.
  - User confirmed: yes (2026-12-27)
- [x] ADR-7 **Decisions live in the Instruction Fixer: side-by-side panel, Apply anyway with confirmation, Drop without confirmation and without undo.**
  - Rationale: Tomo ADR-6; the Fixer already edits a set's actions. No undo keeps the decision model to two states (owner). Amended 2026-12-28 (Tomo proposal, owner accepted): a refusal for `expected_absent_marker` offers Drop only; there is no shown text to accept, and a second marker line would break F1-AC3 and never be found (first match wins).
  - Trade-offs: an accidental Drop needs a manual edit of the set or a rebuild.
  - User confirmed: yes (2026-12-27)
- [x] ADR-8 **Synchronous SHA-256 (`node:crypto`) and one canonical-text module; `replace_section` reuses it.**
  - Rationale: CON-1; one implementation for block and body, tested with Tomo's 67 text vectors.
  - Trade-offs: desktop-only stays a hard requirement.
  - User confirmed: yes (2026-12-27)
- [x] ADR-9 **`new_section` per Tomo ADR-4:** heading at any level, text without `#`s, trimmed, `toLowerCase()`, first match; entry after the last list item directly below the heading, before any sub-heading or callout, else directly under it; "already done" only within that section; otherwise `## <text>`, blank line, entry, blank line at `anchor`/`placement`.
  - Rationale: one failed move costs one entry (F5-AC4/AC5).
  - Trade-offs: a new placement helper in Hashi; Hashi-only tests (ß, non-ASCII, footer callout).
  - User confirmed: yes (2026-12-27)

## Quality Requirements

- **Bundle size:** `build/main.js` ≤ 1030 KB minified (`test/unit/build-output.test.ts`; raised from 980 KB on 2026-12-28, owner decision, recorded in spec 002 CON-7).
- **Performance:** a set with no guarded actions makes 0 extra reads; a guarded action adds at most 2 reads per distinct note with a pending expectation that the action can touch. A 50-action set with 10 guarded notes finishes within the existing run time + 20 % in the unit-timed fake (not a gate, CON-7).
- **Usability:** every refusal names note, kind and where to decide in summary, notice and run log; panels keyboard reachable; glyphs `aria-hidden` with text labels; colour never the only cue.
- **Security / privacy:** 0 values or note text in messages and logs (privacy test over all guarded kinds).
- **Reliability:** 0 user edits overwritten across the handler tests; all 14 block, 53 body, 134 tracker and 32 find-line vectors pass; v3/v4 regression suite unchanged.

## Acceptance Criteria

**Relationship lines [PRD F1]**
- [ ] WHEN `add_relationship` runs on a v5 set and the first marker line, stripped and right-trimmed, equals `expected_line`, THE SYSTEM SHALL replace it (F1-AC1, F1-AC5)
- [ ] IF the line differs from `expected_line`, THEN THE SYSTEM SHALL write nothing and return `failed` with a refusal (F1-AC2)
- [ ] IF `insert_under_marker` carries `expected_absent_marker` and a marker line is found anywhere by the shared locator, THEN THE SYSTEM SHALL write nothing and refuse (F1-AC3)
- [ ] WHEN the line already equals the proposed line, THE SYSTEM SHALL return `skipped-already` before comparing (F1-AC4)

**Trackers [PRD F2]**
- [ ] WHEN a tracker carries `current_value` as a string, THE SYSTEM SHALL show `current → new`, with `(empty)` for `""` (F2-AC1)
- [ ] WHEN `current_value` is `null`, THE SYSTEM SHALL show `current unknown → new` (F2-AC2)
- [ ] WHEN `current_value` is absent, THE SYSTEM SHALL show the row as before (F2-AC3)
- [ ] WHEN `update_tracker` (non-checkbox) finds a value equal to `expected_value`, THE SYSTEM SHALL write the new value (F2-AC4, F2-AC6)
- [ ] IF the found value differs, THEN THE SYSTEM SHALL refuse; blank and unticked count as `""`, `0` and `false` as values (F2-AC5, F2-AC6)
- [ ] WHILE `syntax` is `checkbox`, THE SYSTEM SHALL tick or untick without a check (F2-AC7)

**Review blocks [PRD F3]**
- [ ] WHEN the canonical block between the markers hashes to `expected_block_sha256`, THE SYSTEM SHALL replace it and leave the rest of the note (F3-AC1, F3-AC3)
- [ ] IF it does not, THEN THE SYSTEM SHALL refuse that action only (F3-AC2)

**Sources [PRD F4]**
- [ ] WHEN `delete_source` of an `.md` path reads a body whose canonical hash equals `expected_body_sha256`, THE SYSTEM SHALL trash it (F4-AC1, F4-AC3, F4-AC4)
- [ ] IF the hash differs, THEN THE SYSTEM SHALL keep the source and refuse (F4-AC2)
- [ ] WHILE the path does not end in `.md` in any case (`isMarkdown`), THE SYSTEM SHALL trash without a check (F4-AC5)
- [ ] WHEN the full-apply clean-up runs, THE SYSTEM SHALL keep every `tomo.sources` path named by a `delete_source` that is not applied, and trash the others as before (F4-AC6)

**One collision, one change [PRD F5]**
- [ ] WHEN one action is refused, THE SYSTEM SHALL carry out every action that does not depend on it (F5-AC1)
- [ ] WHEN a dependency of `delete_source` is refused or failed, THE SYSTEM SHALL skip the deletion as `skipped-dependency` (F5-AC2)
- [ ] WHEN `move_note` or `create_moc` fails, THE SYSTEM SHALL skip every action that depends on it, derived or declared (F5-AC3)
- [ ] WHEN `link_to_moc` entries share a `new_section`, THE SYSTEM SHALL write the heading once with the entries in id order, and not at all when no entry is applied (F5-AC4, F5-AC5)
- [ ] WHEN a heading matching `new_section` exists at any level in any case, THE SYSTEM SHALL insert into that section and check "already done" only there (F5-AC6)
- [ ] WHEN an earlier action of the same set changes a guarded place that held before, THE SYSTEM SHALL replace the expectation with the value found after and persist it (F5-AC7)
- [ ] WHILE the earlier action is `move_note`, `move_asset` or `create_moc`, THE SYSTEM SHALL replace only when the texts are equal after `normalizeLinkTargets` (F5-AC8)
- [ ] IF the expectation did not hold before the earlier action, or a hook changed it, THEN THE SYSTEM SHALL keep the original expectation (F5-AC9)

**Decisions [PRD F6]**
- [ ] WHEN a run ends with refusals, THE SYSTEM SHALL show the refusal count and the Fixer pointer in summary, notice (sticky in silent mode) and run log (F6-AC1)
- [ ] WHEN a refused action is opened in the Fixer, THE SYSTEM SHALL read the note live and show current text and proposal side by side (F6-AC2)
- [ ] WHEN the user confirms Apply anyway, THE SYSTEM SHALL write the shown text as the new expectation and run only that action (F6-AC3)
- [ ] IF the note changed after it was shown, THEN THE SYSTEM SHALL write nothing and show the new text (F6-AC4)
- [ ] WHEN the user drops an action, THE SYSTEM SHALL write `dropped: true`, never attempt it again and skip its dependents (F6-AC5)
- [ ] WHEN a set runs again, THE SYSTEM SHALL skip applied and dropped actions and re-check undecided refusals (F6-AC6)
- [ ] THE SYSTEM SHALL build every refusal text from note path, kind and field only, also for `edit_frontmatter` (F6-AC7)
- [ ] IF a failure has no refusal marker, or the refusal is for `expected_absent_marker`, THEN THE SYSTEM SHALL not offer Apply anyway; Drop stays available for that refusal (F6-AC8)
- [ ] WHEN every action is applied, already done, dropped or withheld by a dropped dependency, THE SYSTEM SHALL treat the set as fully handled (F6-AC9)

**Change-over [PRD F7]**
- [ ] IF a v5 set lacks a field required for one of its actions, THEN THE SYSTEM SHALL refuse the whole set with the rebuild message (F7-AC1)
- [ ] THE SYSTEM SHALL keep every action definition closed (`additionalProperties: false`) so that older Hashi refuses new sets (F7-AC2)
- [ ] WHILE `schema_version` is `"3"` or `"4"`, THE SYSTEM SHALL run no guard and no ledger (F7-AC3)
- [ ] WHEN Hashi is released, THE SYSTEM SHALL ship release notes with the update order and the rebuild hint (F7-AC4)
- [ ] THE SYSTEM SHALL ship the schema text that was sent to Tomo, unchanged (F7-AC5)

**Documentation [PRD F8]**
- [ ] THE SYSTEM SHALL document protection, refusal and decision in the executor, run-log, Fixer, hooks, action-reference and troubleshooting pages (F8-AC1), including that audio files and attachments are not checked (F8-AC2)

## Risks and Technical Debt

### Known Technical Issues

- `replace_section` compares before "already done" today; reordered here.
- `edit_frontmatter` puts values into its reasons today; replaced here.
- `fullApplyCleanup` trashes every listed source regardless of which deletions applied; fixed here.
- Forward `depends_on` currently passes silently; refused here.
- Run-log retention `only-after-failed` would delete a refusal-only run's log, blinding the Fixer; fixed here.

### Technical Debt

- `InstructionExecutor.ts` is already large; the ledger lives in its own file and the executor only calls it.
- The v5 required-field table duplicates the schema's `if/then`; a test diffs them.

### Implementation Gotchas

- Seed dropped ids into `unsatisfiedIds`: they are neither dangling nor recorded, so nothing else would block their dependents.
- `delete_source` reads with `vault.read` (uncached), not the metadata cache, and outside `processResolved`, so `canonicalBody` must handle raw CRLF and FEFF itself.
- Do not reuse `nonBodyLineMask` for the canonical body: it accepts `--- ` as a fence.
- `expected_line` uses `trimEnd` semantics (NBSP, U+FEFF are whitespace); the body hash strips only `[ \t\r]`.
- The first marker line wins even inside frontmatter or a code block (vectors).
- `markActionsApplied` must also run for a file that has patches but no newly applied ids.
- Fixer: capture the store before every await and compare by reference after (memory: async completes against retargeted state).
- Two action-kind enumeration test sites (`schema/types.test.ts`, `actions/index.test.ts`) and the doc count sites when kinds' fields change.
- Silent mode has no modal: the notice is the only immediate signal, hence sticky.

## Glossary

### Domain Terms

| Term | Definition | Context |
|------|------------|---------|
| Set | A Tomo instruction set: JSON actions plus a Markdown peer | Input of every run |
| Expectation | What Tomo recorded about a place when the user approved: a line, a value or a hash | `expected_*` fields |
| Refusal | An action not carried out because its expectation does not hold | `failed` + refusal marker |
| Dropped | The user's decision to never carry out a refused action | `dropped: true` |
| Handled | applied, already done, dropped, or withheld by a dropped dependency | Clean-up gate |
| Set's own change | A change made by an earlier action of the same run | Ledger |

### Technical Terms

| Term | Definition | Context |
|------|------------|---------|
| Canonical block / body | The normalised text that is hashed (Tomo SDD 052 "Canonical texts") | CanonicalText |
| Link-target placeholder | The whole inside of `[[…]]`, `![[…]]`, `](…)` replaced by one token, alias included | Rename rule |
| LF view | `processResolved` hands handlers LF content for uniformly CRLF notes (#234) | Handlers, guards |
| KIND_ORDER | Hashi's fixed order of action kinds | Planner, forward `depends_on` |

### API/Interface Terms

| Term | Definition | Context |
|------|------------|---------|
| `expected_line` | Marker line without callout prefix and bullet, right-trimmed | add_relationship |
| `expected_value` | Trimmed tracker value, `""` = none | update_tracker |
| `expected_block_sha256` | SHA-256 of the canonical block | replace_between_markers |
| `expected_body_sha256` | SHA-256 of the canonical body | delete_source |
| `expected_absent_marker` | No marker line may exist | insert_under_marker |
| `new_section` | Heading to create or extend | link_to_moc |
| `current_value` | Tracker value at proposal; `null` unknown | Suggestions wire |
| single-action invocation | Executor run restricted to one action | Apply anyway |
