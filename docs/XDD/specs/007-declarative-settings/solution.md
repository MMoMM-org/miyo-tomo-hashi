---
title: "Declarative settings tab (Kokoro ADR-032)"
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
- [x] Implementation examples use actual schema column names (not pseudocode), verified against migration files — n/a (no database); examples use the real `PluginSettings` field names from `src/types/index.ts`
- [x] Complex queries include traced walkthroughs with example data showing how the logic evaluates

---

## Output Schema

### SDD Status Report

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| specId | string | Yes | Spec identifier (NNN-name format) |
| architecture | ArchitectureSummary | Yes | Architecture overview |
| sections | SectionStatus[] | Yes | Status of each SDD section |
| adrs | ADRStatus[] | Yes | Architecture decision statuses |
| validationPassed | number | Yes | Validation items passed |
| validationPending | number | Yes | Validation items pending |
| nextSteps | string[] | Yes | Recommended next actions |

### ArchitectureSummary

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| pattern | string | Yes | Selected architecture pattern |
| keyComponents | string[] | Yes | Main system components |
| externalIntegrations | string[] | No | External services integrated |

### SectionStatus

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| name | string | Yes | Section name |
| status | enum: `COMPLETE`, `NEEDS_DECISION`, `IN_PROGRESS`, `PENDING` | Yes | Current state |
| detail | string | No | What decision is needed or what's in progress |

### ADRStatus

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| id | string | Yes | ADR identifier (ADR-1, ADR-2, ...) |
| name | string | Yes | Decision name |
| choice | string | Yes | Selected option |
| confirmed | boolean | Yes | Whether user has confirmed |

---

## Constraints

