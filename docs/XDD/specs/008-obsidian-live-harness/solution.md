---
title: "Obsidian live harness — automated QA in a temporary Obsidian"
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
- [x] Implementation examples use actual schema column names (not pseudocode), verified against migration files — n/a (no database); examples use real Hashi setting keys, command ids and CSS classes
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

- **CON-1 Host only.** The harness launches the Obsidian installed on the owner's macOS host; the development container and CI have no Obsidian → every live check skips there (exit 0). Never a CI gate.
- **CON-2 Name collision.** `test/live/`, `vitest.live.config.ts`, `npm run test:live` belong to the Docker suite (CI job `live-test.yml`) and must not be touched or reused.
- **CON-3 Toolchain.** vitest 4.1.12 (no `poolOptions`/`singleFork`), TypeScript strict + `noUncheckedIndexedAccess`; `tsconfig` includes `test/**` (harness code is type-checked by `npm run build`); `scripts/` is not in tsconfig; ESLint lints `src/` only. No new dependencies (jiti 2.7.0 already pinned). Node 24 (global `WebSocket`, `fetch`).
- **CON-4 Data safety (MiYo Constitution L1).** Never seed from or write to `test/Hashi/` (real notes) or the owner's real Obsidian profile/vaults, and never read their notes — the isolation check only hashes the owner's `obsidian.json` and Hashi `data.json` files (incl. `test/Hashi/.obsidian/plugins/miyo-tomo-hashi/data.json`); demo content is invented; `HASHI_DEPLOY_*` builds are never used by the harness.
- **CON-5 Licence.** Obsidian binaries are never committed (asar cache gitignored). Ported manabi code is MIT (same owner) — keep a source header per ported file and an entry in `THIRD_PARTY_NOTICES.md`.
- **CON-6 Coexistence.** The owner's own Obsidian with Hashi (bridge possibly on 23027) keeps running.

## Implementation Context

### Required Context Sources

#### Documentation Context
```yaml
- doc: docs/XDD/specs/008-obsidian-live-harness/requirements.md
  relevance: CRITICAL
  why: "PRD — 10 features, 30 acceptance criteria"

- doc: docs/XDD/specs/007-declarative-settings/plan/manual-qa-checklist.md
  relevance: CRITICAL
  why: "93-row inventory; 89 automatable rows; gains an 'Automated by' column (PRD F8 AC2); row registry for the coverage check"

- url: https://github.com/MMoMM-org/obsidian-manabi (docs/live-testing.md, test/live/*, test/live-unit/*, scripts/*, vitest.live.config.ts, docs/ai/memory/tools.md)
  relevance: CRITICAL
  why: "Reference implementation being ported (MIT, same owner); local copies under the session scratchpad"

- url: https://github.com/MMoMM-org/obsidian-story-forge (test/live/globalSetup.ts, launchArgs.ts, package.json jiti scripts)
  relevance: MEDIUM
  why: "Same harness family; jiti runner; globalSetup skip banner; --remote-debugging-address"
```

#### Code Context
```yaml
- file: vitest.config.ts
  relevance: HIGH
  why: "Includes test/**/*.test.ts; must exclude test/obsidian-live/**"

- file: vitest.live.config.ts, test/live/**
  relevance: MEDIUM
  why: "Docker suite — must stay untouched (CON-2)"

- file: esbuild.config.mjs
  relevance: HIGH
  why: "npm run build → build/{main.js, manifest.json, styles.css}; HASHI_DEPLOY_* must not be used by the harness"

- file: src/main.ts, src/connection/TomoConnection.ts, src/ide-bridge/{IdeBridge,wsServer,handshake,frame}.ts
  relevance: HIGH
  why: "Onload side effects (no Docker when chosenInstanceName null; bridge binds 127.0.0.1:<ideBridgePort>; auth header x-claude-code-ide-authorization; 30 s keepalive ping)"

- file: src/types/index.ts
  relevance: HIGH
  why: "DEFAULT_SETTINGS / settings_version 3 — seed presets (type-only import, loads without obsidian)"

- file: src/settings/{definitions,rows,lists,hashiIcon,SettingsTab}.ts
  relevance: HIGH
  why: "Names, classes (.hashi-settings-header, .hashi-ide-bridge-token-row), status strings, icon path data the checks assert"

- file: src/commands/{registerCommands,fileMenu}.ts, src/ui/status-bar/*, src/ui/statusBar.ts, src/ui/ExecutionModal.ts, src/hooks/*, src/executor/runLog.ts
  relevance: MEDIUM
  why: "Command ids, status-bar and executor/hook/run-log surfaces for docs scenes"

- file: test/integration/ide-bridge.e2e.test.ts
  relevance: MEDIUM
  why: "Raw WebSocket client to reuse for the stand-in"

- file: test/fixtures/{instructions/current-set.json, suggestions/1115.json}
  relevance: MEDIUM
  why: "Schema shapes for invented demo content; pre-anonymised suggestions fixture for 007 row 9.20"
```

#### External APIs (if applicable)
```yaml
- service: Chrome DevTools Protocol (Obsidian/Electron remote debugging)
  doc: https://chromedevtools.github.io/devtools-protocol/
  relevance: CRITICAL
  why: "Runtime.evaluate/consoleAPICalled/exceptionThrown, Log.entryAdded, Input.*, Page.captureScreenshot, Emulation.setFocusEmulationEnabled; /json/list target discovery"

- service: Obsidian app internals (window.app)
  doc: none (internal; used by the sibling harnesses)
  relevance: HIGH
  why: "app.setting.open/openTabById, app.commands.executeCommandById, app.plugins.*, app.changeTheme, app.vault.adapter.basePath"

- service: GitHub releases of obsidianmd/obsidian-releases (optional asar download)
  relevance: LOW
  why: "Version pin (PRD F9); hosts github.com, release-assets/objects/raw.githubusercontent.com — host only"
```

### Implementation Boundaries

- **Must Preserve:** the Docker live suite (`test/live/`, its config, script, CI job); `npm test` content and speed; the plugin source (no production change is needed — the harness drives existing UI); `test/Hashi/` untouched.
- **Can Modify:** `vitest.config.ts` (exclude), `package.json` scripts, `.gitignore`, `THIRD_PARTY_NOTICES.md`, `docs/` (new guide, alt texts of the two status-bar images), `assets/*.png` (regenerated docs images), the 007 checklist (Automated-by column; row 4.2 corrected), `docs/ai/memory/tools.md`.
- **Must Not Touch:** `src/**` behaviour; release config; CI workflows.

### External Interfaces

#### System Context Diagram

```mermaid
graph TB
    Owner[Maintainer on macOS] -->|npm run test:obsidian / docs:screenshots / obsidian:open| Runner[vitest / jiti]
    Runner --> Harness[test/obsidian-live harness]
    Harness -->|spawn --user-data-dir --remote-debugging-port| Obs[Temporary Obsidian]
    Harness -->|CDP over WebSocket 127.0.0.1| Obs
    Harness -->|write| TmpVault[(temp profile + temp vault)]
    Obs -->|loads| Plugin[Hashi build/]
    Harness -->|stand-ins: WS client, port holder| Plugin
    Harness -->|write| Out[(test/obsidian-live/output/ — gitignored)]
    Harness -->|docs:screenshots write| Assets[(assets/*.png — committed)]
    Harness -.->|optional asar fetch| GH[github.com releases]
```

#### Interface Specifications

