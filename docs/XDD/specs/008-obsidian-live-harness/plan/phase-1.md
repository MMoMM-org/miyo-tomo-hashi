---
title: "Phase 1: Harness foundation"
status: completed
version: "1.0"
phase: 1
---

# Phase 1: Harness foundation

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/Building Block View/Components]` — component table and responsibility matrix
- `[ref: SDD/Building Block View/Directory Map]`
- `[ref: SDD/Interface Specifications/Application Data Models]` — `LiveConfig`, `SeedPreset`, `VaultFiles`, `CdpClient`, `rowsOf`, `RowRegistry`, `aggregate`, `freePort`, `holdPort`, `bridgeClient`, `ConsoleTap`
- `[ref: SDD/Runtime View/Error Handling]`
- `[ref: SDD/Runtime View/Complex Logic]` — free-port policy, console attribution
- `[ref: SDD/Constraints]` — CON-2..CON-6

**Key Decisions**:
- ADR-1 port with per-file source header; ADR-2 names + `npm test` exclusion; ADR-4 vitest 4 live config; ADR-5 seed presets; ADR-6 rows; ADR-7 console capture/evidence; ADR-8 free ports + isolation fingerprint.
- Everything in this phase is container-testable: unit tests live in `test/unit/obsidian-live/` and run in `npm test`. Unit tests must not import `harness.ts` (module-scope env/FS reads).
- `vitest.config.ts` defaults to jsdom: every harness unit test except in-page snippet tests starts with `// @vitest-environment node` (jsdom's `WebSocket` would replace Node's).
- `npm run lint` covers `src/` only; `npm run build` (tsc over `test/**`) is the static gate for harness code.

**Dependencies**:
- None (first phase). Branch `feat/obsidian-live-harness`.

---

## Tasks

Establishes the configuration, transport, seeding, traceability and stand-in building blocks the live suites need — all verified without Obsidian.

- [x] **T1.1 Live suite wiring, config and version gate** `[activity: build-tooling]`

  1. Prime: manabi `test/live/config.ts`, `version.ts`, `vitest.live.config.ts`; story-forge `test/live/globalSetup.ts` `[ref: SDD/ADR-2, ADR-4; SDD/Project Commands]`
  2. Test: `config` resolves `OBSIDIAN_BIN` default/override, `available=false` with a skip reason when the binary is missing or `HASHI_OBSIDIAN_LIVE=0`, parses `HASHI_OBSIDIAN_WINDOW`, `REVIEW_SHOTS`, `KEEP`, `PLUGIN_DIR`, builds a timestamped `outputDir`; `version` compares semver, rejects below `minAppVersion` (read from `manifest.json`) naming both versions, rejects a mismatch with `OBSIDIAN_EXPECT_VERSION`, and derives the expected version from the `OBSIDIAN_ASAR` file name when `OBSIDIAN_EXPECT_VERSION` is unset (so an ignored asar is detected); `vitest.config.ts` excludes `test/obsidian-live/**` (assert via the resolved include/exclude)
  3. Implement: `test/obsidian-live/{config,version,globalSetup}.ts` with `test/unit/obsidian-live/{config,version,vitest-exclude}.test.ts`; the `CdpClient` interface (SDD Application Data Models) as a type-only `test/obsidian-live/types.ts` so T1.2 and T1.6 share it; `vitest.obsidian.config.ts` (forks, `maxWorkers: 1`, `fileParallelism: false`, `retry: 0`, 90 s / 120 s timeouts, globalSetup); exclude in `vitest.config.ts`; `package.json` script `test:obsidian` (no new deps); `.gitignore` adds `test/obsidian-live/output/` and `.obsidian-cache/`; `THIRD_PARTY_NOTICES.md` entry for the obsidian-manabi harness (MIT)
  4. Validate: `npm run build`, `npm test`, `npm run lint` green; `npm run test:obsidian` in the container exits 0 and prints the skip reason
  5. Success: live suite skips with reason and exit 0 `[ref: PRD/F2 AC1]`; never part of `npm test` `[ref: PRD/F2 AC2]`; version gate message names both versions `[ref: PRD/F2 AC3]`, `[ref: PRD/F9 AC2]`

