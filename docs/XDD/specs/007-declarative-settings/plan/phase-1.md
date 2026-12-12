---
title: "Phase 1: Pure foundations"
status: completed
version: "1.0"
phase: 1
---

# Phase 1: Pure foundations

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/Building Block View/Components]`
- `[ref: SDD/Interface Specifications/Application Data Models]` — `EditableKey`, `Validator`, `ApplyResult`, `applySettingValue`, `HASHI_ICON_ID`, `registerHashiIcon`
- `[ref: SDD/Implementation Examples/Write path with validation (traced)]`
- `[ref: SDD/Architecture Decisions; ADR-2, ADR-7, ADR-9]`
- `src/settings/SettingsTab.ts` lines 50-174, 222-227 (today's guard, allow-lists, trim, port rule)

**Key Decisions**:
- ADR-2: validation lives in pure validators reused by both `validate` (inline UX) and `applySettingValue` (guard).
- ADR-7: icon outline from Noto Sans JP (SIL OFL 1.1), extracted once; no font file is committed, only path data + attribution.
- ADR-9: the obsidian mock grows the declarative tab surface so later phases can test against it.

**Dependencies**:
- None. The old imperative tab stays wired and untouched in this phase; nothing here is imported by production code yet except where noted.

---

## Tasks

Establishes the pure, DOM-free building blocks and the test harness the rest of the migration composes.

- [x] **T1.1 Declarative tab surface in the Obsidian mock** `[activity: test-infrastructure]`

  1. Prime: `PluginSettingTab` / `SettingTab` members in `node_modules/obsidian/obsidian.d.ts` (getSettingDefinitions, getControlValue, setControlValue, update, refreshDomState, icon); current mock `test/__mocks__/obsidian.ts:444` `[ref: SDD/Architecture Decisions; ADR-9]`
  2. Test: a mock tab exposes `icon`, `update` and `refreshDomState` as spies; default `getControlValue(key)` reads `plugin.settings[key]`; default `setControlValue` writes it; `addIcon` is exported as a spy; existing suites still pass (the old tab's `display()` stays in the mock until T3.2)
  3. Implement: extend `PluginSettingTab` in `test/__mocks__/obsidian.ts`; add the `addIcon` export (spy); make `Setting.setName`/`setDesc` REPLACE their text (they append today, which would stack live-row updates) and expose `nameEl`/`descEl`/`infoEl`/`controlEl`; `addButton` already exists
  4. Validate: `npm test` green; `npm run build` green
  5. Success: later phases can construct a tab and assert on `getSettingDefinitions()` without rendering `[ref: SDD/Architecture Decisions; ADR-9]`

- [x] **T1.2 Setting value rules (`settingValues.ts`)** `[activity: domain-modeling]` `[parallel: true]`

  1. Prime: `isUnsafeVaultRelative`, `dropdownAllowed`, trim rules, port rule in `src/settings/SettingsTab.ts`; `PluginSettings`/`DEFAULT_SETTINGS` in `src/types/index.ts` `[ref: SDD/Interface Specifications/Application Data Models]`
  2. Test (RED):
     - `validateVaultPath`: accepts `""`, `Inbox`, `a/b`; rejects `/abs`, `\\abs`, `C:/x`, `../up`, `a/../b`, `a//b` with today's reasons `[ref: PRD/F4 AC4]`
     - `validatePort`: accepts 1024, 23027, 65535; rejects 0 (what the number control passes for unparseable input), 1023, 65536, 23026, 23027.5, NaN `[ref: PRD/F4 AC5]`
     - `applySettingValue`: accepted values land in the settings object; `containerComponent` and `suggestionsTemplateFolder` are trimmed; each enum key accepts exactly today's values and rejects any other `[ref: PRD/F4 AC6]`; unknown keys, wrong value types and non-editable keys (`chosenInstanceName`, `zoomLevel`, list keys) return `ok:false` and leave settings untouched; rejected path/port values leave the prior value `[ref: PRD/F4 AC1, AC4, AC5]`
  3. Implement: `src/settings/settingValues.ts` (why-comment header; `SettingsPersistence` moves here)
  4. Validate: scoped tests, then `npm run build`; lint clean
  5. Success: every accept and reject path of today's handlers has a test (Constitution L1 Testing) `[ref: SDD/Acceptance Criteria/Values]`

- [x] **T1.3 橋 sidebar icon (`hashiIcon.ts`)** `[activity: frontend-ui]` `[parallel: true]` — depends on T1.1 (`addIcon` mock export); parallel with T1.2/T1.4

  1. Prime: `addIcon` contract (inner SVG in a 0–100 viewBox, `currentColor`) in `obsidian.d.ts`; ADR-7 `[ref: SDD/Architecture Decisions; ADR-7]`
  2. Test (RED): `HASHI_ICON_SVG` is a non-empty `<path>`-only fragment using `fill="currentColor"` (or no hard-coded colour), contains no `<text>`, no `<script>`, no external reference; `registerHashiIcon(spy)` calls the spy once with `HASHI_ICON_ID` and the SVG `[ref: PRD/F2 AC1]`
  3. Implement:
     - Obtain Noto Sans JP (SIL OFL 1.1) into the session scratchpad (never into the repo); extract the U+6A4B glyph outline with a font tool (e.g. Python `fontTools` pen → SVG path), scaled/flipped into a 0–100 box with a small margin; round coordinates to keep the string short
     - If a download host is not on the egress allowlist, stop and ask the user to approve it (do not work around the proxy)
     - `src/settings/hashiIcon.ts`: `HASHI_ICON_ID = "miyo-tomo-hashi"`, `HASHI_ICON_SVG`, `registerHashiIcon(add = addIcon)`; file header names the source font, licence (OFL-1.1) and how the path was produced
  4. Validate: tests green; build; visual check of the SVG in the QA vault happens in T4.2
  5. Success: a self-contained, single-colour 橋 glyph that renders without any installed CJK font `[ref: PRD/F2 AC1]`

- [x] **T1.4 Text prompt modal (`TextPromptModal.ts`)** `[activity: frontend-ui]` `[parallel: true]`

  1. Prime: `ConfirmModal.ts` (modal idiom), `reference_obsidian_mock_cls_array_form` (use `cls: [...]`), `src/CLAUDE.md` (no `registerDomEvent` on Modal) `[ref: SDD/Architecture Decisions; ADR-6]`
  2. Test (RED): opens with title, placeholder and a single text input; Enter or the Add button submits the trimmed value to `onSubmit` and closes; an empty/whitespace value or a value the caller's `isDuplicate` reports shows an inline hint and does not submit; Escape/close submits nothing `[ref: PRD/F7 AC4]`
  3. Implement: `src/settings/TextPromptModal.ts` (sentence-case strings; listeners cleaned up in `onClose`)
  4. Validate: tests green; build; lint
  5. Success: tag prefixes can be entered with the same rules the list enforces `[ref: PRD/F7 AC4]`

- [x] **T1.5 Phase validation** `[activity: validate]`

  - `npm test`, `npm run build`, `npm run lint` all green. Old settings tab still renders unchanged (no production wiring changed). Every new file has a why-comment header.