```yaml
inbound: []          # developer commands only

outbound:
  - name: "Obsidian process"
    type: child process + Chrome DevTools Protocol (WebSocket on 127.0.0.1:<free port>)
    data_flow: "launch, evaluate JS against app, input events, screenshots, console/exception events"
  - name: "IDE bridge (plugin under test)"
    type: WebSocket on 127.0.0.1:<seeded free port>
    data_flow: "stand-in client with x-claude-code-ide-authorization; answers PING"
  - name: "GitHub releases (optional)"
    type: HTTPS
    data_flow: "obsidian-<v>.asar.gz → .obsidian-cache/"

data:
  - name: "temp profile + vault"     # os.tmpdir(), removed after the run unless kept
  - name: "run output"               # test/obsidian-live/output/<stamp>/ (gitignored)
  - name: "docs images"              # assets/<name>.png (committed)
```

### Cross-Component Boundaries (if applicable)

None cross-repo. The harness follows the shared MiYo pattern (manabi, story-forge) and the unprefixed cross-plugin env vars `OBSIDIAN_BIN`, `OBSIDIAN_ASAR`, `OBSIDIAN_EXPECT_VERSION` so one host setup serves all plugins.

### Project Commands

```bash
npm run build                 # required before live runs (plain build → build/)
npm test                      # unit tests, incl. harness unit tests + row-coverage check (no Obsidian)
npm run test:obsidian         # NEW: live suite in a temporary Obsidian (host only; skips elsewhere)
HASHI_OBSIDIAN_REVIEW_SHOTS=1 npm run test:obsidian   # + review screenshots
npm run docs:screenshots [-- --only a,b]              # NEW: regenerate assets/*.png
npm run obsidian:open [-- --empty|--docs|--keep]      # NEW: open a temporary instance for inspection
node scripts/fetch-obsidian-asar.mjs <x.y.z|latest>   # NEW: optional version pin (prints OBSIDIAN_ASAR path)
npm run lint                  # unchanged (src/ only)
```

## Solution Strategy

- **Architecture pattern:** *port the sibling plugins' CDP harness* — a dependency-free test harness that spawns the installed Obsidian with a throw-away profile and a vault generated from a TypeScript file map, drives it over the Chrome DevTools Protocol, and runs checks as a separate vitest project that is excluded from `npm test`/CI. Adapt to Hashi (plugin id, seeds, row traceability, stand-ins) and add what the PRD needs beyond manabi: console-error capture, failure evidence, per-row summary, isolation check.
- **Integration:** additive — new folder `test/obsidian-live/`, new vitest config, three npm scripts, unit tests for pure parts inside the normal suite. No production code changes.
- **Justification:** the sibling harness is proven on Obsidian 1.15 with declarative settings and settings search; reusing it keeps MiYo plugins on one testing approach (PRD constraint), avoids a WebdriverIO dependency footprint, and the pure parts stay unit-testable in the container.

## Building Block View

### Components

```mermaid
graph LR
    subgraph Core[Harness core]
      Config[config + version] --> Harness[harness: launch/restart/close]
      Vault[vault: temp vault + profile] --> Harness
      CDP[cdp: client + event bus] --> Harness
      Emergency[emergency + cleanups] --> Harness
    end
    subgraph Drive[Driving]
      Page[page: in-page snippets] --> Driver[driver: UI actions + waits]
      Capture[capture + theme + png + window] --> Driver
    end
    subgraph Evidence[Results]
      Tap[consoleTap] --> Evid[evidence]
      Rows[rows: row ids + registry] --> Reporter[runLog reporter + summary]
      Isolation[isolation check]
    end
    Seeds[fixtures: seed presets] --> Vault
    DocsVault[docsVault: demo content] --> DocShots[docShots + docScenes]
    Standins[standins: WS client, port holder]
    Harness --> Driver
    Driver --> Suites[live suites 007]
    Standins --> Suites
    Evid --> Suites
    Driver --> DocShots
    Harness --> Open[openSession]
```

| Component | Responsibility (single) | Origin |
|---|---|---|
| `config` / `version` | Resolve env (`OBSIDIAN_BIN`, `OBSIDIAN_ASAR`, `OBSIDIAN_EXPECT_VERSION`, `HASHI_OBSIDIAN_*`), availability, version gate vs `minAppVersion` | adapt / keep |
| `vault` | Create temp vault from a file map (`createTempVault`: plugin build copied, `community-plugins.json`, seeded `data.json`, and `.obsidian/app.json` with `{"nativeMenus": false}` merged with any seed, seed keys win), temp profile (`writeProfile`: `obsidian.json` with `updateDisabled`, optional asar copy), between-launch file edits | adapt |
| `harness` | Thin glue: launch Obsidian (temp profile, `--remote-debugging-port/-address`), version gate, enable plugin without prompt, readiness, console tap on main + settings windows, `restart(mutate)`, close + cleanup; Obsidian output per launch in the run folder. Decisions in `launchArgs`/`lifecycle`/`checkHooks`/`output` | adapt |
| `cdp` | CDP transport: send/evaluate, input, screenshot, target discovery, **event bus** | adapt (+event bus) |
| `emergency` / `cleanups` | Kill + delete on SIGINT/crash; per-scenario cleanup stack | keep |
| `page` | In-page JS snippets (all documents incl. settings window, settings rows, search hits, nav icon, status bar, modals, theme, clean-state) | adapt |
| `driver` | High-level UI actions and waits (open/close settings, click, type, drag, clipboard, commands, disk reads) | adapt |
| `capture` / `theme` / `png` / `window` | Window/region screenshots incl. second window, theme switch + verification, window sizing | keep / adapt |
| `sidebar` | Settings sidebar entry point (open the Hashi page) and clearing a leftover search before navigating | new |
| `toggleActions` | Settled, hit-tested toggle clicks; state read from `.checkbox-container.is-enabled`; one retry that re-reads first | new |
| `pageActions` / `input` | Click-point locators, settings-window mark, clipboard/reset snippets / CDP `Input.*` click, keys, text, mouse drag, `boundedDrag` 3 attempts over mouse, mouse-slow, html5-events | new |
| `launchArgs` / `lifecycle` / `checkHooks` / `output` | Pure launch decisions / quit ladder, restart order, version gate, readiness + diagnose / per-check mark → evidence → resetUi → re-collect → fail / Obsidian stdout capture | new |
| `discovery` / `discoveryProbes` | ADR-11 discovery block / in-page probes: no-Docker precondition, executor clock | new |
| `consoleTap` | Collect console errors/exceptions per window (CDP events + in-page tap) | new |
| `evidence` | On failure: screenshots of main + settings window, console slice, state JSON | new |
| `rows` | Parse row ids from titles; load the 007 checklist registry; aggregate per row (pure) | new |
| `runLog` (reporter) | Run log, per-row `summary.md`, manual rows, failure folder links; discovery block verbatim; owns the run-wide isolation gate (`onInit` fingerprint → `onTestRunEnd` compare, `Isolation:` lines, `process.exitCode = 1`) | adapt/extend |
| `isolation` / `isolationGate` | Fingerprint + compare (`content+mtime`, or `content` with `HASHI_OBSIDIAN_ISOLATION_MTIME=0`) of the owner's real Obsidian config + real Hashi data; repo write scan (`filesWrittenSince`); `isolationGate` = the run's before/after gate used by the run-log reporter | new |
| `fixtures` | Seed presets `fresh` / `standard` / `upgrade` built from `DEFAULT_SETTINGS` | replace |
| `standins` | Raw WebSocket client (auth header, PONG) and TCP port holder; free-port helper | new |
| `docsVault` | Invented demo vault file map (notes, instruction set, gate hook) | new |
| `docShots` / `docScenes` | Docs screenshot runner (`--only`, atomic write, report) and the 12 Hashi scenes; pure parts in `docShotsPlan` (selection, atomic write, report, exit codes, frozen-clock snippets, relaunch keys), `docStrip` (composed status-bar strip, own class so the hidden real bar never hides it) and `docRunEnd` (end an executor run, then always restore the docs vault) | adapt / replace |
| `openSession` | Open-for-inspection session (`--empty`, `--docs`, `--keep`) | adapt |
| `globalSetup` | Print skip reason or output folder once from the main process; fix `HASHI_OBSIDIAN_RUN_STAMP` so all workers share one output folder — banner only; no teardown (a throwing globalSetup teardown does not fail a vitest 4 run) | port (story-forge) |
| `bannerReporter` | Reporter `onInit` that prints the same banner when vitest finds no test files (globalSetup is skipped then) | new |
| `checks` | Pure suite helpers: UI copy constants guarded by unit tests against `src/` text, expected-value maps, search-hit matching (`hashiRowListed`), `searchSettler` | new |
| `bridgeActions` / `cycles` / `searchActions` / `listActions` | Suite-level driver helpers so `driver.ts` does not grow: bridge start/stand-ins/modal dismiss; open/switch/close cycles (1.5, 7.9); `clearSearch`/`searchAbsent`/`openSearchHit`; `useList`/list waits/pickers/`dragInPlace` | new |
| `coverage` | Static row-coverage gate over live-suite source (`titlesOf`, `liveChecks`, `coverageGaps`, `parseAutomatedBy`, `automatedByProblems`); comment/string-aware; rejects titles it cannot read for certain and checks that never run (`.skip`, `.todo`, `.each`, `.only`, `describe.skip/todo`, non-literal titles) | new |
| live suites | 8 suite files covering the 89 automatable 007 rows + `selftest.test.ts` (self-test/discovery) | new |

