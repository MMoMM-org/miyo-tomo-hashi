---
title: "Phase 2: Render rows and lists"
status: completed
version: "1.0"
phase: 2
---

# Phase 2: Render rows and lists

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/Interface Specifications/Application Data Models]` — `RowDeps`, `SettingsRows`, `ListDeps`, `SettingsLists`
- `[ref: SDD/Implementation Examples/Render row with cleanup (connection)]`
- `[ref: SDD/Runtime View/Complex Logic]` — list mutation, index safety
- `[ref: SDD/Runtime View/Error Handling]`
- `[ref: SDD/Architecture Decisions; ADR-3, ADR-6]`
- `src/settings/SettingsTab.ts` lines 330-517 (connection block, IDE section, token buttons — copy, strings, behaviour)

**Key Decisions**:
- ADR-3: each render row subscribes/sets timers inside its callback and returns a cleanup function — block-bodied arrows only; IDE Status subscribes to `ideBridgeStore` (live).
- ADR-6: list entries are `searchable: false`; add/delete/reorder save and call `refresh()` (`tab.update()`); click-time indices, bounds-checked (T4.2 close-out: delete resolves the index to the rendered value, see SDD Complex Logic).

**Dependencies**:
- Phase 1 (mock surface T1.1; `SettingsPersistence` from T1.2; `TextPromptModal` from T1.4).

---

## Tasks

Delivers every piece of the tab that needs DOM, live state or user collections — as standalone, testable factories not yet wired into the tab.

- [x] **T2.1 Header and connection rows (`rows.ts`, part 1)** `[activity: frontend-ui]`

  1. Prime: `HeaderSection.ts`; header row needs a `name` — hide `setting.infoEl` so the plugin name is not shown twice; connection block `SettingsTab.ts:359-412`; `connectionStore`, `displayInstanceName`; `InstancePickerModal` `[ref: SDD/Implementation Examples/Render row with cleanup (connection)]`
  2. Test (RED):
     - header: renders `HeaderSection` into the row (name, version, author, Documentation, tagline, hanko) and returns `undefined` or a function; rendering twice into fresh rows yields one header each `[ref: PRD/F1 AC1, AC3]`
     - connection: desc shows "Disconnected" / "Attaching to X…" / "Reconnecting to X (attempt N)…" / "Connected to X" / "Connection error" for each `connectionStore` state, updating on `set` without re-render `[ref: PRD/F5 AC1]`; button reads Connect (opens `InstancePickerModal`) or Disconnect (calls `connection.disconnect()`); after several state changes (disconnected → attaching → connected) one click runs exactly one action — `onClick` registered once, action chosen from the state at click time `[ref: PRD/F5 AC2]`; the returned cleanup unsubscribes — a store change after cleanup touches nothing; repeated render/cleanup cycles leave zero subscribers `[ref: PRD/F5 AC7]`
  3. Implement: `src/settings/rows.ts` with `buildSettingsRows(deps)` returning `header` and `connection`; move `IdeBridgeController` here (re-export)
  4. Validate: scoped tests; `npm run build`; lint
  5. Success: header and live connection work as rows with leak-free teardown `[ref: SDD/Acceptance Criteria/Header and icon; Live controls]`

- [x] **T2.2 IDE status and auth-token rows (`rows.ts`, part 2)** `[activity: frontend-ui]`

  1. Prime: `SettingsTab.ts:423-517` (status strings, token span, Copy/Regenerate, ConfirmModal text, notices); `ideBridgeStore` `[ref: SDD/Architecture Decisions; ADR-3]`
  2. Test (RED):
     - ideStatus: desc shows "Stopped" / "Running on 127.0.0.1:{port} — {n} client(s)" / "Error: {reason}" and updates live on `ideBridgeStore` changes; cleanup unsubscribes `[ref: PRD/F5 AC3, AC7]`
     - authToken: shows `getToken()`; Copy success → "Copied!" then "Copy" after 1500 ms (fake timers); Copy failure → notice "Failed to copy to clipboard"; Copy button keeps `aria-live="polite"` `[ref: PRD/F5 AC5]`; Regenerate opens `ConfirmModal` with today's title/body; confirm → `regenerateToken()`, notice "IDE bridge token regenerated", `refresh()`; cancel → nothing `[ref: PRD/F5 AC6]`; cleanup clears a pending "Copied!" timer `[ref: PRD/F5 AC7]`
  3. Implement: extend `rows.ts` with `ideStatus` and `authToken`; keep the file ≤ ~250 LOC
  4. Validate: scoped tests; build; lint
  5. Success: Tomo context live rows match today's behaviour, now with live status and no leaked timers `[ref: SDD/Acceptance Criteria/Live controls]`

- [x] **T2.3 Location folders and tag filters lists (`lists.ts`)** `[activity: frontend-ui]` `[parallel: true]`

  1. Prime: `SettingDefinitionList` in `obsidian.d.ts` (emptyState, onDelete, onReorder, addItem); `LocationPicker`; old `addStringListSetting` and descriptions `SettingsTab.ts:605-644` `[ref: SDD/Runtime View/Complex Logic]`
  2. Test (RED):
     - each list is preceded (in `definitions.ts`, T3.1) by a searchable name+desc row; here: one `searchable: false` entry row per stored item in stored order, list without heading; `emptyState` texts "All folders are offered." / "All tags are offered." when empty `[ref: PRD/F7 AC1, AC2, AC6; F6 AC3]`
     - location add: `LocationPicker` opens without a limit; choosing a new folder appends + saves + `refresh()`; choosing the root (`""`) or a present folder changes nothing `[ref: PRD/F7 AC3]`
     - tag add: `TextPromptModal` submit appends the trimmed prefix + saves + `refresh()`; duplicates rejected via `isDuplicate` `[ref: PRD/F7 AC4]`
     - delete: removes exactly the entry at the passed index; an out-of-range index is ignored; two sequential deletes after `refresh()` remove the clicked entries `[ref: PRD/F7 AC5]`
     - reorder: moves the entry and saves; a one-entry list is unchanged `[ref: PRD/F10 AC1, AC2]`
     - async handlers are wrapped (`void`) — no `no-misused-promises` lint error, no eslint-disable
  3. Implement: `src/settings/lists.ts` with `buildSettingsLists(deps)`; lists without headings (the name+desc row before each list carries name, description and aliases — T3.1)
  4. Validate: scoped tests; build; lint
  5. Success: both collections are editable entry by entry with persistence on every change `[ref: SDD/Acceptance Criteria/Lists]`

- [x] **T2.4 Phase validation** `[activity: validate]`

  - `npm test`, `npm run build`, `npm run lint` green. Each render callback is block-bodied and has a test asserting its return is `undefined` or a function. Old tab still wired and unchanged.
