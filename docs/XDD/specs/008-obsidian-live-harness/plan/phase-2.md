---
title: "Phase 2: Launch and driving layer"
status: completed
version: "1.0"
phase: 2
---

# Phase 2: Launch and driving layer

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/Application Data Models — LiveSession, launch, restart]`
- `[ref: SDD/Runtime View/Primary Flow]` and sequence diagram
- `[ref: SDD/Runtime View/Error Handling]` — readiness timeout, build missing, unexpected console error
- `[ref: SDD/Implementation Examples — launch with a seeded vault (traced)]` incl. the fresh-seed relaunch trace
- `[ref: SDD/Implementation Gotchas]` — separate settings window, clipboard focus emulation, `afterEach` evidence ordering (vitest 4.1.12 runs `onTestFailed` after `afterEach`), Docker dial invisible to CDP
- `[ref: SDD/ADR-11]` — discovery self-test

**Key Decisions**:
- Order: in-page snippets (T2.1) → driver (T2.2) → harness, which builds `LiveSession.driver` (T2.3) → self-test (T2.4).
- ADR-4 one launch per test file, `restart(mutate)` for reseeding (SIGTERM → 10 s → SIGKILL, rewrite files, new temp profile, re-attach CDP + consoleTap).
- ADR-7 consoleTap attaches to the main target and to any new page target (settings window) discovered via `/json/list` after each settings open; an `afterEach` hook fails the check on new unexpected console entries; `afterEach` writes evidence for a failed check before resetting the UI (vitest 4.1.12 runs `onTestFailed` after `afterEach`), then re-collects; startup console errors are warned, not attributed.
- ADR-11 helpers carry fallbacks for host unknowns (settings window mode, search classes, control commit event, drag mechanism, inline-error element, executor time source); `selftest` logs which path was taken.
- Live code runs only on the host; in the container it is type-checked by `npm run build` and its pure parts are unit-tested (node docblock; jsdom for snippet tests). Unit tests never import `harness.ts`.
- Phase 1 integration contracts (from the Phase 1 drift check): the harness prints `obsidianVersionLine(appVersion)` (runLog.ts) after launch so `summary.md` names the version; each check does `console.mark()` → … → `await console.collect()` → `since(mark)`; `afterEach` fails only on `error`/`exception`/`log-error` (`warn` is evidence only); `detach` only closed windows; evidence uses `failureDirName` via `writeEvidence` (returns the folder it wrote); the isolation fingerprint compares sha256+size+mtime — if the owner's running Obsidian rewrites its own `obsidian.json` during a run (mtime-only change), set `HASHI_OBSIDIAN_ISOLATION_MTIME=0` (content-only comparison, implemented in `isolationGate.ts`) — decided at the discovery run (T5.2).

**Dependencies**:
- Phase 1 complete (config, types, vault, fixtures, cdp, emergency, cleanups, wait, consoleTap, evidence, isolation).

---

## Tasks

Enables a seeded temporary Obsidian to be launched, driven, captured and closed — the API every live suite and the docs pipeline use.

- [x] **T2.1 Page snippets** `[activity: frontend-ui]`

  1. Prime: manabi `test/live/page.ts`, `live-unit/page.test.ts`; Hashi `src/settings/{definitions,rows,lists,hashiIcon,SettingsTab,HeaderSection,settingValues}.ts` (names, classes `.hashi-settings-header` rows.ts:100, `.hashi-ide-bridge-token-row` rows.ts:138, status strings), `src/ui/statusBar.ts`, `src/ui/status-bar/StatusBarIcon.ts` `[ref: SDD/Components — page]`
  2. Test (jsdom, `test/unit/obsidian-live/page.test.ts`): snippets search all documents (main + settings window); find a setting row by name within the Hashi tab and read its description/control value; find search hits and the nav icon; read status-bar items (友 and 橋 state classes); detect open modals; clean-state CSS injection is idempotent and removable; in-page console tap install is idempotent; each snippet returns serialisable data and tolerates a missing element (returns null, does not throw)
  3. Implement: `test/obsidian-live/page.ts` — string-producing snippet builders, Hashi selectors, ADR-11 fallbacks (settings window vs. modal; search hit classes)
  4. Validate: jsdom tests green; `npm run build`
  5. Success: checks can locate every surface named in 007 rows in either settings mode `[ref: PRD/F3 AC1]`, `[ref: PRD/Detailed Feature Specifications — Edge Cases]`

- [x] **T2.2 Driver, capture, theme, png, window** `[activity: frontend-ui]`

  1. Prime: manabi `test/live/{driver,capture,theme,png,window}.ts`, `live-unit/{theme,png}.test.ts`, `disk.ts` `[ref: SDD/Components — driver, capture/theme/png/window; SDD/Implementation Gotchas]`
  2. Test (`test/unit/obsidian-live/{png,theme}.test.ts`, node): `png` decode/brightness and region crop; theme verification (light/dark by brightness threshold, up to 3 retakes then report) with fixture buffers; drag retry wrapper stops after 3 attempts and reports the path used (fake CDP)
  3. Implement: `driver.ts` (constructed from a `CdpClient` + target lookup) — open/close settings (`app.setting.open/openTabById`), click/type/toggle via `Input.*`, `untilSettingDesc`, search (click the hit), drag reorder with 3 bounded retries, clipboard with save/restore and `Emulation.setFocusEmulationEnabled` on the settings target, `executeCommandById`, disk reads in the temp vault; `capture.ts` window/region screenshots incl. the second (settings) window via a marked-target client; `theme.ts` `app.changeTheme` + verify; `window.ts` sizing; `reviewShot(row, name)` no-op unless `reviewShots`; also `pageActions.ts`, `input.ts` (`Input.*`, `boundedDrag`: 3 attempts over mouse / slow mouse / HTML5 events, `DRAG_SETTLE_MS`), `wait.sleep` for settle/holds; review shot = 1 take + ≤3 retakes
  4. Validate: unit tests green; `npm run build`
  5. Success: review shots only when opted in and theme-verified `[ref: PRD/F5 AC2, AC3]`; drag is bounded-retry `[ref: PRD/Detailed Feature Specifications — Edge Cases]`

- [x] **T2.3 Harness: launch, restart, close, check hooks** `[activity: backend-integration]`

  1. Prime: manabi `test/live/harness.ts`, `harness.selftest.test.ts`; story-forge `launchArgs.ts` (`--remote-debugging-address`) `[ref: SDD/Application Data Models — LiveSession; SDD/Runtime View/Primary Flow steps 3–5; SDD/Complex Logic — console attribution]`
  2. Test (`test/unit/obsidian-live/launchArgs.test.ts`, node): pure `launchArgs.ts` — argument list (`--user-data-dir`, `--remote-debugging-port=<free>`, `--remote-debugging-address=127.0.0.1`, asar handling when `OBSIDIAN_ASAR` is set) and target selection (main vs. new settings page target from a `/json/list` sample; already-attached targets ignored)
  3. Implement: `test/obsidian-live/launchArgs.ts` (pure); `test/obsidian-live/harness.ts` — build vault + profile, register emergency cleanup, spawn, wait for CDP, enable plugin without the restricted-mode prompt, wait for `app.plugins.plugins["miyo-tomo-hashi"]` ready (timeout → throw with a diagnose state and capture evidence), read the app version and apply the version gate before any check, attach consoleTap to the main target and to new settings-window targets after each settings open, construct the `Driver`, `restart(mutate)`, `close()` (skip temp-dir deletion when `keep`), Obsidian stdout to the run output folder; `installCheckHooks(session)` — per-check `console.mark()`, `afterEach` → `evidence` for a failed check (main + settings window, console slice, state) before `resetUi`, re-collect, then fails the check on new unexpected console entries (allowlist) and closes settings/modals; pure parts in `lifecycle.ts`, `checkHooks.ts`, `output.ts`; `Driver.onSettingsOpened` attaches the settings window; `vault.ts vaultWriter` for `restart(mutate)`
  4. Validate: unit tests green; `npm run build` type-checks the harness
  5. Success: temp instance launches with the current build enabled `[ref: PRD/F1 AC2]`; closes and cleans up `[ref: PRD/F1 AC3]`; aborts below `minAppVersion` or on an ignored asar `[ref: PRD/F2 AC3]`, `[ref: PRD/F9 AC2]`; reports the tested version `[ref: PRD/F9 AC1]`; console errors fail the check that caused them `[ref: PRD/F3 AC4]`; failure evidence captured before cleanup `[ref: PRD/F4 AC1]`

- [x] **T2.4 Self-test and discovery probe** `[activity: testing]`

  1. Prime: manabi `harness.selftest.test.ts`; `src/connection/TomoConnection.ts` (state when no instance is remembered) `[ref: SDD/ADR-11; SDD/Acceptance Criteria — Isolation]`
  2. Test: `test/obsidian-live/selftest.test.ts` (host-only, skips in the container) — titled without a 007 row id; Hashi loaded from the temp vault and nothing but seeded files present; temp profile is not the owner's; no Docker contact asserted via its precondition (`chosenInstanceName` null and the Tomo connection state idle/disconnected — the Docker dial is Node `http` on a socket and invisible to CDP); no file written outside temp dirs and output; a deliberate in-page `console.error` is captured and attributed (then cleared so the check passes); discovery probe logs settings-window mode, search classes, control commit event, drag mechanism, inline-error element, executor time source, plus notices, suggest popup, list entries, clipboard path (`discovery.ts`, `discoveryProbes.ts`) to `run.log`
  3. Implement: the self-test file; the run-log reporter runs the isolation fingerprint (`isolationGate.ts`) — `onInit` before, `onTestRunEnd` after — and fails the run on change via `process.exitCode = 1`, result in `summary.md`; `globalSetup` stays banner-only
  4. Validate: `npm run build` type-checks it; `npm run test:obsidian` skips in the container with exit 0
  5. Success: isolation proven on the host run `[ref: PRD/F1 AC1, AC4]`; console capture proven `[ref: PRD/F3 AC4]`; discovery data available for T5.2 `[ref: SDD/ADR-11]`

- [x] **T2.5 Phase Validation** `[activity: validate]`

  - `npm run build`, `npm test`, `npm run lint` green; `npm run test:obsidian` skips with exit 0. Drift check against SDD components `page`, `driver`, `capture/theme/png/window`, `harness`, `launchArgs`, `selftest`.