Responsibility matrix (PRD → component): F1 isolation → `harness`+`vault`+`isolation` (Docker-free load via `fixtures`); F2 skip → `config`+`globalSetup`+vitest config; F3 checks → live suites (+`rows`, `standins`, `consoleTap`); F4 evidence → `evidence`+`runLog`; F5 review shots → `capture`/`theme`/`png` used by suites behind `HASHI_OBSIDIAN_REVIEW_SHOTS`; F6 docs shots → `docShots`/`docScenes`/`docsVault`; F7 coexistence → `standins` free-port + `fixtures` (no fixed 23027) + 6.2 read-only check; F8 docs → `docs/live-testing.md` + checklist column; F9 version pin → `scripts/fetch-obsidian-asar.mjs` + `version`; F10 open → `openSession`.

### Directory Map

```
.
├── package.json                      # MODIFY: scripts test:obsidian, docs:screenshots, obsidian:open (no new deps)
├── vitest.config.ts                  # MODIFY: exclude "test/obsidian-live/**"
├── vitest.obsidian.config.ts         # NEW
├── .gitignore                        # MODIFY: test/obsidian-live/output/, .obsidian-cache/
├── THIRD_PARTY_NOTICES.md            # MODIFY: obsidian-manabi harness (MIT) entry
├── scripts/
│   ├── fetch-obsidian-asar.mjs       # NEW (ported unchanged apart from comments)
│   ├── docs-screenshots.ts           # NEW: ~10-line jiti shim → test/obsidian-live/docShots
│   └── obsidian-open.ts              # NEW: ~10-line jiti shim → test/obsidian-live/openSession
├── test/
│   ├── obsidian-live/                # NEW — live harness + suites (excluded from npm test)
│   │   ├── types.ts config.ts version.ts harness.ts launchArgs.ts vault.ts cdp.ts emergency.ts cleanups.ts wait.ts
│   │   ├── page.ts pageActions.ts input.ts driver.ts capture.ts theme.ts png.ts window.ts
│   │   ├── consoleTap.ts evidence.ts rows.ts runLog.ts isolation.ts standins.ts
│   │   ├── isolationGate.ts lifecycle.ts checkHooks.ts output.ts discovery.ts discoveryProbes.ts
│   │   ├── fixtures.ts docsVault.ts docShots.ts docShotsPlan.ts docScenes.ts openSession.ts openArgs.ts globalSetup.ts bannerReporter.ts
│   │   ├── checks.ts coverage.ts bridgeActions.ts cycles.ts searchActions.ts listActions.ts sidebar.ts toggleActions.ts
│   │   │   # checks = pure suite helpers + UI copy guarded against src/; coverage = static row-coverage gate; *Actions/cycles = suite-level driver helpers (driver.ts not grown)
│   │   │   # launchArgs / lifecycle / checkHooks / output / docShotsPlan / openArgs = pure parts, unit-testable without importing harness.ts
│   │   ├── selftest.test.ts                  # F1 ACs + discovery probe
│   │   ├── settings-layout.test.ts           # 007 1.1–1.5, 2.1–2.3, 3.1–3.6, 10.1
│   │   ├── settings-carryover.test.ts        # 007 4.1, 9.19
│   │   ├── settings-fresh.test.ts            # 007 4.2, 4.3, 4.5, 7.1, 7.2
│   │   ├── settings-values.test.ts           # 007 4.4, 5.1–5.12
│   │   ├── settings-connection.test.ts       # 007 6.1, 6.2
│   │   ├── settings-bridge.test.ts           # 007 7.3–7.9 (stand-ins 7.4, 7.5, 7.8, 7.9)
│   │   ├── settings-search.test.ts           # 007 8.1–8.26
│   │   ├── settings-lists.test.ts            # 007 9.1–9.18, 9.20
│   │   └── output/                           # gitignored: <stamp>/run.log, summary.md, failures/, review/, docs-shots/
│   └── unit/obsidian-live/                   # NEW — unit tests of pure parts (run in npm test)
│       ├── config/version/vitest-exclude/launchArgs/emergency/cdp/wait/vault/fixtures/rows/runLog/standins/consoleTap/evidence/isolation/theme/png/cleanups/capture/checkHooks/discovery/discoveryProbes/driver/input/isolationGate/lifecycle/output/window/docShotsPlan/docRunEnd/openArgs/docsVault/fetchAsar/checks/bridgeActions/cycles/searchActions/listActions tests (+ jsdom: docShotsPlan.clock, docStrip) + helpers fakeCdp.ts, pngFixtures.ts
│       │   # `// @vitest-environment node` docblock (vitest.config.ts defaults to jsdom); standins.test.ts adds a local window→globalThis shim for WsServer timers
│       ├── page.test.ts, pageActions.test.ts, consoleTap.inpage.test.ts   # jsdom (in-page snippets)
│       └── row-coverage.test.ts               # static gate (coverage.ts): every automatable 007 row has a check; "Automated by" column agrees
├── assets/*.png                      # 12 REGENERATED by docs:screenshots; the others (executor-preview, session-view-*, suggestions-editor-*, …) stay hand-made
└── docs/
    ├── live-testing.md               # NEW guide (PRD F8)
    ├── development.md                # MODIFY: link to live-testing.md
    ├── chat.md / instruction-executor.md   # MODIFY: status-bar image notes (staged 友 states; real 橋 states)
    ├── ai/memory/tools.md            # MODIFY: harness notes + first-run discovery results
    └── XDD/specs/007-declarative-settings/plan/manual-qa-checklist.md   # MODIFY: "Automated by" column
```

### Interface Specifications

#### Interface Documentation References

```yaml
interfaces:
  - name: "Chrome DevTools Protocol"
    doc: https://chromedevtools.github.io/devtools-protocol/
    relevance: CRITICAL
  - name: "manabi harness API"
    doc: MMoMM-org/obsidian-manabi docs/live-testing.md ("Harness API")
    relevance: HIGH
```

#### Data Storage Changes

None in the plugin. Harness data lives in temp dirs and the gitignored output folder.

#### Internal API Changes

None in `src/`. Harness-internal APIs below.

#### Application Data Models

```typescript
// config.ts
interface LiveConfig {
  bin: string;                 // OBSIDIAN_BIN (default /Applications/Obsidian.app/Contents/MacOS/Obsidian)
  available: boolean;          // binary exists && HASHI_OBSIDIAN_LIVE !== "0"
  skipReason?: string;
  asar?: string;               // OBSIDIAN_ASAR
  expectVersion?: string;      // OBSIDIAN_EXPECT_VERSION
  pluginDir: string;           // HASHI_OBSIDIAN_PLUGIN_DIR (default build/)
  reviewShots: boolean;        // HASHI_OBSIDIAN_REVIEW_SHOTS=1
  keep: boolean;               // HASHI_OBSIDIAN_KEEP=1
  window: { width: number; height: number };   // HASHI_OBSIDIAN_WINDOW (default 1280x900)
  outputDir: string;           // test/obsidian-live/output/<stamp>; stamp from HASHI_OBSIDIAN_RUN_STAMP (internal, set once per run) or now
}

// fixtures.ts
type SeedPreset = "fresh" | "standard" | "upgrade";
function hashiData(preset: SeedPreset, ports: { bridge: number }, overrides?: Partial<PluginSettings>): PluginSettings | null;  // null = no data.json
type VaultFiles = Record<string /*vault-relative path*/, string | Uint8Array>;
function buildVault(preset: SeedPreset, ports: { bridge: number }, extra?: VaultFiles, overrides?: Partial<PluginSettings>): VaultFiles;   // pure file map: invented notes + data.json + extra

