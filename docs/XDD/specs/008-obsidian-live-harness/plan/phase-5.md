---
title: "Phase 5: Documentation and host validation"
status: in_progress
version: "1.0"
phase: 5
---

# Phase 5: Documentation and host validation

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: PRD/Feature 8]` — how-to documentation
- `[ref: PRD/Success Metrics]` — 3 green runs, < 10 min, isolation, 12 images
- `[ref: SDD/Quality Requirements]`
- `[ref: SDD/ADR-11]` — discovery results recorded in `docs/ai/memory/tools.md`
- `[ref: SDD/Implementation Gotchas]` — plain `npm run build`, never `HASHI_DEPLOY_VAULT`

**Key Decisions**:
- The live suite can only run on the owner's macOS host. T5.2 is executed by the owner; the session prepares the exact commands and records the results.
- Fixes found by the host run follow the normal per-task flow (test first), each committed with the failing row in the message.

**Dependencies**:
- Phases 1–4 complete.

---

## Tasks

Documents the harness and proves it end-to-end on the host — the gate for spec 007's merge.

- [x] **T5.1 Live-testing guide and doc touch-ups** `[activity: documentation]`

  1. Prime: manabi `docs/live-testing.md`; Hashi `docs/development.md`, `docs/chat.md`, `docs/instruction-executor.md` `[ref: PRD/F8 AC1; SDD/Directory Map — docs/]`
  2. Test: a reader test of `docs/live-testing.md` against F8 AC1 (prerequisites: macOS, Obsidian ≥ `minAppVersion`; commands `test:obsidian`, `docs:screenshots`, `obsidian:open`, asar script; options `HASHI_OBSIDIAN_REVIEW_SHOTS`, `HASHI_OBSIDIAN_KEEP`, `--only`, `--empty|--docs|--keep`, `OBSIDIAN_BIN/ASAR/EXPECT_VERSION`; output folder layout; how to add a check incl. the row-id title rule and the coverage gate; warning: plain `npm run build`, never `HASHI_DEPLOY_VAULT`)
  3. Implement: `docs/live-testing.md`; link from `docs/development.md`; status-bar image captions in `docs/chat.md` (友 strip: connected/reconnecting staged via CSS, disconnected real — say so) and `docs/instruction-executor.md` (橋 strip: real executor states idle/running/error); harness notes in `docs/ai/memory/tools.md`; fix the two pre-existing broken image links found in the Phase 4 drift check — `instance-picker.png` (`docs/chat.md`) and `session-view-zoom.png` (`docs/session-view.md`) do not exist in `assets/` (remove/replace the links, or note them as images to add)
  4. Validate: links resolve; `npm run build`, `npm test`, `npm run lint` green
  5. Success: guide covers every F8 AC1 item `[ref: PRD/F8 AC1]`

- [x] **T5.2 Host run, discovery record and docs images (owner)** `[activity: validate]`

  1. Prime: `docs/live-testing.md`; `[ref: SDD/ADR-11; PRD/Success Metrics]`
  2. Test (owner on the Mac): `npm run build` → `npm run test:obsidian` (first run = discovery; read `run.log` + `summary.md`) → fix loop until green → three consecutive green full runs, each < 10 min → `npm run docs:screenshots` twice (second run produces no image diff) → isolation: no changed host files reported
  3. Implement: record discovery results and the console allowlist in `docs/ai/memory/tools.md`; apply fallback choices in `page.ts`/`driver.ts` if the probe chose a non-primary path; commit the 12 regenerated `assets/*.png` after reviewing the diff for invented-only content
  4. Validate: `summary.md` shows 89 pass (or documented skips 7.1/7.2/7.6 with reason), 0 fail, 0 missing, manual 6.3, 6.4, 6.5, 10.2
  5. Success: all PRD F1–F7, F9, F10 ACs observed on the host `[ref: PRD/F1–F7, F9, F10]`; KPIs met `[ref: PRD/Success Metrics]`; spec 007 T4.2 unblocked

- [ ] **T5.3 Final validation** `[activity: validate]`

  - Full drift check of the implementation against PRD + SDD; `npm run build`, `npm test`, `npm run lint` green in the container; constitution check (no telemetry, no real vault content, no new deps); spec 008 finalized; PR opened from `feat/obsidian-live-harness` (squash-merge order: 007 branch first or 008 rebased onto main after 007 — decide at PR time).
