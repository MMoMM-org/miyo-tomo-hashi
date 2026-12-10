---
title: "Phase 4: Docs screenshots, version pin and open command"
status: in_progress
version: "1.0"
phase: 4
---

# Phase 4: Docs screenshots, version pin and open command

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: SDD/ADR-9]` — docs screenshots pipeline (12 scenes, gate hook, frozen clock, 橋 real states, 友 staged states)
- `[ref: SDD/ADR-10]` — version pin + open command
- `[ref: SDD/Application Data Models — DocShot]`
- `[ref: SDD/Runtime View/Error Handling]` — docs shot failure, asar download problems
- `[ref: PRD/Feature 6, 9, 10]`

**Key Decisions**:
- ADR-3 scripts run via jiti as ~10-line shims over `test/obsidian-live/*`; `fetch-obsidian-asar.mjs` via plain `node`.
- ADR-5 demo content is invented; a unit test validates the demo instruction JSON against Hashi's schema validator.
- ADR-9 images are 1200×800, light theme, clean-state CSS, atomic write, old image kept on failure, `report.json`, exit 1 on any failure — but exit 0 with the skip reason when no Obsidian is available.
- `docShots.ts` and `openSession.ts` import the harness, so their unit-tested logic lives in pure `docShotsPlan.ts` / `openArgs.ts`.
- 橋 = the instruction-executor indicator (`src/ui/statusBar.ts`: `is-idle` / `is-running` / `is-error`, error held ~10 s after a failed run). 友 carries Tomo connection + IDE-bridge state (`src/ui/status-bar/StatusBarIcon.ts`).

**Dependencies**:
- Phase 2 complete (launch, driver, capture). Independent of Phase 3.
- T4.1 and T4.2 can run in parallel; T4.3 needs T4.2; T4.4 needs T4.2.

---

## Tasks

Enables one-command regeneration of the documentation images, a pinned Obsidian version, and an inspectable temporary instance.

- [x] **T4.1 Obsidian version pin script** `[activity: build-tooling]` `[parallel: true]`

  1. Prime: manabi `scripts/fetch-obsidian-asar.mjs`, `live-unit/fetchAsar.test.ts` `[ref: SDD/ADR-10]`
  2. Test: `test/unit/obsidian-live/fetchAsar.test.ts` — version argument parsing (`x.y.z`, `latest`), https-only, host allowlist on every redirect, size caps, timeouts, no partial file on failure, cache hit skips the download, prints the `OBSIDIAN_ASAR` path (network mocked)
  3. Implement: port the script unchanged apart from comments/source header; cache `.obsidian-cache/` (gitignored in T1.1)
  4. Validate: unit tests green; build; lint
  5. Success: the pinned asar is downloaded once to the local cache and its path printed for `OBSIDIAN_ASAR` `[ref: PRD/F9 AC1]` (detection of an ignored asar is the version gate's job — T1.1/T2.3)

- [x] **T4.2 Docs demo vault** `[activity: data-architecture]` `[parallel: true]`

  1. Prime: `test/fixtures/instructions/current-set.json` (shape), Hashi schema validator, hook loader (`.cjs` only) `[ref: SDD/ADR-5, ADR-9; SDD/Components — docsVault]`
  2. Test: `test/unit/obsidian-live/docsVault.test.ts` — the demo instruction set passes Hashi's validator; the gate hook is `.cjs`; file map contains only invented content (no path or text from `test/Hashi/`); the run-log fixture/frozen timestamps are fixed values
  3. Implement: `test/obsidian-live/docsVault.ts` — invented notes, an instruction set, a `.cjs` gate hook released via `window.__hashiDocGate`, settings seed for the scenes
  4. Validate: unit tests green; build; lint
  5. Success: demo vault uses only invented content `[ref: PRD/F6 AC5]`

- [x] **T4.3 Docs screenshot runner and 12 scenes** `[activity: frontend-ui]`

  1. Prime: manabi `test/live/{docShots,docScenes}.ts`, `scripts/docs-screenshots.ts`, `live-unit/docShots.test.ts`; Hashi `src/ui/status-bar/*`, `src/ui/statusBar.ts`, `src/ui/ExecutionModal.ts`, `src/commands/{registerCommands,fileMenu}.ts`, `src/hooks/*`, `src/executor/runLog.ts` `[ref: SDD/ADR-9]`
  2. Test: `test/unit/obsidian-live/docShotsPlan.test.ts` (node) against pure `docShotsPlan.ts` — `--only a,b` selects exactly those scenes and rejects unknown names; atomic write (temp file + rename); on a failing scene the previous image stays and the failure goes to `output/docs-shots/failed/` with a reason; `report.json` lists written/failed; exit code 1 on any failure and 0 with the skip reason when Obsidian is unavailable; frozen-clock shim install/restore snippet (jsdom) fixes `Date.now`/`performance.now` and restores them
  3. Implement: `test/obsidian-live/{docShotsPlan,docShots,docScenes}.ts` with scenes settings-tab-chat-context, settings-tab-instruction-executor, settings-suggestion-editor, settings-connection, status-bar-tomo (staged 友 strip), status-bar-tomo-popover, status-bar-bridge (real 橋 executor states composed into one strip: idle; running, held by the gate hook; error, a run with a failing action captured inside the ~10 s error window), hook-disclosure, file-menu-execute, executor-progress, executor-summary, run-log; `scripts/docs-screenshots.ts` shim; `package.json` script `docs:screenshots`
  4. Validate: unit tests green; build; lint
  5. Success: 12 images written to `assets/` `[ref: PRD/F6 AC1]`; stable size/theme/clock `[ref: PRD/F6 AC2]`; `--only` `[ref: PRD/F6 AC3]`; failure keeps the old image and reports `[ref: PRD/F6 AC4]`

- [x] **T4.4 Open-for-inspection command** `[activity: build-tooling]`

  1. Prime: manabi open/keep handling in `harness.ts` and `docs/live-testing.md` `[ref: SDD/ADR-10; SDD/Components — openSession]`
  2. Test: `test/unit/obsidian-live/openArgs.test.ts` (node) against pure `openArgs.ts` — `--empty` (Hashi only, no notes), `--docs` (docs vault), `--keep` (no cleanup), unknown flag rejected with usage; unavailable Obsidian → skip reason, exit 0
  3. Implement: `test/obsidian-live/openArgs.ts` (pure) and `test/obsidian-live/openSession.ts` (launch, wait until the Obsidian process exits, then clean up unless `--keep`; Ctrl-C via emergency); `scripts/obsidian-open.ts` shim; `package.json` script `obsidian:open`
  4. Validate: unit tests green; build; lint
  5. Success: seeded instance stays open until closed, then cleans up `[ref: PRD/F10 AC1]`; `--empty` opens with only Hashi `[ref: PRD/F10 AC2]`

- [ ] **T4.5 Phase Validation** `[activity: validate]`

  - `npm run build`, `npm test`, `npm run lint` green; `npm run docs:screenshots` and `npm run obsidian:open` exit cleanly with the skip reason in the container. Drift check against `docShots`, `docScenes`, `docsVault`, `openSession`, the asar script.