// vault.ts
function createTempVault(files: VaultFiles, opts: { pluginDir: string; tmpRoot?: string }): Promise<string>;  // copies build/{main.js,manifest.json,styles.css}, community-plugins.json, .obsidian/app.json {"nativeMenus": false} merged under the seed (seed keys win); aborts "run npm run build first"
function writeProfile(profileDir: string, opts: { vaultPath: string; vaultId: string; now?: number; asarPath?: string | null }): Promise<void>;  // obsidian.json updateDisabled + vault open:true; copies OBSIDIAN_ASAR

// wait.ts
function until<T>(probe: () => T | Falsy | Promise<T | Falsy>, opts: { timeoutMs: number; intervalMs?: number; what: string }): Promise<T>;  // throws "Timed out after … waiting for <what>"

// harness.ts
interface LiveSession {
  cdp: CdpClient;
  driver: Driver;
  vaultDir: string;
  appVersion: string;
  console: ConsoleTap;
  restart(mutate?: (v: VaultWriter) => Promise<void>): Promise<void>;
  close(): Promise<void>;
}
function launch(opts: { files: VaultFiles; label: string }): Promise<LiveSession>;
// LiveSession additionally carries: label, outputDir, profileDir, port, logFile, keep, syncWindows(): Promise<number>,
//   exited: Promise<void> (current launch's Obsidian process exited, or failed to spawn); launch(opts) also takes keep?: boolean (overrides HASHI_OBSIDIAN_KEEP for that launch)
// installCheckHooks(session | () => session) — per-check hooks (checkHooks.ts), re-exported by harness.ts
// new Driver({ main, lookup, vaultDir, reviewShots, onSettingsOpened? })
interface VaultWriter { write(rel: string, content: string): Promise<void>; read(rel: string): Promise<string>; remove(rel: string): Promise<void> }   // lexical + realpath confinement to the vault

// cdp.ts (addition)
interface CdpClient { send(method: string, params?: object): Promise<unknown>; evaluate<T>(expr: string): Promise<T>;
  on(method: string, cb: (params: unknown) => void): () => void; screenshot(clip?: Rect): Promise<Buffer>; close(): void; }

// rows.ts (pure)
function rowsOf(title: string): string[];            // "[007 1.5, 7.9] …" → ["1.5","7.9"]
interface RowRegistry { all: string[]; manual: string[]; automatable: string[] }   // parsed from the 007 checklist
type RowResult = "pass" | "fail" | "skip" | "missing";
function aggregate(results: { rows: string[]; state: "pass"|"fail"|"skip"; reason?: string }[], reg: RowRegistry): Map<string, { result: RowResult; reasons: string[] }>;

// standins.ts
function freePort(exclude?: readonly number[], probe?: () => Promise<number>): Promise<number>;  // ≥1024, never 23026/23027; probe injectable for tests
function holdPort(port: number): Promise<{ release(): Promise<void> }>;
function bridgeClient(port: number, token: string): Promise<{ connected: boolean; pingsAnswered: number; close(): Promise<void> }>;  // answers PING; resolves connected:false instead of rejecting
function isPortBusy(port: number): Promise<boolean>;  // only EADDRINUSE = busy; other bind errors rethrown (a broken probe fails, never skips)

// page.ts / driver.ts — search
interface SearchHits { via: string; query: string /* search input's current value */; hits: { tab: string; text: string /* name + description */ }[] }
// driver.search(query, settle?) settles on two equal reads that show `query` AND differ from `changedFrom` (default: the read taken before typing).
// A query whose hits equal the pre-typing screen therefore times out: clear first (searchActions.clearSearch) or, for an expected absence,
// anchor on a known query first (searchActions.searchAbsent: "Execution mode" → real query with changedFrom = anchor hits).

// checkHooks.ts — per-check undo + expected console entries
function undoAfter(s: UndoSession, what: string, undo: () => Promise<void>): void;   // register BEFORE the change; runs in onTestFinished (after evidence); a console error raised by the undo fails the check
function useTheme(s: ThemeSession, theme: "light" | "dark"): Promise<void>;     // always restores; throws before switching when the current theme is neither
interface CheckHooks { expectConsole(match: (e: ConsoleEntry) => boolean): void }  // entries a check causes on purpose; cleared when the next check starts; the check counts them itself

// consoleTap.ts
interface ConsoleEntry { window: string; kind: "error" | "warn" | "exception" | "log-error"; text: string; at: number }
interface ConsoleTap { mark(): number; since(mark: number): ConsoleEntry[]; attach(target: CdpClient, label: string): Promise<void>;
  detach(target: CdpClient): void; collect(): Promise<void> /* drain in-page buffers; await before since() */ }

// docScenes.ts
interface Region { describe: string; snippet: string /* in-page; measured after the frame is set up */ }   // → RegionRect { rect, mainDocument }
interface DocShot<C> { name: string /* assets/<name>.png */; scene: (ctx: C /* DocContext: driver, ports, onCleanup */) => Promise<Region>;
  hideStatusBar?: boolean /* default true */; frozenClock?: string /* ISO */; settings?: Partial<PluginSettings> /* differing settings relaunch the session (hook-disclosure: hooksPolicy "ask" is read at plugin load) */ }
// report.json entries: status "written" | "failed" (reason) | "skipped" (left out by --only); cleanupErrors per shot; summary counts cleanup errors
```

#### Integration Points

```yaml
- from: suites
  to: driver/page
  data_flow: "UI actions and assertions via app internals and DOM (all documents)"
- from: harness
  to: consoleTap
  data_flow: "attach main target + any new page target (settings window) on launch"
