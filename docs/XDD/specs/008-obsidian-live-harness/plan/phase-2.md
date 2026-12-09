---
title: "Phase 2: Launch and driving layer"
status: pending
version: "1.0"
phase: 2
---

# Phase 2: Launch and driving layer

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/Application Data Models — LiveSession, launch, restart]`
- `[ref: SDD/Runtime View/Primary Flow]` and sequence diagram
- `[ref: SDD/Implementation Examples — launch with a seeded vault (traced)]` incl. the fresh-seed relaunch trace
- `[ref: SDD/Implementation Gotchas]` — separate settings window, clipboard focus emulation, `onTestFailed` ordering
- `[ref: SDD/ADR-11]` — discovery self-test

**Key Decisions**:
- ADR-4 one launch per test file, `restart(mutate)` for reseeding (SIGTERM → 10 s → SIGKILL, rewrite files, new temp profile, re-attach CDP + consoleTap).
- ADR-7 consoleTap attaches to the main target and to any new page target (settings window) discovered via `/json/list`.
- ADR-11 helpers carry fallbacks for host unknowns (settings window mode, search classes, control commit event, drag mechanism, inline-error element, executor time source); `selftest` logs which path was taken.
- Live code can only be exercised on the host; in the container it must type-check (`npm run build`) and its pure parts are unit-tested.

**Dependencies**:
- Phase 1 complete (config, vault, fixtures, cdp, emergency, cleanups, consoleTap, evidence, isolation).

---

## Tasks

Enables a seeded temporary Obsidian to be launched, driven, captured and closed — the API every live suite and the docs pipeline use.

- [ ] **T2.1 Harness: launch, restart, close** `[activity: backend-integration]`

  1. Prime: manabi `test/live/harness.ts`, `harness.selftest.test.ts`; story-forge launch args (`--remote-debugging-address`) `[ref: SDD/Application Data Models — LiveSession; SDD/Runtime View/Primary Flow steps 3–5]`
  2. Test: pure launch-argument builder (`--user-data-dir`, `--remote-debugging-port=<free>`, `--remote-debugging-address=127.0.0.1`, asar flag when `OBSIDIAN_ASAR` is set) and target-selection logic (main vs. settings page target from a `/json/list` sample) unit-tested; harness module is never imported by unit tests
  3. Implement: `test/obsidian-live/harness.ts` — build vault + profile, register emergency cleanup, spawn, wait for CDP, enable plugin without the restricted-mode prompt, wait for `app.plugins.plugins["miyo-tomo-hashi"]` ready, read `app` version and apply the version gate before any check, attach consoleTap, `restart(mutate)`, `close()` (skip temp-dir deletion when `keep`), Obsidian stdout to the run output folder
  4. Validate: unit tests green; `npm run build` type-checks the harness; lint
  5. Success: temp instance launches with the current build enabled `[ref: PRD/F1 AC2]`; closes and cleans up `[ref: PRD/F1 AC3]`; aborts below `minAppVersion` `[ref: PRD/F2 AC3]`; reports the tested version `[ref: PRD/F9 AC1]`

- [ ] **T2.2 Page snippets** `[activity: frontend-ui]` `[parallel: true]`

  1. Prime: manabi `test/live/page.ts`, `live-unit/page.test.ts`; Hashi `src/settings/{definitions,rows,lists,hashiIcon,SettingsTab}.ts` (names, classes `.hashi-settings-header`, `.hashi-ide-bridge-token-row`, status strings) `[ref: SDD/Components — page]`
  2. Test (jsdom, `test/unit/obsidian-live/page.test.ts`): snippets search all documents (main + settings window); find a setting row by name within the Hashi tab and read its description/control value; find search hits and the nav icon; read status-bar items; detect open modals; clean-state CSS injection is idempotent and removable; each snippet returns serialisable data and tolerates a missing element (returns null, does not throw)
  3. Implement: `test/obsidian-live/page.ts` — string-producing snippet builders, Hashi selectors, ADR-11 fallbacks (settings window vs. modal; search hit classes)
  4. Validate: jsdom tests green; build; lint
  5. Success: checks can locate every surface named in 007 rows in either settings mode `[ref: PRD/F3 AC1]`, `[ref: PRD/Detailed Feature Specifications — Edge Cases]`

- [ ] **T2.3 Driver, capture, theme, png, window** `[activity: frontend-ui]`

  1. Prime: manabi `test/live/{driver,capture,theme,png,window}.ts`, `live-unit/{theme,png}.test.ts`, `disk.ts` `[ref: SDD/Components — driver, capture/theme/png/window; SDD/Implementation Gotchas]`
  2. Test: `png` decode/brightness and region crop unit-tested; theme verification logic (light/dark by brightness threshold, up to 3 retakes then report) unit-tested with fixture buffers
  3. Implement: `driver.ts` — open/close settings (`app.setting.open/openTabById`), click/type/toggle via `Input.*`, `untilSettingDesc`, search (click the hit), drag reorder with 3 bounded retries and the path logged, clipboard with save/restore and `Emulation.setFocusEmulationEnabled` on the settings target, `executeCommandById`, disk reads in the temp vault; `capture.ts` window/region screenshots incl. the second (settings) window via a marked-target client; `theme.ts` `app.changeTheme` + verify; `window.ts` sizing; `reviewShot(row, name)` no-op unless `reviewShots`; `onTestFailed` hook helper wiring `evidence` before `afterEach` close-all
  4. Validate: unit tests green; build; lint
  5. Success: review shots only when opted in and theme-verified `[ref: PRD/F5 AC2, AC3]`; failure evidence captured before cleanup `[ref: PRD/F4 AC1]`; drag is bounded-retry `[ref: PRD/Detailed Feature Specifications — Edge Cases]`

- [ ] **T2.4 Self-test and discovery probe** `[activity: testing]`

  1. Prime: manabi `harness.selftest.test.ts` `[ref: SDD/ADR-11; SDD/Acceptance Criteria — Isolation]`
  2. Test: `test/obsidian-live/selftest.test.ts` (host-only, skips in container) — Hashi loaded from the temp vault and nothing but seeded files present; temp profile is not the owner's; no Docker connection attempt (no `docker.sock` request logged, `chosenInstanceName` null); no file written outside temp dirs and output (isolation fingerprint around the file); a deliberate `console.error` in the page is captured and attributed; discovery probe logs settings-window mode, search classes, control commit event, drag mechanism, inline-error element, executor time source to `run.log`
  3. Implement: the self-test file; `globalSetup` runs the isolation fingerprint before/after the whole run and fails it on change
  4. Validate: build type-checks it; `npm run test:obsidian` skips in the container with exit 0
  5. Success: isolation proven on the host run `[ref: PRD/F1 AC1, AC4]`; console capture proven `[ref: PRD/F3 AC4]`; discovery data available for T5.2 `[ref: SDD/ADR-11]`

- [ ] **T2.5 Phase Validation** `[activity: validate]`

  - `npm run build`, `npm test`, `npm run lint` green; `npm run test:obsidian` skips with exit 0. Drift check against SDD components `harness`, `page`, `driver`, `capture/theme/png/window`, `selftest`.
