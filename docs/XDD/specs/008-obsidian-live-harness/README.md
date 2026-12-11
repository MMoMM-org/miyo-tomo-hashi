# Specification: 008-obsidian-live-harness

## Status

| Field | Value |
|-------|-------|
| **Created** | 2026-12-09 |
| **Current Phase** | Implemented |
| **Decomposition tier** | Incremental |
| **Model tier** | hard |
| **Last Updated** | 2026-12-11 |

## Documents

| Document | Status | Notes |
|----------|--------|-------|
| requirements.md | completed | 10 features (8 Must, 2 Should), 30 ACs |
| solution.md | completed | 11 ADRs confirmed |
| plan/ | completed | 5 phases, 28 tasks (7 parallel); T5.2 is the owner's host run |

**Status values**: `pending` | `in_progress` | `completed` | `skipped`

**Decomposition tier**: `Direct` (no plan) | `Incremental` (phase plan). Set by the classifier at the decomposition step and confirmed by the user; leave the placeholder until then. Read back by `spec.py --read`, which treats anything it does not recognise as absent.

**Model tier**: `routine` | `hard` | `frontier`. The classifier recommends it at the decomposition step and the user confirms it; leave the placeholder until then. `spec.py --read` treats anything it does not recognise as absent.

## Decisions Log

| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-12-09 | Spec created as its own spec (not a phase of 007) | Owner decision: the live harness is generic test infrastructure; spec 007's QA (T4.2/T4.3) is gated on 008's host run. Branch `feat/obsidian-live-harness` from `feat/declarative-settings` |
| 2026-12-09 | Start with PRD, research mode Standard | Manabi/story-forge harness already researched; one Hashi-side research round (naming, build output, onload side effects, drivable handles, 007 QA inventory classification, docs assets) |
| 2026-12-09 | Docker-dependent rows stay manual (owner) | 007 rows 6.3–6.5 (attach, disconnect, container stop) need a real daemon + Tomo container; Docker socket is hard-coded (no fake seam). Harness stays Docker-free; these 3 rows + 10.2 (Obsidian installer behaviour) form a short manual list |
| 2026-12-09 | Docs screenshots: everything producible without Docker (owner) | Committed to assets/: the 3 stale settings shots + missing settings-connection, status-bar-tomo, status-bar-tomo-popover, status-bar-bridge, hook-disclosure, file-menu-execute, executor-progress, executor-summary, run-log (~12). Docker-only images (instance picker populated, session view) stay manual |
| 2026-12-09 | PRD approved | Owner approval; 10 features, 30 ACs |
| 2026-12-09 | Status-bar images: 友 states staged via CSS, 橋 states real (owner) | 友 connected/reconnecting need Docker; owner accepts a staged strip with a caption saying so |
| 2026-12-09 | Docs shots byte-stable via frozen clock in executor/run-log scenes (owner) | Summary duration and run-log timestamps otherwise change every run |
| 2026-12-09 | SDD approved — ADR-1..11 confirmed | Port of the manabi CDP harness into test/obsidian-live/ (jiti runner, vitest-4 one fork, launch per file, TS seeds, row traceability + static coverage gate, console capture + failure evidence, coexistence/isolation fingerprint, docs pipeline, asar pin + open command, discovery self-test). Also: 007 checklist row 4.2 corrected (Container component default is "tomo") |
| 2026-12-09 | Decomposition tier: Incremental (classifier: Incremental; owner confirmed) | 10 features (8 Must), 30 ACs, ~20 new components, 11 ADRs |
| 2026-12-09 | Model tier: hard (classifier: frontier; owner override) | Classifier signals novel_pattern=true (cross-window console capture, per-row summary), high_risks=2; owner chose hard — the harness ports a working manabi reference, same Opus-implementer pattern as spec 007 |
| 2026-12-09 | Plan written: 5 phases | P1 foundation (container-testable), P2 launch/driving, P3 007 suites (89 rows over 8 files + coverage gate), P4 docs shots/version pin/open, P5 guide + owner host run |
| 2026-12-09 | Plan validated (2 reviewers: 3 FAIL, 15 WARN — all applied) | 橋 strip = executor indicator (idle/running/error), not the IDE bridge; pure modules launchArgs/docShotsPlan/openArgs so unit tests never import the harness; node-env docblock + window shim for WsServer; bridge stand-in via raw node:net upgrade; phase 2 reordered (page → driver → harness); phase 3 suites sequential (shared driver/page helpers); ignored-asar detection moved to the version gate; SDD gotchas extended |
| 2026-12-10 | Implementation started (/implement 008 → implement-incremental) | Plan validated; recorded tier Incremental matches plan/README.md; model tier hard (opus implementers) |
| 2026-12-10 | Model escalation: T1.6 opus → opus@max | Trigger: second review FAIL (code quality: concurrent-attach path untested) |
| 2026-12-10 | Phase 1 complete (T1.1–T1.7) | Suite gate 2895 → 3109 tests, 0 failures; drift check: no Missing; accepted interface changes folded into SDD (buildVault sync + createTempVault/writeProfile, ConsoleTap collect/detach, bannerReporter + HASHI_OBSIDIAN_RUN_STAMP, freePort probe, wait.until, CON-4 hash-only read of test/Hashi data.json, F4 AC2 per live run, ADR-7 warn = evidence only); Phase 2 integration contracts added to phase-2 Key Decisions |
| 2026-12-10 | Model escalation: T2.1 opus → opus@max | Trigger: second review FAIL (spec compliance: row 7.8 Notice not locatable) |
| 2026-12-10 | Model escalation: T2.4 opus → opus@max | Trigger: second review FAIL (code quality: inline-error probe race after stopping the bridge) |
| 2026-12-10 | Phase 2 complete (T2.1–T2.5) | Suite gate 3109 → 3452 tests, 0 failures. Verified vitest 4.1.12 facts: onTestFailed runs after afterEach (evidence written in afterEach before resetUi, re-collect after reset); a throwing globalSetup teardown does not fail the run, so the isolation gate lives in the run-log reporter (onInit/onTestRunEnd, process.exitCode=1, Isolation lines in summary.md). Startup console errors are warned, not attributed. hookTimeout 270 s. Drift folded into SDD + plan; drag/search notes added to phase 3 |
| 2026-12-10 | Phase 3 complete (T3.1–T3.8) | Suite gate 3452 → 3605 tests, 0 failures; 8 live suites (96 checks, host-only) cover 89/89 automatable 007 rows; row-coverage gate in npm test; checklist "Automated by" column. Drift folded into SDD: new helper modules (checks, coverage, *Actions, cycles), search settle rule + SearchHits.query, ADR-4 per-block launches (~13), ADR-7 expectConsole, drag no-op ok semantics, page.ts/driver.ts size as tech debt. Gate hardened (describe.skip/.todo, .only rejected) |
| 2026-12-10 | Phase 4 complete (T4.1–T4.5) | Suite gate 3605 → 3710 tests, 0 failures; docs:screenshots / obsidian:open / test:obsidian skip with exit 0 in the container. Asar pin script, docs demo vault, docs screenshot runner + 12 scenes, open command. Drift folded into SDD (DocShot shape + settings relaunch, skipped status, frozen-clock shot list, docStrip/docRunEnd, LiveSession.exited/keep, open flags); settings-connection shot now waits for the disconnected state. Owner: two pre-existing broken image links (instance-picker, session-view-zoom) fixed in T5.1 |
| 2026-12-10 | Spec-007 findings recorded for 007 close-out (owner choice) | Source reading during Phase 3: (1) 7.5 busy bridge port logs no console error (checklist expects exactly one); (2) Enable off after a failed bridge start leaves Status "Error" (IdeBridge.stop returns early when no server); (3) 9.9 quick double delete can hit a stale render-time index (lists.ts deletes by index, redraw after await saveSettings). Live checks keep asserting the checklist; T5.2 confirms; fixes go to spec 007 |
| 2026-12-11 | T5.2 host runs: three green suite runs; docs shots ship 11 of 12 (owner decision) | Obsidian 1.15.0, macOS: runs 4–6 green in a row (~1.5 min each): 85/89 automatable rows pass, 7.5/7.8 fail as expected (spec-007 defects), 7.1/7.2 skip (owner's bridge holds 23027). Temp vaults set nativeMenus false so menus reach the DOM; the docs vault uses fixed bridge port 23030 so shots repeat. file-menu-execute is not produced: spec-002 defect #195 (the Execute item is added after an async check, and Obsidian's Menu.addItem ignores items once shown). Owner deferred the fix; the scene stays and takes the shot once #195 is fixed |
| 2026-12-11 | T5.2 closed without the second docs run (owner decision) | The owner waived the second docs:screenshots run and the byte-identical check. The 11 images committed come from the 14:59 run on Obsidian 1.15.0; settings-tab-chat-context shows the random port of that run, and the next run will show the fixed docs port 23030 |
| 2026-12-11 | Phase 5 complete (T5.1–T5.3); T5.3 final validation | Drift check: 30/30 PRD ACs and ADR-1–11 implemented (F6 AC1/AC2 partial, owner-approved); doc drift fixed (SDD folds in sidebar/toggleActions, nativeMenus false, docs port 23030; 007 Decisions Log rows moved into the table; #195 image note). Constitution: L1 all PASS, L2 2 non-blocking WARNs (page.ts/pageActions.ts size debt; PRIVACY.md does not point to the dev-only harness). Suite gate 3785 tests, 0 failures; build, lint green; test:obsidian skips with exit 0 |
| 2026-12-11 | Implementation complete | Branch feat/obsidian-live-harness (on top of feat/declarative-settings, spec 007): live harness under test/obsidian-live/ (9 suites, 96 checks, 89/89 automatable 007 rows), npm run test:obsidian / docs:screenshots / obsidian:open, 11 docs screenshots in assets/, docs/live-testing.md. Three green host runs on Obsidian 1.15.0. Open: #195 (file-menu shot), spec-007 defects for its close-out |

## Context

Owner request (2026-12-09): replace spec 007's 93-row manual QA walk with "a similar approach as manabi, storyforge etc with a temporary obsidian instance, seeding and automatic testing/screenshoting where possible".

Reference implementations (public): `MMoMM-org/obsidian-manabi` (`test/live/*.ts`, `vitest.live.config.ts`, `scripts/fetch-obsidian-asar.mjs`, `scripts/docs-screenshots.ts`, `docs/live-testing.md`) and `MMoMM-org/obsidian-story-forge` (same harness family). Pattern: spawn the installed Obsidian with a temporary `--user-data-dir` profile (`updateDisabled`) and a temporary vault built from a file map (plugin build + seeded `data.json`), drive it over the Chrome DevTools Protocol (Node built-in WebSocket, no new runtime deps), Vitest single-fork, `describe.skipIf(!liveAvailable)` → skips in container/CI (exit 0), never a CI gate; opt-in review screenshots (gitignored) and committed docs screenshots; optional asar download to pin the Obsidian version.

Hashi constraints: `test/live/` and `npm run test:live` already exist for the Docker attach suite (with a CI gate) — the Obsidian harness needs distinct names. Hashi development happens in a Docker container without Obsidian; the harness runs on the owner's macOS host. First consumer: spec 007 (declarative settings tab, Obsidian ≥ 1.14.4) — `docs/XDD/specs/007-declarative-settings/plan/manual-qa-checklist.md` is the coverage inventory.

---
*This file is managed by the xdd-meta skill.*