- from: checkHooks (afterEach, failed check or unexpected console entries)
  to: evidence
  data_flow: "screenshots + console slice + state, BEFORE driver.resetUi() (vitest 4.1.12 runs onTestFailed after afterEach)"
- from: runLog reporter
  to: rows
  data_flow: "per-test titles + states → per-row summary.md"
- from: row-coverage unit test (npm test)
  to: rows + test/obsidian-live/*.test.ts titles + 007 checklist
  data_flow: "static coverage gate without Obsidian"
- from: docShots
  to: assets/
  data_flow: "atomic write per image; failures to output/docs-shots/failed/"
```

### Implementation Examples

#### Example: launch with a seeded vault (traced)

```typescript
// settings-bridge.test.ts (shape)
describe.skipIf(!liveConfig.available)("007 IDE bridge", () => {
  let s: LiveSession; let bridgePort: number;
  beforeAll(async () => {
    bridgePort = await freePort([23026, 23027]);
    s = await launch({ label: "bridge", files: await buildVault("standard", { bridge: bridgePort }) /* data.json: ideBridgePort = bridgePort, ideBridgeEnabled false, chosenInstanceName null */ });
  });
  afterAll(() => s?.close());
  installCheckHooks(() => s);
  it("[007 7.4] status shows 1 client while a client is connected", async () => {
    await s.driver.openSettings("hashi");
    await s.driver.setToggle("Enable", true);
    const token = await s.cdp.evaluate<string>(`app.plugins.plugins["miyo-tomo-hashi"].settings.ideBridgeAuthToken`);
    const client = await bridgeClient(bridgePort, token);
    onTestFinished(() => client.close());
    await s.driver.untilSettingDesc("Status", `Running on 127.0.0.1:${bridgePort} — 1 client(s)`);
  });
});
```

Trace — fresh-seed relaunch (007 4.5): `launch(fresh)` → assert defaults → `s.restart(v => v.write(".obsidian/plugins/miyo-tomo-hashi/data.json", JSON.stringify(upgradeData)))` → harness quits Obsidian (SIGTERM, 10 s → SIGKILL), rewrites the file, relaunches the same vault with a new temp profile, re-attaches CDP + consoleTap, waits for plugin ready → assert carried-over values.

#### Example: per-row summary (traced)

Input titles/states: `[007 7.4] … pass`, `[007 7.2] … skip ("port 23027 in use")`, `[007 1.5, 7.9] … fail`, no title for 9.7.
`aggregate` → 7.4 pass; 7.2 skip (reason); 1.5 fail; 7.9 fail; 9.7 **missing**; manual rows 6.3, 6.4, 6.5, 10.2 listed under "Manual". `summary.md` (excerpt):
```
Obsidian 1.15.0 · 4 min 12 s · output: test/obsidian-live/output/2026-12-10T0912/
Isolation: OK (3 files checked, mode content+mtime)
FAIL 1.5, 7.9  → failures/1.5-open-switch-close/
SKIP 7.2 (port 23027 in use)
MISSING 9.7
Manual: 6.3, 6.4, 6.5, 10.2
```
A row covered by several checks is `fail` if any fails, `skip` only if all skip.

#### Test Examples as Interface Documentation

```typescript
// test/unit/obsidian-live/row-coverage.test.ts (runs in npm test, no Obsidian)
it("every automatable 007 row has a live check and no manual row is claimed", () => {
  const reg = loadRegistry("docs/XDD/specs/007-declarative-settings/plan/manual-qa-checklist.md");
  const checks = liveChecks("test/obsidian-live");            // {file, title}[]; throws on unreadable titles, never-running checks, empty files
  expect(coverageGaps(reg, checks.map((c) => c.title).flatMap(rowsOf))).toEqual({ uncovered: [], manualClaimed: [], unknown: [] });
  expect(automatedByProblems(reg, parseAutomatedBy(checklistMarkdown), checks)).toEqual([]);   // "Automated by" column agrees with the titles
});
```

## Runtime View

### Primary Flow

#### Primary Flow: `npm run test:obsidian`

1. vitest loads `vitest.obsidian.config.ts`; `globalSetup` (or `bannerReporter.onInit` when no test files are found) prints the output folder or the skip reason once, and fixes `HASHI_OBSIDIAN_RUN_STAMP` for the workers.
2. The run-log reporter's `onInit` (main process, before `globalSetup`) fingerprints the owner's real Obsidian config and real Hashi data (if present).
3. For each test file (sequential, one fork): `launch` builds the temp vault from the seed, writes the temp profile, spawns Obsidian with remote debugging on a free port, waits for the workspace, checks the version gate, enables the plugin, waits for readiness, attaches `consoleTap` to every window (main + settings); console errors raised during startup are warned in the run log, not attributed to a check.
4. Each check marks the console, performs actions via `driver`, asserts; `afterEach` attaches new windows, collects, writes `evidence` when the check failed or logged unexpected entries, resets the UI (notices, modals, settings), collects again, and fails the check on new unexpected console errors (including ones raised by the reset).
5. `afterAll` closes Obsidian and deletes temp dirs (unless `HASHI_OBSIDIAN_KEEP=1`).
6. Reporter writes `run.log` and `summary.md`; its `onTestRunEnd` compares the fingerprints, writes `Isolation:` lines, and sets `process.exitCode = 1` on a change or an unreadable fingerprint.

```mermaid
sequenceDiagram
    participant V as vitest
    participant H as harness
    participant O as Obsidian (temp)
    participant P as Hashi
    V->>H: launch(seed)
    H->>O: spawn --user-data-dir=tmp --remote-debugging-port
    H->>O: CDP: enable plugin, wait ready, version gate
    O->>P: onload (no Docker, bridge per seed)
    V->>H: check [007 x.y]
    H->>O: driver actions (CDP)
    O-->>H: console events (consoleTap)
    alt failure
      H->>O: evidence screenshots
    end
    V->>H: close
    H->>O: SIGTERM → cleanup temp dirs