- [x] **T1.2 CDP client with event bus, emergency cleanup and waits** `[activity: backend-integration]` `[parallel: true]`

  1. Prime: manabi `test/live/cdp.ts`, `emergency.ts`, `cleanups.ts`, `live-unit/cdp.test.ts`, `cdp.socket.test.ts`, `emergency.test.ts` `[ref: SDD/Interface Specifications/Application Data Models — CdpClient]`
  2. Test: request/response id matching, error responses reject, `evaluate` unwraps values and surfaces exceptions; `on(method)` delivers events and the returned unsubscribe stops delivery; socket close rejects pending calls; emergency handler kills the registered process and deletes registered temp dirs once on SIGINT/exit; cleanup stack runs LIFO and continues after a failing step; `wait.until` resolves on condition and times out with a message
  3. Implement: `test/obsidian-live/{cdp,emergency,cleanups,wait}.ts` (Node global `WebSocket`, no deps) with the event bus addition
  4. Validate: unit tests in `test/unit/obsidian-live/{cdp,emergency,cleanups,wait}.test.ts` green; build + lint
  5. Success: Ctrl-C/crash path terminates Obsidian and removes temp dirs `[ref: PRD/F1 AC3]`; CDP events available to `consoleTap` `[ref: SDD/ADR-7]`

- [x] **T1.3 Temp vault, temp profile and seed presets** `[activity: data-architecture]` `[parallel: true]`

  1. Prime: manabi `test/live/vault.ts`, `fixtures.ts`, `live-unit/vault.test.ts`; Hashi `src/types/index.ts` (`DEFAULT_SETTINGS` at :160, `settings_version` 3, defaults `chosenInstanceName: null`, `ideBridgePort: 23027`), `src/connection/settingsPersistence.ts` (2 → 3 migration), `esbuild.config.mjs` output `[ref: SDD/ADR-5; SDD/Application Data Models — SeedPreset, VaultFiles, hashiData]`
  2. Test: `buildVault` returns the file map; `createTempVault` writes it, copies `build/{main.js,manifest.json,styles.css}` into `.obsidian/plugins/miyo-tomo-hashi/`, writes `community-plugins.json`, and aborts with "run npm run build first" when `build/` is missing; profile writes `obsidian.json` with `updateDisabled: true` and the vault entry `open: true`; `hashiData("fresh")` → `null`; `"standard"` → defaults + given bridge port + invented token + `chosenInstanceName: null`; `"upgrade"` → `settings_version: 2`, all 13 editable settings non-default, bridge enabled on the given port, list entries incl. a missing folder; no preset uses 23026/23027; seed paths never point into `test/Hashi/`
  3. Implement: `test/obsidian-live/{vault,fixtures}.ts` (value import of `DEFAULT_SETTINGS` — `src/types` has no `obsidian` dependency; seeds are built in code because `.gitignore` ignores every `data.json`)
  4. Validate: `test/unit/obsidian-live/{vault,fixtures}.test.ts` green; build + lint
  5. Success: temp vault holds only seeded files + fresh build with the plugin enabled `[ref: PRD/F1 AC2]`; seeds guarantee no Docker contact and a free bridge port `[ref: PRD/F1 AC4]`, `[ref: PRD/F7 AC1]`

- [x] **T1.4 Row traceability and run reporter** `[activity: domain-modeling]` `[parallel: true]`

  1. Prime: 007 `manual-qa-checklist.md` (row id format, manual rows); manabi `runLog.ts`, `live-unit/runLog.test.ts` `[ref: SDD/ADR-6; SDD/Implementation Examples — per-row summary (traced)]`
  2. Test: `rowsOf("[007 1.5, 7.9] …")` → `["1.5","7.9"]`, no prefix → `[]`; `loadRegistry` on the real checklist → 93 ids, manual = `6.3, 6.4, 6.5, 10.2`, 89 automatable; `aggregate` reproduces the SDD trace (fail if any fails, skip only if all skip, missing for uncovered automatable rows, manual listed); reporter writes `run.log` and `summary.md` with header (Obsidian version, duration, output folder), FAIL/SKIP/MISSING lines with failure-folder links, and the manual list always
  3. Implement: `test/obsidian-live/rows.ts` (pure), `test/obsidian-live/runLog.ts` (vitest reporter; registered in `vitest.obsidian.config.ts`)
  4. Validate: `test/unit/obsidian-live/{rows,runLog}.test.ts` green; build + lint
  5. Success: per-row summary incl. the 4 manual rows `[ref: PRD/F3 AC3]`; run log written to the gitignored output folder `[ref: PRD/F4 AC2]`

