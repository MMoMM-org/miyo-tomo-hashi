---
title: "Phase 4: Documentation and release validation"
status: in_progress
version: "1.0"
phase: 4
---

# Phase 4: Documentation and release validation

## Phase Context

**GATE**: Read all referenced files before starting this phase.

**Specification References**:
- `[ref: PRD/Feature 9]` — documentation matches the tab
- `[ref: PRD/Success Metrics]` — KPIs and tracking rows
- `[ref: SDD/Quality Requirements]`
- `[ref: SDD/Acceptance Criteria/Version and docs]`

**Key Decisions**:
- Hashi has no telemetry; release validation is CI (build, tests, lint) plus a manual QA walk in the test vault (`test/Hashi/`).

**Dependencies**:
- Phase 3 complete (declarative tab live).

---

## Tasks

Brings the user docs in line with the new tab and proves the release in real Obsidian.

- [x] **T4.1 User documentation** `[activity: documentation]` `[parallel: true]`

  1. Prime: `docs/configuration.md`, `docs/suggestions-editor.md:177-188`, README feature/quick-start sections, `docs/installation.md`; the definitions from T3.1 as the source of truth `[ref: PRD/F9 AC1, AC2]`
  2. Test: reader check against the tab — every group, setting name, default and alias-worthy term in the docs exists in `definitions.ts`; `rg -n "1\.7\.2|three (component )?sections|Hooks policy|one per line" docs README.md` returns no stale hits
  3. Implement:
     - rewrite `docs/configuration.md`: brand header, the four groups in order, every setting with default (Hooks default "Ask"), Location folders / Tag filters as lists, note that settings are searchable in Obsidian's settings search
     - `docs/suggestions-editor.md`: list wording for the two collections
     - README: ADD a "Requires Obsidian 1.14.4 or newer" line; `docs/installation.md:26`: REPLACE "Obsidian ≥ 1.7.2" with 1.14.4
     - fix the stale comment in `src/settings/HeaderSection.ts:80-82` (the header render row in `rows.ts` now adds `.hashi-settings-header`)
     - source of truth for copy: `src/settings/definitions.ts`, `lists.ts` (empty states, "Add folder" / "Add tag filter", placeholder `topic/`); document that hidden folders (e.g. `.tomo-hashi/hooks`) are typed, not picked; Template folder has no path check
     - note stale screenshots for the owner to re-shoot: `assets/settings-suggestion-editor.png`, `assets/settings-tab-chat-context.png`, `assets/settings-tab-instruction-executor.png`
  4. Validate: links resolve; sentence case in headings
  5. Success: docs match the tab `[ref: PRD/F9 AC1, AC2]`

- [ ] **T4.2 Release validation (automated + QA vault)** `[activity: validate]`

  > 2026-12-09 owner decision: the manual walk is replaced by the spec 008 Obsidian live harness (temporary instance, seeded vault, automated checks + screenshots, macOS host). `manual-qa-checklist.md` is the row inventory 008 must cover; rows the harness cannot automate stay manual.

  1. Prime: PRD Success Metrics; `test/Hashi/SETUP.md`; `feedback_retest_oneshot_flag_reset` / `feedback_hashi_has_full_obsidian_access_measure_it` memories
  2. Test — automated: `npm test`, `npm run build`, `npm run lint` green; zero `obsidianmd/settings-tab/*` warnings
  3. Test — manual QA in `test/Hashi/` (Obsidian ≥ 1.14.4), recorded as `plan/manual-qa-checklist.md` with `status: pending` until walked:
     - header first, single, plugin name not shown twice, no `.setting-item` top border/divider above or inside the header row (if present: use `.setting-item.hashi-settings-header`), not in search; 10× open → switch tab → close: one header, zero console errors `[ref: PRD/F1 AC1-AC3]`
     - sidebar 橋 icon visible in light and dark theme; absent with Hashi disabled `[ref: PRD/F2 AC1, AC2]`
     - group order and names `[ref: PRD/F3 AC1-AC3]`
     - existing data.json values carried over; defaults on a fresh install; unsafe path / bad port show inline messages `[ref: PRD/F4 AC1-AC7]`
     - connect/disconnect, Enable start/stop with live status, port locked while running, Copy/Regenerate `[ref: PRD/F5 AC1-AC7]`
     - settings search: each of the 13 settings and 3 live rows by name; each PRD F6 AC2 alias; list entries not listed `[ref: PRD/F6 AC1-AC3]`
     - lists: the desktop `+` add button shows although the lists have no heading; add/delete/reorder redraw the open tab at once (confirms `update()` re-renders), empty state, previous one-per-line values shown as entries `[ref: PRD/F7 AC1-AC6; F10 AC1, AC2]`
     - folder controls: type a path, clear the field to empty, pick from suggestions — for Tomo inbox folder, Hooks directory, Template folder `[ref: PRD/F4 AC4, AC7]`
     - Enable on a fresh install shows the newly created token without reopening the tab `[ref: PRD/F5 AC3]`
     - Enable while the port is in use: toggle stays on, Status shows the error, Port stays editable, the console shows the error once `[ref: SDD/Error Handling]`
     - Status row updates live (client connects/disconnects) while the tab stays open `[ref: PRD Could-have, SDD ADR-3]`
     - manifest `minAppVersion` 1.14.4 in the built plugin `[ref: PRD/F8 AC1]`; installer withholding on older Obsidian noted as Obsidian behaviour, not re-tested `[ref: PRD/F8 AC2]`
  4. Implement: fix any failures (each with a regression test); update spec README, close the Kokoro ADR-032 handoff with the release version after merge
  5. Success: all PRD KPIs met `[ref: PRD/Success Metrics]`

- [ ] **T4.3 Phase validation** `[activity: validate]`

  - Manual-QA checklist walked and set `status: done` by the owner; spec drift check (`/validate` for spec 007) shows no PRD ↔ SDD ↔ code gaps; PR opened referencing spec 007 and Kokoro ADR-032.