```

### Error Handling

| Error | Handling |
|---|---|
| No Obsidian binary / `HASHI_OBSIDIAN_LIVE=0` | All live checks skipped with reason; exit 0 (F2 AC1) |
| Obsidian older than `minAppVersion` or ≠ `OBSIDIAN_EXPECT_VERSION` / asar ignored | Launch aborts before checks with both versions named (F2 AC3, F9 AC2) |
| `build/` missing | Launch aborts: "run npm run build first" |
| Plugin not loaded / readiness timeout | Check file fails with diagnose state; evidence captured |
| Ctrl-C / crash | `emergency` kills Obsidian and deletes temp dirs (F1 AC3) |
| Unexpected console error during a check | Check fails, entries listed (F3 AC4); allowlist only for recorded Obsidian-core noise; errors before the first check of a launch are warned (not attributed) |
| Default port 23027 in use (7.1/7.2) | `ctx.skip("port 23027 in use")` (F7 AC2) |
| Clipboard unavailable | `ctx.skip(reason)`; host clipboard restored in `finally` |
| Drag flake | 3 bounded attempts over 3 ways (mouse, slow mouse, HTML5 events), each verified within `DRAG_SETTLE_MS`; the helper returns `{ok, via, attempts, tried}` — the check logs `via`/`tried` and fails when `ok` is false. For "no effect" rows (9.11) `listActions.dragInPlace` reports `ok` only when at least one real mouse drag ran and the list never changed; synthetic HTML5 events alone give `ok: false` |
| Toggle click without effect | One retry after re-reading the state (`.checkbox-container.is-enabled`); the click is settled and hit-tested first, so a second click never flips the toggle back |
| Search settles on the pre-query screen | `driver.search` requires the input to show the query and the hits to differ from the pre-typing read; an expected absence uses the `searchAbsent` anchor pattern |
| Theme capture wrong (brightness) | up to 3 retakes, then reported (F5 AC2) |
| Docs shot fails | old image kept; window + state to `output/docs-shots/failed/`; exit 1 (F6 AC4) |
| Isolation fingerprint changed or unreadable | run fails (`process.exitCode = 1` from the run-log reporter), `summary.md` names the changed file; `HASHI_OBSIDIAN_ISOLATION_MTIME=0` compares content only (F1 AC1, KPI) |
| Asar download problem | script stops (https-only, host allowlist per redirect, size caps, timeouts); no partial file |

### Complex Logic (if applicable)

**Free-port policy (F7):** `freePort` listens on port 0 on 127.0.0.1, reads the assigned port, closes, rejects 23026/23027/<1024, retries up to 5 times. Seeds use it for `ideBridgePort`; the exception is the docs vault, which uses the fixed port `DOCS_BRIDGE_PORT` = 23030 (`docsVault.ts`), because a random port would change the settings screenshot on every run (no docs scene starts the bridge, so the port is never bound; `obsidian:open --docs` uses it too). Only 7.1/7.2 (default port) use 23027 and first probe it with `holdPort`-style listen; busy → skip.

**Console attribution:** `mark()` before each check; after it `await collect()` (merges in-page-only entries, de-duplicated against the CDP stream), then `since(mark)`; entries from any attached window count; `detach` only closed windows. New page targets (settings window) are discovered by polling `/json/list` after each settings open and attached once. `afterEach` order: syncWindows → collect → since(mark) → evidence → resetUi → collect again (entries raised by the reset are attributed to the same check) → fail.

## Deployment View

### Single Application Deployment
- **Environment:** maintainer's macOS host, Obsidian ≥ 1.14.4 installed; Node 24; repo checkout. Container/CI: harness unit tests only.
- **Configuration:** env vars listed in `LiveConfig`; nothing persisted.
- **Dependencies:** none new (jiti 2.7.0, vitest 4.1.12 existing).
- **Performance:** full run < 10 min (9 launches ≈ 2–3 min startup); docs run ≈ 2–3 min.

### Multi-Component Coordination (if applicable)
None.

## Cross-Cutting Concepts

### Pattern Documentation
```yaml
- pattern: MiYo live harness (obsidian-manabi / obsidian-story-forge)
  relevance: CRITICAL
  why: "Ported; same env conventions; skip-by-default"
- pattern: Row-traceable checks (manabi test/traceability.test.ts idea)
  relevance: HIGH
  why: "Titles carry row ids; static coverage test in npm test"
```

New patterns created: console-error capture across Obsidian windows and per-row QA summary (not present in the sibling harnesses).

### User Interface & UX (if applicable)

Developer-facing only: terminal output (vitest default reporter), `summary.md`, review/failure screenshots, `docs/live-testing.md`.

#### UI Visualization Guide

```
$ npm run test:obsidian
[obsidian-live] output: test/obsidian-live/output/2026-12-10T0912/
 ✓ selftest (3)    ✓ settings-layout (15)   ↓ settings-fresh (1 skipped: 7.2 port 23027 in use)
 ...