- [x] **T1.5 Stand-ins: free port, port holder, bridge client** `[activity: backend-integration]` `[parallel: true]`

  1. Prime: `src/ide-bridge/{wsServer,handshake,frame}.ts` (`IdeBridge.ts` imports `obsidian` — do not use it), `wsServer.ts` `pingIntervalMs` option and its `window.*` timers, `test/unit/ide-bridge/wsServer.test.ts`, `test/integration/ide-bridge.e2e.test.ts:82-120` (raw `node:net` upgrade client) `[ref: SDD/ADR-8; SDD/Complex Logic — free-port policy; SDD/Application Data Models — standins]`
  2. Test: `freePort` returns a bindable port ≥ 1024, never 23026/23027 or an excluded port, retries up to 5; `holdPort` makes a second listen on that port fail with EADDRINUSE and `release()` frees it; `bridgeClient` connects to Hashi's real `WsServer` started in-test (short `pingIntervalMs`; a local `window`→`globalThis` shim in the test file, not imported from `test/live/`) with the `x-claude-code-ide-authorization` header, reports `connected`, answers PING (stays connected past several ping intervals), rejects/reports not connected on a wrong token, `close()` disconnects
  3. Implement: `test/obsidian-live/standins.ts` — `bridgeClient` is a raw `node:net` HTTP upgrade using `src/ide-bridge/frame|handshake` (the DOM-typed global `WebSocket` cannot send headers); no `obsidian` import
  4. Validate: `test/unit/obsidian-live/standins.test.ts` green; build + lint
  5. Success: stand-ins provide the connected-client and occupied-port conditions locally `[ref: PRD/F3 AC2]`; free-port policy protects the owner's bridge `[ref: PRD/F7 AC1]`

- [x] **T1.6 Console tap, failure evidence and isolation fingerprint** `[activity: backend-integration]` `[parallel: true]` (uses the `CdpClient` type from T1.1's `types.ts`, not T1.2's implementation)

  1. Prime: CDP `Runtime.consoleAPICalled`, `Runtime.exceptionThrown`, `Log.entryAdded` `[ref: SDD/ADR-7, ADR-8; SDD/Complex Logic — console attribution; SDD/Application Data Models — ConsoleTap]`
  2. Test: `consoleTap` with a fake `CdpClient` records error/warn/exception/log-error entries per window label, `mark()/since()` slices per check, an allowlist filters recorded Obsidian-core noise, attaching the same target twice is a no-op; in-page tap snippet (string) installs `console.error`/`error`/`unhandledrejection` hooks idempotently (jsdom); `evidence` writes `failures/<row>-<slug>/` with screenshots from injected capture functions, `console.txt`, `state.json`, and survives a capture that throws; `isolation` fingerprints a given set of files (hash + mtime), reports none changed, names a changed/created/deleted file, and treats an absent real Hashi `data.json` as a valid state
  3. Implement: `test/obsidian-live/{consoleTap,evidence,isolation}.ts`
  4. Validate: `test/unit/obsidian-live/{consoleTap,evidence,isolation}.test.ts` green; build + lint
  5. Success: console errors attributable per check `[ref: PRD/F3 AC4]`; failure screenshot + console slice saved `[ref: PRD/F4 AC1]`; owner profile/Hashi data change detected `[ref: PRD/F1 AC1]`

- [x] **T1.7 Phase Validation** `[activity: validate]`

  - `npm run build`, `npm test`, `npm run lint` green; `npm run test:obsidian` skips with exit 0. Every ported file has a source header. Drift check against SDD components `config`, `version`, `vault`, `fixtures`, `cdp`, `emergency`, `cleanups`, `rows`, `runLog`, `standins`, `consoleTap`, `evidence`, `isolation`, `globalSetup`.
