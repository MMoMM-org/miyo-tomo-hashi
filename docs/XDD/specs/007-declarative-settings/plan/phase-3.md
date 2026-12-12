---
title: "Phase 3: Definition tree and tab cut-over"
status: completed
version: "1.0"
phase: 3
---

# Phase 3: Definition tree and tab cut-over

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/Implementation Examples/Definition tree (order, groups, flags)]`
- `[ref: SDD/Implementation Examples/Write path with validation (traced)]`
- `[ref: SDD/Building Block View/Directory Map]`
- `[ref: SDD/Interface Specifications/Internal API Changes]` — removed and kept exports
- `[ref: SDD/User Interface & UX]` — information architecture, header styling
- `[ref: SDD/Architecture Decisions; ADR-1, ADR-2, ADR-4, ADR-5, ADR-8]`
- PRD Feature 6 AC2 — alias list

**Key Decisions**:
- ADR-1: `buildSettingDefinitions(deps)` is pure; the tab only wires hooks.
- ADR-2: `setControlValue` → `applySettingValue` → `plugin.saveSettings()` → after-write hook.
- ADR-4: Port = `number` control, `validate: validatePort`, `disabled: () => ideBridge.isRunning()`.
- ADR-5: three `folder` controls; `FolderSuggest.ts` deleted.
- ADR-8: `minAppVersion` 1.14.4, `obsidian` 1.14.4, eslint override removed — in the same commit that deletes `display()` (otherwise `require-display` / `no-unsupported-api` fire).

**Dependencies**:
- Phase 2 (rows, lists), Phase 1 (values, icon, mock).

---

## Tasks

Assembles the definition tree, swaps the imperative tab for the declarative adapter, and retires the code and tests it replaces.

- [x] **T3.1 Definition tree (`definitions.ts`)** `[activity: frontend-ui]`

  1. Prime: SDD definition-tree example; every name/description/option label in the old `SettingsTab.ts`; PRD F6 AC2 aliases `[ref: SDD/Implementation Examples/Definition tree]`
  2. Test (RED):
     - item 0 is the header render row, outside any group, `searchable: false` `[ref: PRD/F1 AC1, AC2]`
     - group headings exactly "Tomo chat", "Tomo context", "Instruction executor", "Suggestions editor" in order, none containing "settings"; then, per collection, a headingless group with one searchable name+desc row ("Location folders" / "Tag filters", today's description minus "one per line", aliases) directly followed by its list `[ref: PRD/F3 AC1, AC2; F6 AC1; F7 AC1]`
     - per group: item names, descriptions and order equal today's (table-driven against a fixture copied from the old tab), no unheaded rows after the header `[ref: PRD/F3 AC2, AC3]`
     - control types and keys: text `containerComponent`; toggle `ideBridgeEnabled`; number `ideBridgePort` (min 1024, max 65535, step 1, `validate`, `disabled` follows `isBridgeRunning`); folder `tomoInboxFolder` / `hooksDir` (with `validateVaultPath`) and `suggestionsTemplateFolder` (no validate); dropdowns with today's options and labels; toggles `cleanupAfterFullApply`, `debugLogging` `[ref: PRD/F4 AC4-AC7; F5 AC4]`
     - every control and live row has a name; aliases from PRD F6 AC2 present on the right items `[ref: PRD/F6 AC1, AC2]`
     - `getSettingDefinitions` does no I/O (deps are pure fakes; no vault calls)
     - key typing: definitions typed `SettingDefinitionItem<EditableKey>` so a mistyped key fails tsc
  3. Implement: `src/settings/definitions.ts`
  4. Validate: scoped tests; build; lint; check the `hashi-text-prompt-*` classes from T1.4 (style in T3.3 or drop if unused); manually review every declarative `name`/`heading` for sentence case (the lint rule does not check them)
  5. Success: the full layout contract is encoded and tested as data `[ref: SDD/Acceptance Criteria/Layout and search]`

- [x] **T3.2 Declarative `SettingsTab` cut-over** `[activity: frontend-ui]`

  1. Prime: SDD write-path trace; `main.ts:273` (addSettingTab), status-bar "Go to settings" (`main.ts:333-342`); token-persistence test `[ref: SDD/Architecture Decisions; ADR-1, ADR-2, ADR-8]`
  2. Test (RED):
     - `getSettingDefinitions()` returns `buildSettingDefinitions` output wired to real rows/lists, rebuilt on EVERY call (lists snapshot their entries at call time): after a list mutation + `update()`, `getSettingDefinitions()` shows the new entries
     - wiring: `RowDeps.refresh` and `ListDeps.refresh` = `() => this.update()`; `notice` = `(m) => new Notice(m)`; `ListDeps.persistence` reads `plugin.settings` live (same object the plugin saves)
     - `getControlValue(key)` returns the stored value (fresh install → `DEFAULT_SETTINGS` values) `[ref: PRD/F4 AC1, AC2]`
     - `setControlValue`: accepted → settings updated + `plugin.saveSettings()` called once `[ref: PRD/F4 AC3]`; rejected (unsafe path, bad port, bad enum) → no save, value unchanged `[ref: PRD/F4 AC4-AC6]`
     - `ideBridgeEnabled` true/false → save, then `start()`/`stop()`, then `update()` (not `refreshDomState()` — the token row must re-render; a first `start()` creates the token) `[ref: PRD/F5 AC3]`
     - `icon === HASHI_ICON_ID`; `main.ts` onload calls `registerHashiIcon` before `addSettingTab` `[ref: PRD/F2 AC1]`
     - the class has no `display()`/`hide()` override; constructor signature unchanged (`main.test.ts` still passes)
     - `token-persistence.test.ts` drives port + enable through `SettingsTab.setControlValue` (it never tested regenerate) and imports `SettingsPersistence` from `settingValues.ts`; token still survives
  3. Implement:
     - Phase 2 drift carry-overs: `lists.ts` log prefix → `[hashi] …` (repo convention); `rows.ts` header comment: render callbacks return a cleanup function when they subscribe/set timers (header returns `undefined`)
     - rewrite `src/settings/SettingsTab.ts` as the thin adapter; remove its duplicate `SettingsPersistence` (canonical copy lives in `settingValues.ts` since T1.2); delete `display()`, `hide()`, handler factories, `bindPortInput`, test seams
     - `src/main.ts`: `registerHashiIcon()` before `addSettingTab`
     - delete `src/settings/FolderSuggest.ts`; update comments citing it in `LocationPicker.ts`, `FuzzyFieldPicker.ts`, `test/unit/ui/suggestions-view/pickers/LocationPicker.test.ts:3`, `test/__mocks__/obsidian.ts` (~:195, :361, :597; drop the `AbstractInputSuggest` mock if unused); reword the `display()` comment at `src/ide-bridge/IdeBridge.ts:240`
     - tests: rewrite `test/unit/ui/settings/SettingsTab.test.ts` for the adapter; move the InstancePickerModal block unchanged into `test/unit/ui/settings/InstancePickerModal.test.ts`; delete `SettingsTab.folderSuggest.test.ts` and `FolderSuggest.test.ts`; update `token-persistence.test.ts`; drop `display()` from the mock if nothing uses it
     - config (same commit): `manifest.json` `minAppVersion` "1.14.4"; `package.json` peerDependency `obsidian` ">=1.5.0" → ">=1.14.4" (it is a peer, not a devDependency; lockfile already resolves 1.14.4 — sync the lock root entry, verify no other lock change); `eslint.config.mts` remove the `prefer-setting-definitions: "off"` block and its comment
  4. Validate: `npm test`, `npm run build`, `npm run lint` green with zero `obsidianmd/settings-tab/*` warnings
  5. Success: Hashi's settings are declarative-only and behave as before `[ref: SDD/Acceptance Criteria/Values; Version and docs]`; `[ref: PRD/F8 AC1]`

- [x] **T3.3 Header styling inside the render row** `[activity: frontend-ui]`

  1. Prime: `styles.css:19-97` (connection + header rules); SDD UI section `[ref: SDD/User Interface & UX]`
  2. Test (RED): CSS guard test (pattern of `styles-tomo-doc-checklist.test.ts`): header rules are scoped under the row class added by the header render callback; the obsolete `.hashi-settings-connection` padding rule is gone
  3. Implement: scope `.hashi-settings-header` / `.hashi-header-*` rules to the render row (hide the row's info area so the required `name` is not shown twice, collapse the empty `controlEl` of the header row, keep flex layout and 72×72 hanko); remove dead connection/token-row CSS that no longer matches any element
  4. Validate: tests; `npm run lint` (stylelint); visual check deferred to T4.2
  5. Success: header looks as before at the top of the tab `[ref: PRD/F1 AC1]`

- [x] **T3.4 Phase validation** `[activity: validate]`

  - Waiver check (T3.3): `git grep -n "hashi-settings-connection\|hashi-settings-status" HEAD -- src` returns nothing after T3.2.
  - `npm test`, `npm run build`, `npm run lint` green; `rg -n "display\(|FolderSuggest|buildSettingsHandlers|buildIdeBridgeHandlers|bindPortInput" src test` returns nothing relevant; every PRD F1–F8, F10 AC is covered by a test or a named T4.2 QA row.