- **CON-1 Platform API.** Obsidian's declarative settings API (`obsidian.d.ts` 1.14.4, the version in `package-lock.json`) decides row rendering, search indexing and teardown. Setting `name` is plain text; there is no button control; `render` rows must return `void` or a cleanup function.
- **CON-2 Minimum version.** `minAppVersion` 1.14.4 (PRD Feature 8; 1.13.0 is unusable because `action`/`addItem.action`/`group.search` changed shape in 1.13.1).
- **CON-3 Kokoro ADR-032** pins the shape: declarative only (no `display()`), brand header as first headingless `render` row with `searchable: false`, `SettingTab.icon` from an own SVG via `addIcon`, groups with sentence-case headings, lists for collections, `aliases`.
- **CON-4 MiYo Constitution.** No telemetry; vault-path validation keeps accept + reject tests (L1 Testing); files ≲ 300–500 LOC of dense logic (L2); each non-trivial file opens with a why-comment (L2); lint passes with zero errors (L2).
- **CON-5 Repo rules.** Strict TS with `noUncheckedIndexedAccess`; `obsidian` is mocked in tests (`test/__mocks__/obsidian.ts`); `SettingTab`/`Modal` have no `registerDomEvent` — listeners are cleaned up by hand; desktop only.
- **CON-6 No behaviour change** beyond what the PRD lists (Won't-have: token storage, sub-pages, new settings/defaults, Template folder guard).

## Implementation Context

### Required Context Sources

#### Documentation Context
```yaml
- doc: docs/XDD/specs/007-declarative-settings/requirements.md
  relevance: CRITICAL
  why: "PRD — 10 features, 37 acceptance criteria this design must satisfy"

- doc: _inbox/from-kokoro/2026-11-27_kokoro-to-hashi_declarative-settings-adr-032.md
  relevance: CRITICAL
  why: "Kokoro ADR-032 target shape (handoff copy; ADR itself lives in Kokoro global/decisions/)"

- doc: docs/configuration.md
  relevance: HIGH
  why: "User-facing settings reference — rewritten by this spec (PRD Feature 9)"

- doc: docs/suggestions-editor.md
  relevance: MEDIUM
  why: "Documents the three Suggestions editor settings (lines 177-188); list wording changes"

- url: https://raw.githubusercontent.com/obsidianmd/obsidian-developer-docs/main/en/Plugins/Guides/Migrate%20to%20declarative%20settings.md
  relevance: HIGH
  why: "Path A migration (declarative only), pitfalls: cheap getSettingDefinitions, render does not save, update() not display()"

- url: https://raw.githubusercontent.com/obsidianmd/obsidian-developer-docs/main/en/Plugins/User%20interface/Settings.md
  relevance: HIGH
  why: "Control types, visible/disabled, lists, render cleanup, style guide (sentence case, general first, no 'settings' in headings)"

- url: https://forum.obsidian.md/t/bug-settings-getsettingsdefinition-is-only-called-once/117735
  relevance: MEDIUM
  why: "getSettingDefinitions() runs at registration and on update() only — eagerly computed values go stale"
```

#### Code Context
```yaml
- file: src/settings/SettingsTab.ts
  relevance: CRITICAL
  why: "Current imperative tab (714 LOC) — every control, handler, guard and side effect being migrated"

- file: src/settings/HeaderSection.ts
  relevance: HIGH
  why: "Brand header renderer reused unchanged inside the first render row"

- file: src/settings/FolderSuggest.ts
  relevance: MEDIUM
  why: "Replaced by the built-in `folder` control; deleted"

- file: src/settings/InstancePickerModal.ts
  relevance: MEDIUM
  why: "Opened by the Connect button in the connection row; unchanged"

- file: src/ui/suggestions-view/pickers/LocationPicker.ts
  relevance: MEDIUM
  why: "Folder FuzzySuggestModal reused as the add-entry picker for the Location folders list"

- file: src/ui/ConfirmModal.ts
  relevance: MEDIUM
  why: "Regenerate-token confirmation; unchanged"

- file: src/types/index.ts
  relevance: HIGH
  why: "PluginSettings (lines 27-158) and DEFAULT_SETTINGS (160-183) — keys and defaults, unchanged"

- file: src/connection/settingsPersistence.ts
  relevance: HIGH
  why: "plugin.saveSettings() path (settings_version stamping) that setControlValue must keep using"

- file: src/connection/connectionStore.ts
  relevance: HIGH
  why: "Live connection state subscribed by the connection row"

- file: src/ide-bridge/ideBridgeStore.ts
  relevance: HIGH
  why: "Live IDE bridge state subscribed by the status row"

- file: src/main.ts
  relevance: HIGH
  why: "addSettingTab at :273 — addIcon registration goes before it"

- file: test/__mocks__/obsidian.ts
  relevance: HIGH
  why: "PluginSettingTab mock (:444) needs the declarative surface"

- file: test/unit/ui/settings/SettingsTab.test.ts
  relevance: HIGH
  why: "987-line DOM-based suite rewritten against the definitions array"

- file: eslint.config.mts
  relevance: MEDIUM
  why: ":51 turns obsidianmd/settings-tab/prefer-setting-definitions off — override removed"
```

#### External APIs (if applicable)
```yaml
- service: Obsidian Plugin API (declarative settings)
  doc: node_modules/obsidian/obsidian.d.ts (1.14.4)
  relevance: CRITICAL
  why: "getSettingDefinitions / getControlValue / setControlValue / update / refreshDomState / icon; SettingDefinitionItem union; folder, number, dropdown, toggle, text controls; group, list; render, empty rows"
```

### Implementation Boundaries

- **Must Preserve:**
  - Note — necessary copy changes (PRD F3 AC2 exceptions): row name "Connection" for the connection block; Port description "1024–65535, not 23026 (Kado). Locked while the bridge is running."; list descriptions without "one per line".
  - Every `PluginSettings` key, type and default (`src/types/index.ts`); no settings migration, `settings_version` stays 3.
  - Persistence through `plugin.saveSettings()` (keeps `settings_version` stamping).
  - Validation semantics: vault-path guard for `tomoInboxFolder` / `hooksDir`; port integer in [1024, 65535] and ≠ 23026; dropdown allow-lists; `containerComponent` and `suggestionsTemplateFolder` trimmed.
  - Side effects: Enable starts/stops the IDE bridge; Regenerate asks for confirmation, regenerates, notifies; Connect opens `InstancePickerModal`; Disconnect calls `connection.disconnect()`.
  - Setting names, descriptions, dropdown labels and section order (PRD Feature 3/4); exception: descriptions that say "one per line" change for the two lists.
  - `HeaderSection` output and `HeaderSection.test.ts`.
  - The status-bar popover's "Go to settings" (`openTabById(manifest.id)`).
- **Can Modify:** `SettingsTab.ts` (rewritten), the tab's tests, the `PluginSettingTab` mock, header CSS, `eslint.config.mts` override, `manifest.json` minAppVersion, `package.json` `obsidian` range, `docs/configuration.md`, `docs/suggestions-editor.md`, README/installation minimum version.
- **Must Not Touch:** IDE bridge token storage (`ideBridgeAuthToken` stays in data.json), `IdeBridge` server code (exception: the T4.2 close-out error-handling fix, see Error Handling and the Decisions Log 2026-12-11), connection layer, executor, suggestions-editor pickers' behaviour, settings keys without a control (`chosenInstanceName`, `zoomLevel`, `permanentDeleteWarningShown`).

### External Interfaces

#### System Context Diagram

```mermaid
graph TB
    User[Hashi user] -->|opens Settings, searches| Obsidian[Obsidian settings modal 1.14.4+]
    Obsidian -->|getSettingDefinitions / getControlValue / setControlValue| Tab[Hashi SettingsTab]
    Tab -->|saveSettings| Data[(plugin data.json)]
    Tab -->|subscribe| Stores[connectionStore / ideBridgeStore]
    Tab -->|start / stop / regenerateToken / getToken| Bridge[IdeBridge]
    Tab -->|connect / disconnect / picker| Conn[TomoConnection]
    Tab -->|getAllFolders| Vault[Vault API]
```

#### Interface Specifications

```yaml
# Inbound — Obsidian calls the tab
inbound:
  - name: "Declarative settings contract"
    type: In-process (Obsidian plugin API)
    format: TypeScript method calls
    authentication: none (in-process)
    doc: node_modules/obsidian/obsidian.d.ts (PluginSettingTab, SettingDefinitionItem)
    data_flow: "Obsidian reads the definition tree, renders rows, indexes names/desc/aliases for search, reads values by key, writes changed values by key"

# Outbound — none leave the process. No network, no new ports.
outbound: []

# Data — unchanged store
data:
  - name: "Plugin settings"
    type: Obsidian plugin data (data.json)
    connection: plugin.loadData / plugin.saveData via settingsPersistence.ts
    doc: src/types/index.ts PluginSettings
    data_flow: "read on load, written on every accepted setting change"
```

### Cross-Component Boundaries (if applicable)

Single repo, single plugin. No cross-repo contract changes: the MiYo-wide settings shape is Kokoro ADR-032 (already decided); Hashi only implements it. On completion the Kokoro handoff is closed with the release version (no Kokoro document change required by Hashi).

### Project Commands

```bash
# Discovered from package.json scripts
Install: npm ci
Dev:     npm run dev
Test:    npm test                 # vitest
Lint:    npm run lint             # eslint src/ manifest.json && stylelint styles.css
Build:   npm run build            # tsc -noEmit -skipLibCheck && esbuild production
Deploy to QA vault: HASHI_DEPLOY_VAULT=1 npm run build
Reset QA vault:     bash test/Hashi/reset-vault.sh
```

## Solution Strategy

- **Architecture pattern:** *pure definition builder + thin tab adapter.* A pure function turns the current settings and a small set of injected collaborators into the `SettingDefinitionItem[]` tree. The `SettingsTab` class only wires Obsidian's hooks (`getSettingDefinitions`, `getControlValue`, `setControlValue`, `icon`) to that builder, to a pure value-apply function, and to side-effect hooks. Live/custom rows (header, connection, IDE status, auth token) are `render` rows that own their subscriptions and return cleanup functions.
- **Integration approach:** Replace the imperative tab in place (same class name, same constructor, same `addSettingTab` call). Obsidian ≥ 1.14.4 renders the definitions; `display()` is deleted (ADR-032 Path A).
- **Justification:** Definitions are plain data + closures, so the 37 PRD criteria become unit tests on the returned array (no DOM rendering of the whole tab), which also replaces the 987-line DOM suite. Routing all writes through one pure apply function keeps today's validation and normalisation in one testable place (the reason for the existing `buildSettingsHandlers` factory, review M19).
- **Key decisions:** ADR-1 … ADR-9 below.

## Building Block View

### Components

```mermaid
graph LR
    Obs[Obsidian settings modal] --> Tab[SettingsTab<br/>adapter]
    Tab --> Defs[buildSettingDefinitions<br/>definitions.ts]
    Tab --> Values[applySettingValue + validators<br/>settingValues.ts]
    Defs --> Values
    Defs --> Rows[render rows<br/>rows.ts]
    Defs --> Lists[list groups<br/>lists.ts]
    Rows --> Header[HeaderSection]
    Rows --> Picker[InstancePickerModal]
    Rows --> Confirm[ConfirmModal]
    Lists --> Loc[LocationPicker]
    Lists --> Prompt[TextPromptModal]
    Main[main.ts onload] --> Icon[hashiIcon.ts<br/>addIcon]
    Main --> Tab
```

| Component | Single responsibility |
|---|---|
| `SettingsTab` (adapter) | Obsidian hook wiring: returns definitions, reads/writes values by key through `plugin.settings` + `saveSettings()`, runs per-key side effects after a write, sets `icon`, exposes `update()` to rows/lists. No markup, no validation logic. |
| `settingValues.ts` | Pure value rules: the set of editable keys, per-key normalisation (trim), per-key validation (path guard, port range, dropdown allow-list) as reusable validators, and `applySettingValue` which accepts/rejects a write. |
| `definitions.ts` | Pure layout: builds the definition tree (header row, four groups, item order, names, descriptions, aliases, control types, `validate`/`disabled` hookups) from injected collaborators. No DOM. |
| `rows.ts` | The four `render` rows that need DOM or live state: brand header, connection, IDE status, auth token. Each owns its subscriptions/timers and returns cleanup. |
| `lists.ts` | The two `list` groups: entries from settings, add (picker / prompt), delete, reorder; each mutation saves and calls `update()`. |
| `TextPromptModal` | Single-line text entry modal for adding a tag prefix (submit button + Cancel button; Escape/close also cancel). |
| `hashiIcon.ts` | The 橋 glyph SVG and its icon id; registration helper called from `onload`. |

Responsibility matrix (PRD feature → owning component): F1 header → `rows.ts` (placement by `definitions.ts`); F2 icon → `hashiIcon.ts`; F3 layout → `definitions.ts`; F4 values/defaults/checks → `settingValues.ts` (wired by `SettingsTab`); F5 live controls → `rows.ts` (Enable side effect: `SettingsTab` after-write hook); F6 search/aliases → `definitions.ts`; F7 lists → `lists.ts`; F8 min version → build config (manifest/package); F9 docs → `docs/`; F10 reorder → `lists.ts`.

### Directory Map

**Component**: Hashi plugin (single package)
```
.
├── manifest.json                          # MODIFY: minAppVersion 1.7.2 → 1.14.4
├── package.json                           # MODIFY: peerDependency obsidian ">=1.5.0" → ">=1.14.4" (stays a peer; lockfile already resolves 1.14.4)
├── eslint.config.mts                      # MODIFY: drop the prefer-setting-definitions "off" override
├── THIRD_PARTY_NOTICES.md                 # NEW: Noto Sans JP copyright + full SIL OFL 1.1 text for the 橋 glyph (ADR-7)
├── README.md                              # MODIFY: License section links THIRD_PARTY_NOTICES.md; minimum Obsidian 1.14.4 (T4.1)
├── styles.css                             # MODIFY: header styles scoped to the header render row; remove hashi-settings-connection padding rule
├── src/
│   ├── main.ts                            # MODIFY: registerHashiIcon() before addSettingTab
│   ├── ide-bridge/IdeBridge.ts            # MODIFY (T4.2 close-out): log a failed listen once per start; stop() from error → stopped
│   └── settings/
│       ├── SettingsTab.ts                 # REWRITE: thin declarative adapter (~120 LOC)
│       ├── definitions.ts                 # NEW: buildSettingDefinitions (pure layout)
│       ├── settingValues.ts               # NEW: validators + applySettingValue (pure)
│       ├── rows.ts                        # NEW: header / connection / IDE status / auth token render rows
│       ├── lists.ts                       # NEW: Location folders + Tag filters list groups
│       ├── TextPromptModal.ts             # NEW: single-line text prompt modal
│       ├── hashiIcon.ts                   # NEW: 橋 glyph SVG + registerHashiIcon()
│       ├── HeaderSection.ts               # UNCHANGED
│       ├── InstancePickerModal.ts         # UNCHANGED
│       └── FolderSuggest.ts               # DELETE (superseded by built-in folder control)
├── test/
│   ├── __mocks__/obsidian.ts              # MODIFY: declarative PluginSettingTab surface, addIcon spy
│   └── unit/
│       ├── mocks/obsidian-settings-tab.mock.test.ts  # NEW (T2.2): guard on the declarative mock surface (ADR-9)
│       ├── ide-bridge/IdeBridge.test.ts           # MODIFY (T4.2 close-out): failed-start logging and stop() regression tests
│       ├── settings/settingValues.test.ts         # NEW
│       ├── settings/definitions.test.ts           # NEW (layout, aliases, search flags, defaults)
│       ├── settings/rows.test.ts                  # NEW (render rows incl. cleanup)
│       ├── settings/lists.test.ts                 # NEW
│       ├── settings/TextPromptModal.test.ts       # NEW
│       ├── settings/hashiIcon.test.ts             # NEW
│       ├── ui/settings/SettingsTab.test.ts        # REWRITE (adapter: get/setControlValue, side effects, icon)
│       ├── ui/settings/SettingsTab.folderSuggest.test.ts  # DELETE
│       ├── ui/settings/FolderSuggest.test.ts      # DELETE
│       ├── ui/settings/InstancePickerModal.test.ts # NEW file: InstancePickerModal tests moved unchanged out of SettingsTab.test.ts
│       ├── styles-settings-header.test.ts         # NEW (T3.3): CSS guard for the header render row
│       └── ide-bridge/token-persistence.test.ts   # MODIFY: drive port + enable via SettingsTab.setControlValue instead of buildIdeBridgeHandlers; import SettingsPersistence from settingValues.ts
└── docs/
    ├── configuration.md                   # REWRITE (PRD Feature 9)
    ├── suggestions-editor.md              # MODIFY: list wording for location folders / tag filters
    └── installation.md, README.md         # MODIFY: minimum Obsidian 1.14.4
```

### Interface Specifications

#### Interface Documentation References

```yaml
interfaces:
  - name: "Obsidian declarative settings"
    doc: node_modules/obsidian/obsidian.d.ts
    relevance: CRITICAL
    sections: [PluginSettingTab, SettingTab, SettingDefinitionItem, SettingControl, SettingDefinitionList, SettingDefinitionRender]
    why: "The only inbound contract this spec implements"
```

#### Data Storage Changes

None. `PluginSettings` and `DEFAULT_SETTINGS` are unchanged; `suggestionsLocationFolders` / `suggestionsTagFilters` were already `string[]`, so list entries map 1:1 to stored items (PRD Feature 7 "carry over"). No `settings_version` bump.

#### Internal API Changes

```yaml
# Removed public exports of src/settings/SettingsTab.ts
removed:
  - buildSettingsHandlers, HandlerMap          # replaced by applySettingValue
  - buildIdeBridgeHandlers, IdeBridgeHandlerMap # replaced by after-write hook + token row
  - bindPortInput, PortInput                    # replaced by the number control
  - SettingsTab._getHandlersForTest / _getIdeBridgeHandlersForTest
  - SettingsTab.display()                       # Path A: declarative only

# Kept exports
kept:
  - SettingsTab (same constructor: app, plugin, connection, ideBridge?)
  - IdeBridgeController (start, stop, isRunning, regenerateToken, getToken) — moved to rows.ts, re-exported
  - SettingsPersistence { settings; saveSettings() } — moved to settingValues.ts
```

#### Application Data Models

```typescript
// settingValues.ts
/** Keys the settings tab may write. Everything else in PluginSettings is
 *  owned elsewhere (connection layer, chat view, one-shot flags). */
type EditableKey =
  | "containerComponent" | "ideBridgeEnabled" | "ideBridgePort"
  | "tomoInboxFolder" | "executionMode" | "runLogRetention"
  | "cleanupAfterFullApply" | "hooksDir" | "hooksPolicy" | "debugLogging"
  | "suggestionsTemplateFolder";
// (the two list keys are written by lists.ts directly, not through controls)

type Validator<V> = (value: V) => string | undefined;   // message = reject

type ApplyResult = { ok: true } | { ok: false; reason: string };

function validateVaultPath(v: string): string | undefined;       // "Invalid path (absolute path)" …
function validatePort(v: number): string | undefined;            // range / 23026 / non-integer
function applySettingValue(
  settings: PluginSettings, key: string, value: unknown,
): ApplyResult;   // unknown key, wrong type, failed validator, or enum outside allow-list → ok:false, settings untouched

// definitions.ts
interface DefinitionDeps {
  manifest: PluginManifest;
  isBridgeRunning: () => boolean;
  rows: SettingsRows;        // render callbacks from rows.ts
  lists: SettingsLists;      // list groups from lists.ts
}
function buildSettingDefinitions(deps: DefinitionDeps): SettingDefinitionItem<EditableKey>[];

// rows.ts
interface RowDeps {
  app: App;
  manifest: PluginManifest;
  connection: TomoConnection;
  ideBridge: IdeBridgeController;
  refresh: () => void;               // tab.update()
  notice: (msg: string) => void;     // injectable for tests
}
interface SettingsRows {
  header: SettingDefinitionRender["render"];
  connection: SettingDefinitionRender["render"];
  ideStatus: SettingDefinitionRender["render"];
  authToken: SettingDefinitionRender["render"];
}
function buildSettingsRows(deps: RowDeps): SettingsRows;

// lists.ts
interface ListDeps {
  app: App;
  persistence: SettingsPersistence;
  refresh: () => void;               // tab.update()
}
interface SettingsLists {
  locationFolders: () => SettingDefinitionList;   // built at definition time from current settings
  tagFilters: () => SettingDefinitionList;
}
function buildSettingsLists(deps: ListDeps): SettingsLists;

// hashiIcon.ts
const HASHI_ICON_ID = "miyo-tomo-hashi";
const HASHI_ICON_SVG: string;        // inner SVG for a 0 0 100 100 viewBox, fill="currentColor" stroke="none" (Obsidian strokes .svg-icon)
function registerHashiIcon(add: (id: string, svg: string) => void = addIcon): void;
```

#### Integration Points

```yaml
inside_plugin:
  - from: SettingsTab
    to: plugin.saveSettings (settingsPersistence.ts)
    protocol: async call
    data_flow: "every accepted control write and every list mutation"

  - from: rows.connection
    to: connectionStore.subscribe / TomoConnection.disconnect / InstancePickerModal
    data_flow: "live status text + Connect/Disconnect"

  - from: rows.ideStatus
    to: ideBridgeStore.subscribe
    data_flow: "live status text"

  - from: SettingsTab after-write hook (ideBridgeEnabled)
    to: IdeBridgeController.start / stop
    data_flow: "toggle side effect; then update() — re-renders so the Port row's disabled state AND the auth-token row (first start() creates the token) are current"

  - from: rows.authToken
    to: IdeBridgeController.getToken / regenerateToken, ConfirmModal, clipboard
    data_flow: "display, copy, regenerate → tab.update()"

  - from: lists
    to: LocationPicker (unlimited), TextPromptModal
    data_flow: "add-entry values"

  - from: main.ts onload
    to: registerHashiIcon → obsidian.addIcon
    data_flow: "icon id + SVG, before addSettingTab"
```

### Implementation Examples

#### Example: Definition tree (order, groups, flags)

**Why this example:** It is the layout contract (PRD F1, F3, F6) and the main object the tests assert on.

```typescript
// definitions.ts — shape, not final copy
export function buildSettingDefinitions(d: DefinitionDeps): SettingDefinitionItem<EditableKey>[] {
  return [
    // Brand header: first, headingless, not searchable (ADR-032)
    { name: d.manifest.name, searchable: false, render: d.rows.header },
    // (No unheaded "general" rows today — Hashi has no plugin-wide setting.)
    {
      type: "group", heading: "Tomo chat",
      items: [
        { name: "Container component", desc: "Docker label value matched as miyo.component=<value>. …",
          aliases: ["docker", "label", "container"],
          control: { type: "text", key: "containerComponent", placeholder: DEFAULT_COMPONENT } },
        { name: "Connection", aliases: ["connect", "disconnect", "instance"], render: d.rows.connection },
      ],
    },
    {
      type: "group", heading: "Tomo context",
      items: [
        { name: "Status", aliases: ["IDE", "bridge"], render: d.rows.ideStatus },
        { name: "Enable", desc: "Run the bridge server.", aliases: ["IDE", "bridge", "websocket"],
          control: { type: "toggle", key: "ideBridgeEnabled" } },
        { name: "Port", desc: "1024–65535, not 23026 (Kado). Locked while the bridge is running.",
          aliases: ["IDE", "websocket", "127.0.0.1"],
          control: { type: "number", key: "ideBridgePort", min: 1024, max: 65535, step: 1,
                     validate: validatePort, disabled: d.isBridgeRunning } },
        { name: "Auth token", aliases: ["IDE", "token", "authorization"], render: d.rows.authToken },
      ],
    },
    { type: "group", heading: "Instruction executor", items: [ /* 7 controls, today's order */ ] },
    { type: "group", heading: "Suggestions editor",
      items: [ /* Template folder: folder control, no validate */ ] },
    // Each collection: a headingless group holding one searchable, name+desc
    // "empty" row (keeps today's name/description and carries aliases),
    // directly followed by the list itself (no heading). Lists cannot nest in a group.
    { type: "group", items: [{ name: "Location folders",
        desc: "Limit the location picker to these folders (subfolders included). Empty = all folders.",
        aliases: ["location", "folder", "picker"] }] },
    d.lists.locationFolders(),   // type: "list", no heading, emptyState "All folders are offered."
    { type: "group", items: [{ name: "Tag filters",
        desc: "Limit the tag picker to these tag prefixes (e.g. topic/). Empty = all tags.",
        aliases: ["tags", "prefix", "picker"] }] },
    d.lists.tagFilters(),        // type: "list", no heading, emptyState "All tags are offered."
  ];
}
```

Note on the lists' placement: `SettingGroupItem` excludes lists (d.ts 1.14.4), so a list cannot sit inside the "Suggestions editor" group. Group and list headings are not indexed for search, and entry rows are `searchable: false` — so each list is preceded by a headingless group with one searchable name+desc row. This keeps PRD F3 AC2 (name + description) and F6 AC1 (findable by name).

#### Example: Write path with validation (traced)

**Why this example:** All 11 control writes funnel through it; it carries the path guard (Constitution L1 accept + reject) and the side effect.

```typescript
// SettingsTab.ts
override getControlValue(key: string): unknown {
  return (this.plugin.settings as Record<string, unknown>)[key];
}
override async setControlValue(key: string, value: unknown): Promise<void> {
  const result = applySettingValue(this.plugin.settings, key, value);
  if (!result.ok) return;                         // validate already showed the inline reason
  await this.plugin.saveSettings();
  await this.afterWrite(key);                     // ideBridgeEnabled → start/stop + update()
}
```

Trace — user types into "Tomo inbox folder":

| Input | `validate` (inline) | `applySettingValue` | Stored | Saved |
|---|---|---|---|---|
| `Inbox` | — (accept) | ok | `"Inbox"` | yes |
| `../outside` | "Invalid path (traversal or empty segment)" | ok:false (defence in depth) | unchanged | no |
| `/abs` | "Invalid path (absolute path)" | ok:false | unchanged | no |
| `` (empty) | — (accept; empty = not set) | ok | `""` | yes |

Trace — user turns Enable on while stopped: `applySettingValue(…, "ideBridgeEnabled", true)` ok → saved → `afterWrite` awaits `ideBridge.start()` (on a fresh install this creates the first token via `ensurePersistedToken()`) → `update()` → the tab re-renders: Port's `disabled()` is now true and the auth-token row shows the new token; the Status row also follows its `ideBridgeStore` subscription.

#### Example: Render row with cleanup (connection)

```typescript
connection: (setting) => {
  let current: ConnectionState = connectionStore.get();
  let cleanup: (() => void) | null = null;
  setting.addButton((b) => {
    // Registered ONCE: onClick adds a listener, so registering it inside the
    // subscription would stack handlers (one click → disconnect AND picker).
    b.onClick(() => {
      if (current.kind === "connected") void deps.connection.disconnect();
      else new InstancePickerModal(deps.app, deps.connection).open();
    });
    const unsubscribe = connectionStore.subscribe((state) => {   // fires immediately, then on change
      current = state;
      setting.setDesc(connectionStatusText(state));             // "Connected to X" / "Disconnected" / …
      b.setButtonText(state.kind === "connected" ? "Disconnect" : "Connect");
    });
    cleanup = unsubscribe;
  });
  return () => { cleanup?.(); };                                 // always a function — never a Setting
},
```

The auth-token row's cleanup also clears the "Copied!" reset timer (`window.clearTimeout`), fixing today's never-cleared timer (PRD F5 AC7); a `disposed` flag set in cleanup makes a clipboard promise that settles after teardown a no-op, and a second Copy re-arms (clears) the pending reset timer.

#### Test Examples as Interface Documentation

```typescript
describe("buildSettingDefinitions", () => {
  it("puts the brand header first, unheaded and not searchable", () => {
    const defs = buildSettingDefinitions(fakeDeps());
    expect(defs[0]).toMatchObject({ searchable: false });
    expect("render" in defs[0]!).toBe(true);
  });
  it("orders the groups Tomo chat → Tomo context → Instruction executor → Suggestions editor", () => {
    const headings = buildSettingDefinitions(fakeDeps())
      .filter(isGroup).filter((g) => g.type === "group").map((g) => g.heading);
    expect(headings).toEqual(["Tomo chat", "Tomo context", "Instruction executor", "Suggestions editor"]);
  });
});

describe("applySettingValue", () => {
  it.each(["/abs", "C:/x", "../up", "a//b"])("rejects unsafe inbox path %s", (v) => {
    const s = { ...DEFAULT_SETTINGS, tomoInboxFolder: "Inbox" };
    expect(applySettingValue(s, "tomoInboxFolder", v).ok).toBe(false);
    expect(s.tomoInboxFolder).toBe("Inbox");
  });
});
```

## Runtime View

### Primary Flow

#### Primary Flow: Find a setting via search and change it

1. User types "port" in Obsidian's settings search.
2. Obsidian matches the indexed definition (name "Port", aliases) — Hashi code is not involved.
3. User opens the result; Obsidian renders the Hashi tab from the stored definitions, calling `getControlValue("ideBridgePort")`, each `disabled()` predicate and each `render` row.
4. User enters 23030; Obsidian runs `validatePort` (accept) and calls `setControlValue`.
5. `applySettingValue` accepts; `saveSettings()` persists.

```mermaid
sequenceDiagram
    actor User
    participant Obs as Obsidian settings
    participant Tab as SettingsTab
    participant Val as settingValues
    participant Plug as plugin.saveSettings
    User->>Obs: search "port", open result
    Obs->>Tab: getControlValue("ideBridgePort")
    User->>Obs: enter 23030
    Obs->>Val: validate(23030)
    Val-->>Obs: undefined (accept)
    Obs->>Tab: setControlValue("ideBridgePort", 23030)
    Tab->>Val: applySettingValue
    Val-->>Tab: ok
    Tab->>Plug: save
```

### Error Handling

| Error | Where | Handling |
|---|---|---|
| Invalid control input (path, port) | `validate` | Inline message under the setting (Obsidian); nothing saved; `applySettingValue` rejects again as defence in depth |
| Stored value already invalid (hand-edited data.json) | `validate` on mount | Inline message shown; value not rewritten (Obsidian contract); runtime consumers keep their own guards (unchanged) |
| Unknown key / wrong type / enum outside allow-list | `applySettingValue` | `ok:false`, no save, settings untouched; no log (the control's `validate` already shows the reason inline) |
| `saveSettings()` throws | `setControlValue` | Propagates (Obsidian awaits the promise); value stays in memory as before the migration — unchanged behaviour |
| `saveSettings()` throws | lists (`lists.ts` persist) | Logged with `console.error` (settings key only); the in-memory change is kept; `refresh()` (`update()`) still runs so entry indices match the screen; no unhandled rejection |
| IDE bridge `start()` / `stop()` fails | after-write hook | Rejection propagates out of `setControlValue` (as the legacy handler did); `update()` still runs in a `finally` so the Port lock and token rows match the real bridge state; the toggle stays saved; the Status row shows the error live via `ideBridgeStore`; a failed listen is logged once per start attempt (`[hashi/ide] IDE bridge could not start: <reason>`); Enable off from the error state sets Status back to Stopped |
| Clipboard write fails | auth-token row | Notice "Failed to copy to clipboard" (unchanged) |
| Regenerate fails | auth-token row | Caught in the ConfirmModal callback (which runs `void onConfirm()`, so propagating would be an unhandled rejection) and logged with `console.error` — never the token; no success notice, no `update()` |
| Picker cancelled (list add) | lists | No change, no save |
| Duplicate / empty tag prefix, duplicate or root folder | lists | Not added; for the tag prompt an inline hint in the modal |

### Complex Logic (if applicable)

**List mutation (index safety, PRD F7 edge case "two deletes in quick succession"):**

```
rendered = copy of settings[key] when the list definition is built
onDelete(index):
  arr = settings[key]
  i = arr.indexOf(rendered[index])                     // value shown at that row (entries are unique)
  if i < 0: return                                     // out of range, or already deleted
  arr.splice(i, 1); await saveSettings(); refresh()
onReorder(from, to):
  if from == to or either index out of range: return
  item = arr.splice(from, 1)[0]; arr.splice(to, 0, item); await saveSettings(); refresh()
addItem (location):
  open LocationPicker(app, onChoose, limit=[])
  onChoose(path): if path == "" or path in arr: return
                  arr.push(path); await saveSettings(); refresh()
```

Trace: entries `[A, B, C]`; user deletes B (index 1) → `[A, C]`, `update()` rebuilds items so C now has index 1 → second click on C passes index 1 → `[A]`. The redraw only follows `await saveSettings()`, so a second click before it still carries an index into the old rendering: a double click on B passes index 1 twice — the first removes B, the second resolves to B again and is ignored (it used to remove C, QA row 9.9).

`onDelete`/`onReorder` are typed `=> void`; the async body is wrapped `(i) => { void remove(i); }` to satisfy `no-misused-promises` without a disable comment.

## Deployment View

### Single Application Deployment
- **Environment:** Obsidian desktop ≥ 1.14.4, community plugin.
- **Configuration:** `manifest.json` `minAppVersion` 1.14.4; `versions.json` gets `"<next>": "1.14.4"` via the existing `version-bump.mjs` release step.
- **Dependencies:** `obsidian` stays a peerDependency, raised to `>=1.14.4` (types only; the lockfile already resolves 1.14.4).
- **Performance:** `getSettingDefinitions()` does no I/O (reads in-memory settings only); `render` rows do constant work.

### Multi-Component Coordination (if applicable)
None. On release, the Kokoro handoff is set `done` with the version.

## Cross-Cutting Concepts

### Pattern Documentation
```yaml
- pattern: Pure factory + thin adapter (existing: buildSettingsHandlers, review M19)
  relevance: HIGH
  why: "Same testability motive; extended from handlers to the whole definition tree"

- pattern: Subscribe-in-render, cleanup on teardown (existing: SettingsTab connection block + hide())
  relevance: HIGH
  why: "Moves from tab-level hide() to per-row cleanup returned from render"

- pattern: FuzzyFieldPicker subclasses (existing: LocationPicker)
  relevance: MEDIUM
  why: "Reused for the Location folders add action"
```

### User Interface & UX (if applicable)

**Information Architecture:** Header row → Tomo chat (Container component, Connection) → Tomo context (Status, Enable, Port, Auth token) → Instruction executor (Tomo inbox folder, Execution mode, Run log retention, Clean up after full apply, Hooks directory, Hooks, Debug logging) → Suggestions editor (Template folder) → Location folders (list) → Tag filters (list).

**Design System:** Obsidian native rows; only the header row keeps custom CSS (`hashi-header-*`), now scoped under the render row's `settingEl` (header content replaces the row's name/desc area; the row gets `cls`-equivalent class `hashi-settings-header` added in the render callback).

**Interaction Design:** saves on change; inline validation messages; Connect/Disconnect and Copy/Regenerate as row buttons; list add via `+` (desktop header button; tooltips "Add folder" / "Add tag filter"), delete per entry, drag to reorder. Tag prompt copy: title "Add tag filter", placeholder "topic/", buttons "Add" / "Cancel"; hints "Enter a value." / "Already in the list.".

**Accessibility:** native controls carry labels; Copy keeps `aria-live="polite"`; the hanko keeps its `alt`; the icon is decorative.

#### UI Visualization Guide

```
┌───────────────────────────────────────────────────────────┐
│ MiYo Tomo Hashi v0.34.0 · <author> · Documentation [hanko]│
│ Bridge to your Tomo session — chat, review, run.          │
├ Tomo chat ────────────────────────────────────────────────┤
│ Container component   Docker label …           [ tomo   ] │
│ Connection            Connected to tomo-1   [Disconnect]  │
├ Tomo context ─────────────────────────────────────────────┤
│ Status                Running on 127.0.0.1:23027 — 1 client│
│ Enable                Run the bridge server.        [ ●]  │
│ Port                  … Locked while running.   [23027]░  │
│ Auth token            hashi_…            [Copy][Regenerate]│
├ Instruction executor ─────────────────────────────────────┤
│ … 7 rows …                                                │
├ Suggestions editor ───────────────────────────────────────┤
│ Template folder                              [ Templates ]│
├ Location folders ───────────────────────────────────── + ─┤
│ ⋮ Projects                                            ✕   │
├ Tag filters ──────────────────────────────────────────  + ─┤
│ All tags are offered.                                     │
└───────────────────────────────────────────────────────────┘
```

### System-Wide Patterns
- **Security:** No new surface. Path guard unchanged (now inline). Token still shown in cleartext in its row as today (Won't-have: storage change).
- **Error Handling:** see Runtime View.
- **Performance:** no I/O in definition building; subscriptions limited to visible rows.
- **Logging/Auditing:** none added.

### Multi-Component Patterns (if applicable)
n/a.

## Architecture Decisions

- [x] **ADR-1 Pure definition builder + thin tab adapter**
  - Choice: `buildSettingDefinitions(deps)` in `definitions.ts` (pure) and a thin `SettingsTab` that overrides `getSettingDefinitions` / `getControlValue` / `setControlValue`.
  - Rationale: the definition tree is the contract; testing it as data replaces DOM-based tests; keeps each file well under the Constitution's size guideline.
  - Trade-offs: one more indirection than building definitions inside the class (Linter's style).
  - User confirmed: 2026-12-09

- [x] **ADR-2 One write path: override `setControlValue` → pure `applySettingValue` → `plugin.saveSettings()` → after-write hook (Enable: start/stop, then `update()`)**
  - Choice: override instead of relying on the default `saveData(settings)`; side effects (Enable → start/stop) run in an after-write hook keyed by setting key.
  - Rationale: keeps `settings_version` stamping in `saveSettings()`; keeps today's allow-lists/trim in one pure, tested function; lets Enable stay a plain searchable toggle.
  - Trade-offs: validation is expressed twice (inline `validate` for UX, `applySettingValue` as guard) — both call the same validator functions.
  - Alternative rejected: side-effect toggles as `render` rows (Linter) — loses the standard control and duplicates save logic.
  - User confirmed: 2026-12-09

- [x] **ADR-3 Live and custom rows as `render` rows owning their cleanup**
  - Choice: header, connection, IDE status, auth token are `render` rows in `rows.ts`; each subscribes/sets timers inside the callback and returns a cleanup function when it does (the header row, which holds no subscription or timer, returns `undefined`) (block-bodied arrows; tsc rejects a returned `Setting`).
  - Rationale: per-row teardown replaces the tab-level `hide()` unsubscribe; satisfies PRD F5 AC7 (no leaked listeners/timers).
  - Consequence: the IDE Status row subscribes to `ideBridgeStore` and so becomes live — this realises the PRD Could-have "live IDE status" as a by-product (it is also what F5 AC3 needs after Enable without a full re-render).
  - User confirmed: 2026-12-09

- [x] **ADR-4 Port as a `number` control with `validate` + `disabled` while running**
  - Choice: replace the control-swap (input vs "(locked while running)" text) with one number control, `disabled: () => ideBridge.isRunning()`, `validate: validatePort`, desc stating the range and lock.
  - Rationale: declarative, searchable, no render code; the disabled input still shows the current port (PRD F5 AC4 "locked, read-only, current port").
  - Trade-offs: the per-keystroke "only reset on blur" behaviour is replaced by Obsidian's inline validation (rejected values never saved — same outcome).
  - User confirmed: 2026-12-09

- [x] **ADR-5 Folder fields use the built-in `folder` control; `FolderSuggest.ts` is deleted**
  - Choice: Tomo inbox folder, Hooks directory (with `validate: validateVaultPath`) and Template folder (no validate, trimmed) become `type: "folder"` controls.
  - Rationale: native folder suggestions (PRD F4 AC7), less code; the unsafe-path Notice becomes an inline message (PRD F4 AC4).
  - Trade-offs: `FolderSuggest` + 2 test files removed; `LocationPicker`'s file comment that cites it is updated.
  - User confirmed: 2026-12-09

- [x] **ADR-6 Lists: `list` groups built from settings; add via `LocationPicker` / new `TextPromptModal`; every mutation saves + `update()`**
  - Choice: entries are `searchable: false` name-only rows; `addItem` opens `LocationPicker` (no limit; root and duplicates ignored) or `TextPromptModal` (trimmed, non-empty, no duplicates); `onDelete` / `onReorder` splice with bounds checks.
  - Rationale: ADR-032 "editable collections → list"; PRD F7/F10; `update()` is required because definitions are built once (forum #117735).
  - Trade-offs: a new small modal (~60 LOC); the lists render headingless after the Suggestions editor group, each preceded by a headingless group holding its searchable name+desc row (a list cannot nest inside a group).
  - User confirmed: 2026-12-09

- [x] **ADR-7 Sidebar icon: 橋 as a vector path outline from an OFL-licensed font, registered via `addIcon`**
  - Choice: extract the 橋 glyph outline once from Noto Sans JP (SIL OFL 1.1) into path data in `hashiIcon.ts` (0–100 viewBox, `fill="currentColor"`); `registerHashiIcon()` in `onload` before `addSettingTab`; `this.icon = HASHI_ICON_ID` in the tab constructor.
  - Rationale: renders identically on every OS and theme (PRD F2); OFL permits embedding glyph outlines in software; attribution in the file header and in `THIRD_PARTY_NOTICES.md` (copyright line from the font's name table + full OFL 1.1 text; no Reserved Font Name). Owner decision 2026-12-09: the repo notice is sufficient — the minified `main.js` carries no separate legal comment.
  - Alternative rejected: an SVG `<text>橋</text>` element — depends on an installed CJK font (missing on some Linux setups) and renders inconsistently.
  - User confirmed: 2026-12-09

- [x] **ADR-8 Version + tooling**
  - Choice: `minAppVersion` 1.14.4; `obsidian` peerDependency raised to `>=1.14.4` (it is a peer today, not a devDependency); remove the `prefer-setting-definitions: "off"` override in `eslint.config.mts`; keep `eslint-plugin-obsidianmd` 0.5.1 (upgrade out of scope).
  - Rationale: PRD F8; matches the types already in the lockfile; re-enables the linter rule that the override deferred until 1.13 shipped.
  - User confirmed: 2026-12-09

- [x] **ADR-9 Tests target the definitions, not rendered pages**
  - Choice: extend the `PluginSettingTab` mock (`getSettingDefinitions`, `getControlValue`/`setControlValue`, `update`/`refreshDomState` spies, `icon`) and add `addIcon`; test builder output, `applySettingValue`, each render row with a mock `Setting` (asserting the returned cleanup is a function and that it unsubscribes/clears timers), and list handlers. `InstancePickerModal` tests move unchanged into their own file.
  - Rationale: PRD criteria map 1:1 to assertions on data; real-Obsidian behaviour (search hits, sidebar icon, console errors across tab switches) stays manual QA in the test vault.
  - User confirmed: 2026-12-09

## Quality Requirements

- **Correctness:** every PRD acceptance criterion is covered by an automated test or a named manual-QA row (see Acceptance Criteria).
- **Lint:** `npm run lint` zero errors and zero `obsidianmd/settings-tab/*` warnings.
- **Build:** `npm run build` passes (tsc strict incl. `noUncheckedIndexedAccess`).
- **Robustness:** 10 consecutive open → switch tab → close cycles in the QA vault produce zero console errors and exactly one header.
- **Size:** each new settings file ≤ ~250 LOC.
- **Performance:** `getSettingDefinitions()` performs no vault, disk or network I/O.

## Acceptance Criteria

**Header and icon (PRD F1, F2)**
- [ ] THE SYSTEM SHALL return the brand header as the first definition item, outside any group, with `searchable: false`, rendering `HeaderSection` (F1 AC1, AC2)
- [ ] WHEN the header row is torn down and rendered again, THE SYSTEM SHALL render exactly one header and its render callback SHALL return `undefined` or a function (F1 AC3)
- [ ] WHEN the plugin loads, THE SYSTEM SHALL register the 橋 icon via `addIcon` before adding the settings tab, and the tab's `icon` SHALL equal that id (F2 AC1); WHILE the plugin is disabled no icon is registered by Hashi (F2 AC2, manual QA)

**Layout and search (PRD F3, F6)**
- [ ] THE SYSTEM SHALL return groups with headings "Tomo chat", "Tomo context", "Instruction executor", "Suggestions editor" in that order, none containing "settings" (F3 AC1)
- [ ] THE SYSTEM SHALL place every existing setting in its current group and order with its current name and description (F3 AC2); no unheaded rows follow the header (F3 AC3)
- [ ] THE SYSTEM SHALL give every control and live row a name and the aliases listed in PRD F6 AC2 (F6 AC1, AC2; search hits verified in manual QA)
- [ ] THE SYSTEM SHALL mark every list entry row `searchable: false` (F6 AC3)

**Values (PRD F4)**
- [ ] WHEN the tab reads a value, THE SYSTEM SHALL return the stored `PluginSettings` value unchanged (F4 AC1) and fall back to `DEFAULT_SETTINGS` defaults (F4 AC2)
- [ ] WHEN a control value is accepted, THE SYSTEM SHALL persist it through `plugin.saveSettings()` immediately (F4 AC3)
- [ ] IF an unsafe vault path is entered in Tomo inbox folder or Hooks directory, THEN THE SYSTEM SHALL return an inline reason from `validate` and leave the stored value unchanged (F4 AC4)
- [ ] IF the port is non-integer, outside 1024–65535, or 23026, THEN THE SYSTEM SHALL return an inline reason and leave the stored port unchanged (F4 AC5)
- [ ] THE SYSTEM SHALL offer exactly today's dropdown options and labels, and SHALL reject any other enum value in `applySettingValue` (F4 AC6)
- [ ] THE SYSTEM SHALL use the `folder` control for Tomo inbox folder, Hooks directory and Template folder (F4 AC7)

**Live controls (PRD F5)**
- [ ] WHILE the connection row is rendered, THE SYSTEM SHALL update its status text and button label on every `connectionStore` change (F5 AC1); one click SHALL run exactly one action chosen from the state at click time: Connect → `InstancePickerModal`, Disconnect → `connection.disconnect()` (F5 AC2)
- [ ] WHEN Enable changes, THE SYSTEM SHALL save, start/stop the bridge, then `update()` so the Port row's disabled state and the auth-token row (incl. a first-start token) are current; the Status row SHALL reflect `ideBridgeStore` live (F5 AC3)
- [ ] WHILE the bridge runs, THE SYSTEM SHALL render the Port control disabled showing the current port (F5 AC4)
- [ ] WHEN Copy succeeds THE SYSTEM SHALL show "Copied!" and restore "Copy" after 1.5 s; IF it fails THEN a "Failed to copy to clipboard" notice (F5 AC5)
- [ ] WHEN Regenerate is confirmed THE SYSTEM SHALL regenerate, notify and `update()`; IF cancelled the token is unchanged (F5 AC6)
- [ ] WHEN any render row's cleanup runs, THE SYSTEM SHALL unsubscribe its store listeners and clear its timers (F5 AC7)

**Lists (PRD F7, F10)**
- [ ] THE SYSTEM SHALL precede each list with a searchable name+description row ("Location folders", "Tag filters") and render one entry row per stored item in stored order, with "All folders are offered." / "All tags are offered." when empty (F7 AC1, AC2, AC6; F6 AC1)
- [ ] WHEN a location folder is chosen in the picker, THE SYSTEM SHALL append it unless it is the root or already present, save and `update()` (F7 AC3)
- [ ] WHEN a tag prefix is submitted, THE SYSTEM SHALL trim it and append it unless empty or duplicate, save and `update()` (F7 AC4)
- [ ] WHEN an entry is deleted, THE SYSTEM SHALL remove exactly the entry rendered at that index (ignoring out-of-range indices and entries already removed), save and `update()` (F7 AC5)
- [ ] WHEN an entry is dragged, THE SYSTEM SHALL move it to the new index and save (F10 AC1); a one-entry list is unchanged (F10 AC2)

**Version and docs (PRD F8, F9)**
- [ ] THE SYSTEM SHALL declare `minAppVersion` 1.14.4 in `manifest.json` (F8 AC1; F8 AC2 is Obsidian's installer behaviour — manual check)
- [ ] `docs/configuration.md`, `docs/suggestions-editor.md`, README and installation docs SHALL match the new layout, defaults (Hooks "Ask") and minimum version (F9 AC1, AC2)

## Risks and Technical Debt

### Known Technical Issues
- `getSettingDefinitions()` is re-run only at registration and on `update()` (forum #117735), not on each tab open — values captured eagerly go stale. Mitigation: controls read via `getControlValue`; lists call `update()` after every mutation; live rows read stores at render time.
- The claim that a non-function `render` return crashes on page switch is unverified at runtime; tsc already rejects it (TS2322). Mitigation: block-bodied render callbacks + a unit test per row asserting the return type.

### Technical Debt
- `docs/configuration.md` drift (fixed by this spec).
- Template folder has no path guard (Won't-have; unchanged).
- `eslint-plugin-obsidianmd` 0.5.1 vs 0.6.0 (unchanged; separate upgrade).

### Implementation Gotchas
- The header render row needs a `name` (required by `SettingDefinitionBase`); the render callback hides the row's info area (`setting.infoEl`) so the plugin name is not shown twice next to `HeaderSection`.
- The `number` control passes `defaultValue` or `0` for unparseable input, so a non-number port reaches `validatePort` as 0 and gets the range message.
- The built-in `folder` control does not suggest hidden folders (e.g. the default `.tomo-hashi/hooks`); they are typed, as with today's FolderSuggest.
- `obsidian.d.ts` says `getSettingDefinitions()` is called on every display() and at registration; a forum report (#117735) says only at registration and on `update()`. Design is safe under both (every structural change calls `update()`); that `update()` re-renders an open tab is verified in manual QA.
- `onDelete` / `onReorder` / `addItem.action` are sync-typed — wrap async bodies with `void`, no eslint-disable.
- Action rows: `action(el, index)` since 1.13.1; list `addItem.action` is `(el) => void` (d.ts 1.14.4); the public docs still show `(index)` — build to the d.ts.
- The `ui/sentence-case` lint rule does not check declarative `name`/`heading` strings — review them by hand.
- `createEl({cls:"a b"})` throws under the obsidian mock — use `cls: ["a","b"]` in render rows.
- The obsidian mock needs a side-effect `import "obsidian"` in tests that only import types.
- `validate` runs once on mount: a hand-edited invalid path shows its message immediately — expected.

## Glossary

### Domain Terms

| Term | Definition | Context |
|------|------------|---------|
| Tomo | MiYo's Claude Code AI workflow running in Docker | Hashi connects to a Tomo container |
| Tomo context / IDE bridge | Hashi's localhost WebSocket server giving Claude Code editor context | Tomo context group |
| Instruction executor | Hashi component that applies Tomo's approved instruction sets to the vault | Instruction executor group |
| Hanko | Hashi's seal image shown in the brand header | Header row |

### Technical Terms

| Term | Definition | Context |
|------|------------|---------|
| Declarative settings | Obsidian ≥ 1.13 API where a tab returns a definition tree instead of building DOM | Whole spec |
| Definition tree | The `SettingDefinitionItem[]` returned by `getSettingDefinitions()` | ADR-1 |
| Render row | A definition with a `render(setting, group)` callback for custom DOM | ADR-3 |
| List group | A `type: "list"` definition with add/delete/reorder affordances | ADR-6 |

### API/Interface Terms

| Term | Definition | Context |
|------|------------|---------|
| `getControlValue` / `setControlValue` | Tab hooks Obsidian calls to read/write a control's value by key | ADR-2 |
| `update()` | Re-runs `getSettingDefinitions()` and re-renders | Lists, Regenerate |
| `refreshDomState()` | Re-evaluates `visible`/`disabled` predicates without re-rendering render rows | Not used for Enable (token row must re-render) |
| `addIcon` | Registers an SVG under an icon id usable as `SettingTab.icon` | ADR-7 |