Summary: 88 pass · 0 fail · 1 skip · 0 missing · manual: 6.3, 6.4, 6.5, 10.2
```

### System-Wide Patterns
- **Security:** CDP bound to 127.0.0.1; temp profile `updateDisabled`; asar download hardened (https, host allowlist, caps); no secrets (bridge token is per-temp-vault).
- **Error handling:** see Runtime View.
- **Performance:** single fork, wait-for-condition; fixed pauses (`wait.sleep`) only for settle/hold steps of an action (drag holds and verify polling, theme probe interval, review retakes, window settle), never to wait for state.
- **Logging:** run log + Obsidian stdout per launch in the output folder; no telemetry.

### Multi-Component Patterns (if applicable)
n/a.

## Architecture Decisions

- [x] **ADR-1 Port the sibling CDP harness (no WebdriverIO/Playwright)**
  - Choice: adapt manabi's `test/live/*` into `test/obsidian-live/` (MIT, same owner; per-file source header + `THIRD_PARTY_NOTICES.md` entry); drop manabi-specific modules (IME, mobile, perf, linker, mockups, seed-test-vault, viewport tiling).
  - Rationale: proven on Obsidian 1.15 declarative settings + search; zero dependencies; one MiYo approach.
  - Trade-offs: ~3k LOC to own; relies on Obsidian internals (`app.*`) like the siblings.
  - User confirmed: 2026-12-09

- [x] **ADR-2 Names and isolation from the existing suites**
  - Choice: `test/obsidian-live/`, `vitest.obsidian.config.ts`, `npm run test:obsidian`, `docs:screenshots`, `obsidian:open`; env prefix `HASHI_OBSIDIAN_*` + shared unprefixed `OBSIDIAN_BIN/ASAR/EXPECT_VERSION`; `vitest.config.ts` excludes `test/obsidian-live/**`; harness unit tests live in `test/unit/obsidian-live/` (node env docblock; `page.test.ts` jsdom).
  - Rationale: CON-2; `npm test`/CI never launch Obsidian (F2) while CI still type-checks and unit-tests the harness.
  - User confirmed: 2026-12-09

- [x] **ADR-3 jiti as script runner (no vite-node)**
  - Choice: `jiti scripts/<x>.ts` with thin shims over `test/obsidian-live/*`; `fetch-obsidian-asar.mjs` via plain `node`.
  - Rationale: jiti 2.7.0 already pinned (probe verified TS, `import.meta.url`, argv, global WebSocket); story-forge uses it; Constitution: no new deps.
  - Trade-offs: no vite aliases → scripts must not import `src/` modules that import `obsidian` (only `src/types`, `src/ide-bridge/frame|handshake` are pure).
  - User confirmed: 2026-12-09

- [x] **ADR-4 Vitest 4 live config: one fork, one Obsidian launch per test file, `restart()` for relaunches**
  - Choice: `pool: "forks"`, `maxWorkers: 1`, `fileParallelism: false`, no shuffle, `retry: 0`, 90 s test / 270 s hook timeouts (hook covers the summed launch/restart waits; a check calling `restart` sets `RESTART_TEST_TIMEOUT_MS`), `globalSetup` banner; each file launches its own seeded instance, plus one launch per `describe` block where PRD Rule 2 needs a distinct starting state (fresh: defaults / first token mint / restore; bridge: port-holder 7.5; carry-over: 9.19 delete) — ~13 launches + 1 restart; `restart(mutate)` for in-file relaunch with a different seed.
  - Rationale: vitest 4 has no `singleFork`; per-file launch makes files order-independent (PRD Rule 2) and keeps the run < 10 min. The discovery check overrides its test timeout; `hookTimeout` covers the summed launch waits (`lifecycle.TIMEOUTS`) so the harness's own diagnose fires first.
  - Trade-offs: ~2–3 min cumulative startup vs. a shared session; the extra per-block launches are checked against the < 10 min target in T5.2.
  - User confirmed: 2026-12-09

- [x] **ADR-5 Seeds as TypeScript file maps; never the real QA vault**
  - Choice: presets `fresh` (no data.json), `standard` (defaults + free bridge port + fixed invented token), `upgrade` (`settings_version: 2`, all 13 editable settings non-default, bridge enabled on a free port, list entries incl. a missing folder → covers 4.1 + 9.19); notes/folders invented; 9.20 uses the pre-anonymised `test/fixtures/suggestions/1115.json` + invented `.md`; docs demo vault in `docsVault.ts`; a unit test validates the demo instruction JSON against Hashi's schema validator.
  - Rationale: CON-4; `.gitignore` ignores all `data.json` (a committed vault folder would need negations); drift guard against Tomo schema changes.
  - User confirmed: 2026-12-09

- [x] **ADR-6 Row traceability: ids in titles, checklist as registry, static coverage gate, per-row summary**
  - Choice: titles `[007 x.y(, x.y)] …`; `rows.ts` parses titles and the 007 checklist (93 ids; manual = 6.3, 6.4, 6.5, 10.2); `row-coverage.test.ts` in `npm test` fails on missing / unknown / manual-claimed rows; reporter writes `summary.md` (pass/fail/skip/missing per row, manual list always); the checklist gets an "Automated by" column.
  - Rationale: F3 AC1/AC3, F8 AC2; coverage is guaranteed in the container where checks can't run.
  - Trade-offs: vitest tags not used (strictTags would need 89 declared tags).
  - User confirmed: 2026-12-09

- [x] **ADR-7 Console-error capture and failure evidence (new beyond manabi)**
  - Choice: CDP event bus (`Runtime.consoleAPICalled`, `Runtime.exceptionThrown`, `Log.entryAdded`) on every window target + in-page tap (`console.error`, `error`, `unhandledrejection` in every document); per-check mark/since; unexpected `error`/`exception`/`log-error` entries fail the check (`warn` is recorded for evidence only) (allowlist recorded from the first host run); `afterEach` (`checkHooks.ts`) writes `evidence` (main + settings window screenshots, console slice, state JSON) for a failed check (`task.result.state === "fail"`) before `resetUi` — vitest 4.1.12 runs `onTestFailed` after `afterEach`; startup errors before the first check are warned, not attributed. Scoped exception: a check that causes a console error on purpose (7.5 busy port) declares it with `hooks.expectConsole(match)` (narrow matcher, cleared at the next check) and asserts the count itself; everything else still fails.
  - Rationale: F3 AC4, F4; settings may live in a separate window.
  - User confirmed: 2026-12-09

- [x] **ADR-8 Coexistence and host side effects**
  - Choice: free-port policy for the bridge (never 23026/23027 except the default-port rows, which skip when 23027 is busy; the docs vault uses the fixed `DOCS_BRIDGE_PORT` 23030, never bound because no docs scene starts the bridge); stand-ins started/stopped per check (WS client answers PING; port holder); clipboard saved/restored around 7.6 with focus emulation; 6.2 asserts only that the picker opens (read-only Docker list); the run-log reporter fingerprints the owner's real `obsidian.json` and real Hashi `data.json` in `onInit` and compares in `onTestRunEnd` (`isolationGate.ts`), failing the run via `process.exitCode` (a globalSetup teardown cannot fail a vitest 4 run); the self-test additionally scans the repo tree for files written since its launch (excluding output, `.obsidian-cache`, `test/Hashi/.obsidian`).
  - Rationale: F7, F1 AC1, CON-6.
  - User confirmed: 2026-12-09

- [x] **ADR-9 Docs screenshots pipeline**
  - Choice: port `docShots` (1200×800, light theme, clean-state CSS, `--only`, atomic write, old image kept on failure, `report.json`, exit 1 on failure) writing `assets/<name>.png`; 12 Hashi scenes on the invented docs vault; executor/hook scenes use a `.cjs` gate hook (released via `window.__hashiDocGate`) to hold the progress state; **frozen clock** (owner decision) during the executor-progress, executor-summary and run-log shots (page-side Date/performance shim, restored by cleanup) so images are byte-stable; **橋 states real** — the executor indicator (`src/ui/statusBar.ts`): idle, running (held by the gate hook), error (a run with a failing action, captured inside the ~10 s error window) — composed into one strip; **友 states staged via CSS classes** (owner decision) for connected/reconnecting with the real disconnected state — the doc caption/alt text says the strip is staged. The 12 shots are the generated subset of `assets/`; other linked images stay hand-made. A shot's `settings` can force a relaunch; `report.json` also lists shots skipped by `--only`.
  - Rationale: F6 ACs; owner decisions 2026-12-09.
  - Trade-offs: 友 strip is a mock-up of two states; frozen clock depends on the executor reading time through `Date`/`performance` (verified in discovery).
  - User confirmed: 2026-12-09

- [x] **ADR-10 Version pin and open command**
  - Choice: port `scripts/fetch-obsidian-asar.mjs` unchanged (cache `.obsidian-cache/` gitignored; hosts github.com, release-assets/objects/raw.githubusercontent.com — host only) + `version.ts` gate; `npm run obsidian:open [--empty|--docs|--keep]` via `openSession` (no flag = standard seeded vault; `--empty` = only Hashi's data.json; `--empty` with `--docs` and unknown flags are usage errors; `--help`; arguments are validated before the availability check; without `--keep`, `HASHI_OBSIDIAN_KEEP` still applies).
  - Rationale: F9, F10; "asar only upgrades" documented (exact 1.14.4 needs that installer via `OBSIDIAN_BIN`).
  - User confirmed: 2026-12-09

- [x] **ADR-11 Discovery self-test for host unknowns**
  - Choice: `selftest.test.ts` logs (not asserts) on the first host run: settings window separate or not, settings-search classes, declarative control commit event, list drag mechanism, inline-error element, executor time source, plus notice, suggest-popup, list-entry and clipboard markup/paths; the block goes verbatim into `run.log`; results recorded in `docs/ai/memory/tools.md`; helpers carry fallbacks for each.
  - Rationale: these cannot be verified in the container; the first host run turns them into facts before suites are trusted.
  - User confirmed: 2026-12-09

## Quality Requirements

- **Coverage:** 89/89 automatable 007 rows mapped to checks (static gate in `npm test`).
- **Stability:** 3 consecutive green full runs on the host before 007 merges.
- **Duration:** full live run < 10 min; docs run < 5 min.
- **Isolation:** zero changes to fingerprinted host files; zero files outside temp dirs, `test/obsidian-live/output/`, `assets/` (docs run only) (self-test proves it for the repo tree; the owner's profile is covered by the `obsidian.json` fingerprint only).
- **Hygiene:** `npm run build` (type-check incl. harness), `npm test`, `npm run lint` green in the container; live suite skips there with exit 0.

## Acceptance Criteria

**Isolation (PRD F1)**
- [ ] WHEN a live run starts, THE SYSTEM SHALL use a new temp profile (`updateDisabled`) and a temp vault built from the seed, and SHALL leave the owner's profile, vaults and Hashi data unchanged (isolation fingerprint) (F1 AC1)
- [ ] THE SYSTEM SHALL enable Hashi in the temp vault without a restricted-mode prompt and load the current `build/` output (F1 AC2)
- [ ] WHEN a run ends, fails or is interrupted, THE SYSTEM SHALL terminate Obsidian and delete temp dirs unless keep is set (F1 AC3)
- [ ] THE SYSTEM SHALL seed `chosenInstanceName: null` and a free bridge port so Hashi makes no Docker contact at load and writes only inside the temp vault/profile (F1 AC4)

**Skip (F2)**
- [ ] IF no Obsidian binary is found or `HASHI_OBSIDIAN_LIVE=0`, THEN THE SYSTEM SHALL skip all live checks with the reason and exit 0 (F2 AC1)
- [ ] THE SYSTEM SHALL exclude `test/obsidian-live/**` from `npm test` and CI (F2 AC2)
- [ ] IF the Obsidian version is below `minAppVersion`, THEN THE SYSTEM SHALL abort before checks naming both versions (F2 AC3)

**Checks (F3)**
- [ ] THE SYSTEM SHALL run one check (or shared check) per automatable 007 row, each title carrying its row ids, and the static coverage test SHALL fail on any missing row (F3 AC1)
- [ ] WHEN a row needs a connected client or occupied port, THE SYSTEM SHALL start the stand-in inside that check and stop it afterwards (F3 AC2)
- [ ] WHEN a run finishes, THE SYSTEM SHALL write a per-row summary incl. the manual rows 6.3, 6.4, 6.5, 10.2 (F3 AC3)
- [ ] WHEN an uncaught error or console error occurs in any Obsidian window during a check, THE SYSTEM SHALL fail that check and list the entries (F3 AC4)

**Evidence (F4)**
- [ ] WHEN a check fails, THE SYSTEM SHALL save main- and settings-window screenshots and the console slice under `output/<stamp>/failures/<row>-<slug>/` (F4 AC1)
- [ ] THE SYSTEM SHALL write `run.log` per live run into the gitignored output folder — none when every check skips because Obsidian is unavailable (F4 AC2)

**Review shots (F5)**
- [ ] WHILE review shots are enabled, THE SYSTEM SHALL save the listed review screenshots named after their rows (F5 AC1); verify each theme by brightness with up to 3 retakes (F5 AC2); and take none when disabled (F5 AC3)

**Docs shots (F6)**
- [ ] THE SYSTEM SHALL write the 12 named images to `assets/` (F6 AC1), byte-stable across runs via fixed size, light theme, clean-state CSS and frozen clock (F6 AC2), honour `--only` (F6 AC3), keep the old image and report on failure (F6 AC4), and use only invented demo content (F6 AC5)

**Coexistence (F7)**
- [ ] THE SYSTEM SHALL start the bridge only on a free non-default port (F7 AC1); skip the default-port check when 23027 is busy (F7 AC2); and assert only that the instance picker opens (F7 AC3)

**Docs (F8)**
- [ ] `docs/live-testing.md` SHALL cover prerequisites, commands, options, output and adding a check (F8 AC1); the 007 checklist SHALL show "Automated by" per row (F8 AC2)

**Version pin (F9)**
- [ ] WHEN `OBSIDIAN_ASAR` is set, THE SYSTEM SHALL use it and report the tested version (F9 AC1); IF the asar is ignored (older than the installer), THEN abort with an explanation (F9 AC2)

**Open (F10)**
- [ ] `npm run obsidian:open` SHALL open a seeded temp instance until closed, then clean up (F10 AC1); `--empty` SHALL open with only Hashi (F10 AC2)

## Risks and Technical Debt

### Known Technical Issues
- Host-only unknowns (ADR-11): settings window mode and search classes on 1.14.4, declarative control commit event, drag mechanism, inline-error element, executor time source.
- Obsidian internals (`app.*`) are undocumented and may change between versions.

### Technical Debt
- ~3k LOC harness duplicated across MiYo plugins (shared package deferred).
- 友 status-bar strip partly staged (ADR-9).
- File size (Constitution L2 ~300–500 LOC): `page.ts` ~700, `driver.ts` ~577 and `pageActions.ts` 589 lines. Follow-up: split `page.ts` into settings/search/list/modal snippet modules and move `driver.ts` search/list/clipboard/disk-read methods into `searchActions`/`listActions`/own modules. `driver.ts` imports `searchSettler` from `checks.ts` (pure, type-only reverse imports, no cycle) — move it next to the driver in that split.
- `coverage.ts` tells a regex literal from division by a preceding-token heuristic, not a full JS lexer; a misread fails closed (the dropped check's row shows as uncovered).

### Implementation Gotchas
- vitest 4: no `poolOptions.singleFork`; use `maxWorkers: 1` + `fileParallelism: false`.
- vitest 4.1.12 runs `onTestFailed` AFTER `afterEach` (@vitest/runner runTest) — evidence is written from `afterEach` before `resetUi`.
- A throwing globalSetup teardown only logs in vitest 4 (exit 0) — run-wide gates live in a reporter (`onInit` / `onTestRunEnd` + `process.exitCode`).
- The bridge server reaps clients after 30 s without PONG — stand-in must answer PING.
- `navigator.clipboard.writeText` rejects in an unfocused document — `Emulation.setFocusEmulationEnabled` on the settings target.
- CDP input to the main target does not reach a separate settings window — use the marked-target second client (`capture.ts`).
- `HASHI_DEPLOY_VAULT` builds deploy into the real QA vault — docs must say: plain `npm run build` before live runs.
- Unit tests must not import `harness.ts` (module scope reads env/FS) — nor `docShots.ts`/`openSession.ts`, which import it; their pure parts live in `docShotsPlan.ts`/`openArgs.ts`/`launchArgs.ts`.
- `WsServer` uses `window.setTimeout/setInterval` — node-env unit tests need a `window`→`globalThis` shim; use its `pingIntervalMs` option instead of fake timers. `IdeBridge.ts` imports `obsidian` (via the editor adapter) — stand-in tests use `WsServer` directly.
- The DOM `WebSocket` type cannot send headers — the bridge stand-in uses a raw `node:net` upgrade with `frame`/`handshake` (as `test/integration/ide-bridge.e2e.test.ts`); only the CDP client uses the global `WebSocket`.
- Temp vaults get `.obsidian/app.json` `{"nativeMenus": false}` (merged with any seed, seed keys win): on macOS a null `nativeMenus` means native Electron menus, which never reach the DOM, so menu checks and the file-menu docs shot cannot see them.
- `settingsPersistence` migrates `settings_version` 2 → 3 on load — carry-over checks assert values, not the on-disk version.
- Hashi dials Docker via Node `http` on a socket path (invisible to CDP) — "no Docker contact" is asserted via its precondition (`chosenInstanceName` null, connection state idle).
- `npm run lint` covers `src/` only — `tsc` (`npm run build`) is the static gate for harness code.
- The ignored-asar case is detected by the version gate: the expected version is derived from the `OBSIDIAN_ASAR` file name when `OBSIDIAN_EXPECT_VERSION` is unset.
- Possible CodeQL notes on `spawn(OBSIDIAN_BIN)` and the asar download (same as manabi) — review on the first PR.

## Glossary

### Domain Terms

| Term | Definition | Context |
|------|------------|---------|
| Row | One line of spec 007's QA checklist (e.g. 7.4) | Traceability |
| Manual rows | 6.3, 6.4, 6.5 (Docker/Tomo) and 10.2 (installer) | Summary |
| Seed | File map a temp vault is built from (`fresh`/`standard`/`upgrade`, docs vault) | Fixtures |

### Technical Terms

| Term | Definition | Context |
|------|------------|---------|
| CDP | Chrome DevTools Protocol — remote control of Obsidian's Electron renderer | Harness |
| Temp profile | Throw-away `--user-data-dir` with its own `obsidian.json` | Isolation |
| asar | Obsidian's app package; can upgrade the installer's bundled version | Version pin |
| Stand-in | Local helper a check starts (WS client, port holder) | 007 rows 7.4/7.5/7.8/7.9 |

### API/Interface Terms

| Term | Definition | Context |
|------|------------|---------|
| `launch` / `restart` | Start a seeded temp Obsidian / relaunch it with edited files | harness |
| `rowsOf` / `aggregate` | Parse row ids / build the per-row summary | rows |
| `freePort` | Free loopback port excluding 23026/23027 | standins |
