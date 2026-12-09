---
title: "Obsidian live harness — automated QA in a temporary Obsidian"
status: approved
version: "1.0"
---

# Product Requirements Document

## Validation Checklist

### CRITICAL GATES (Must Pass)

- [x] All required sections are complete
- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Problem statement is specific and measurable
- [x] Every feature has testable acceptance criteria (Gherkin format)
- [x] No contradictions between sections

### QUALITY CHECKS (Should Pass)

- [x] Problem is validated by evidence (not assumptions)
- [x] Context → Problem → Solution flow makes sense
- [x] Every persona has at least one user journey
- [x] All MoSCoW categories addressed (Must/Should/Could/Won't)
- [x] Every metric has corresponding tracking events
- [x] No feature redundancy (check for duplicates)
- [x] No technical implementation details included
- [x] A new team member could understand this PRD

---

## Output Schema

### PRD Status Report

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| specId | string | Yes | Spec identifier (NNN-name format) |
| title | string | Yes | Feature title |
| status | enum: `DRAFT`, `IN_REVIEW`, `COMPLETE` | Yes | Document readiness |
| sections | SectionStatus[] | Yes | Status of each PRD section |
| clarificationsRemaining | number | Yes | Count of `[NEEDS CLARIFICATION]` markers |
| acceptanceCriteria | number | Yes | Total testable acceptance criteria defined |
| openQuestions | string[] | No | Unresolved items requiring stakeholder input |

### SectionStatus

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| name | string | Yes | Section name |
| status | enum: `COMPLETE`, `NEEDS_CLARIFICATION`, `IN_PROGRESS` | Yes | Current state |
| detail | string | No | What clarification is needed or what's in progress |

---

## Product Overview

### Vision
One command on the maintainer's Mac launches a throw-away Obsidian with Hashi installed, walks the plugin's user-facing behaviour automatically, and hands back a pass/fail report plus fresh documentation screenshots — so a release no longer waits for a long manual click-through.

### Problem Statement
Hashi's unit tests run against a mocked Obsidian; real-Obsidian behaviour (rendering, settings search, sidebar icon, live rows, modals, drag-and-drop, console errors) is only checked by hand:

- **Manual QA does not scale.** Spec 007 (declarative settings) ships with a 93-row manual checklist. Walking it by hand takes a long session and has to be repeated after every fix; it is the only gate left before the 007 release.
- **The real vault is at risk.** The existing QA vault (`test/Hashi/`) holds real notes; manual QA there mixes testing with the owner's own data and settings.
- **Docs images rot.** Three settings screenshots are stale after spec 007, and twelve images referenced by the docs were never produced. Screenshots are taken by hand, so they lag behind the UI.
- **Sibling plugins already solved it.** The owner's other Obsidian plugins (obsidian-manabi, obsidian-story-forge) run their QA in a temporary Obsidian instance with seeded vaults and automated screenshots; Hashi is the outlier.

Not solving it keeps every Hashi release gated on a long manual session and leaves the docs with broken and outdated images.

### Value Proposition
The maintainer runs one command and gets, within minutes, an automated verdict on 89 of spec 007's 93 checklist rows, evidence (screenshots and console log) for any failure, and regenerated documentation images — without touching their real Obsidian profile, vaults, or running Hashi instance. Development sessions without Obsidian (the Docker container, CI) are unaffected: the suite skips cleanly.

## User Personas

### Primary Persona: Plugin maintainer (owner)
- **Demographics:** Single maintainer of several MiYo Obsidian plugins; experienced developer; works on macOS with Obsidian installed and usually running for their own notes.
- **Goals:** Release with confidence after a UI change; keep docs screenshots current; reproduce a UI bug quickly in a clean instance.
- **Pain Points:** Long manual checklists per release; fear of polluting the real vault or settings; screenshots that go stale; flaky UI checks that waste time.

### Secondary Personas
**AI coding session (Claude in the Docker container).** Writes and extends plugin code and tests inside a container that has no Obsidian. Goal: add or update live checks alongside a feature and know they compile and are wired correctly, even though it cannot run them. Pain point: anything that tries to launch Obsidian there must not fail the normal test run or CI.

**Docs reader (Hashi user).** Reads the README and docs pages. Goal: screenshots that match what they see in Obsidian. Pain point: missing or outdated images.

## User Journey Maps

### Primary User Journey: Verify a release in a temporary Obsidian
1. **Awareness:** A feature branch (e.g. spec 007) is code-complete; the maintainer needs the real-Obsidian checks before merging.
2. **Consideration:** Manual walk in the QA vault vs. the automated run.
3. **Adoption:** One documented command; the real Obsidian can stay open.
4. **Usage:** Build the plugin, run the live suite; a temporary Obsidian opens, the checks run, the instance closes and its temporary files are removed; the maintainer reads the per-check results and, for failures, the screenshot and console log.
5. **Retention:** After each fix the same command re-runs; the remaining manual rows are a short list.

### Secondary User Journeys
**A — Refresh documentation screenshots (maintainer).** Run the screenshot command; the documentation images are regenerated from a seeded demo vault and written into the repository; the maintainer reviews the diff and commits.

**B — Investigate a failure (maintainer).** A check fails; the maintainer opens the saved screenshot and console log for that check, or opens the same temporary instance interactively and leaves it open to inspect.

**C — Author checks without Obsidian (AI session in the container).** The session adds a live check for a new behaviour; the normal test run and CI stay green and report the live suite as skipped with the reason; the maintainer runs it later on the Mac.

**D — Visual review (maintainer).** For checks that need human judgement (layout, icon colour in light and dark), the run saves review screenshots the maintainer looks through.

## Feature Requirements

### Must Have Features

#### Feature 1: Isolated temporary Obsidian instance
- **User Story:** As the maintainer, I want every live run to use a throw-away Obsidian profile and vault so that my real Obsidian, vaults and Hashi settings are never touched.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the maintainer's own Obsidian is open with their vaults, When a live run starts and finishes, Then a separate Obsidian window is used for the run, and the maintainer's profile, vault list, open vaults and their Hashi settings are unchanged afterwards
  - [ ] Given a live run, When it starts, Then the temporary vault contains only the seeded files and the freshly built Hashi plugin, with the plugin enabled without any manual confirmation
  - [ ] Given a live run ends normally, fails, or is interrupted (Ctrl-C), When it stops, Then the temporary Obsidian process is closed and its temporary profile and vault are removed (unless the maintainer asked to keep them)
  - [ ] Given a live run, When Hashi loads, Then it makes no connection to Docker or a Tomo container and writes nothing outside the temporary vault and profile

#### Feature 2: Clean skip where Obsidian is unavailable
- **User Story:** As an AI session in the container (and as CI), I want the live suite to skip cleanly when no Obsidian is installed so that normal testing is never blocked.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given a machine without an Obsidian installation (the development container, CI), When the live suite is run, Then every live check is reported as skipped with the reason, and the run exits successfully
  - [ ] Given the normal test command or CI, When it runs, Then no live check is included and no Obsidian is launched
  - [ ] Given Obsidian is installed but older than the plugin's minimum app version, When a live run starts, Then it stops before running checks with a message naming both versions

#### Feature 3: Automated checks for spec 007's settings tab
- **User Story:** As the maintainer, I want the automatable rows of spec 007's QA checklist checked automatically so that the declarative settings tab is verified in real Obsidian before release.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given spec 007's manual QA checklist (93 rows), When the live suite runs, Then all 89 rows classified as automatable (85 without stand-ins, 4 with a local stand-in) are checked, and each result names its checklist row number
  - [ ] Given the bridge-related rows that need a connected client or an occupied port, When they run, Then the suite provides that condition itself (a local stand-in client or port holder) without any external service
  - [ ] Given a run, When it finishes, Then a summary lists passed, failed and skipped rows and the 4 rows that remain manual (6.3, 6.4, 6.5, 10.2)
  - [ ] Given checks that open, switch and close the settings repeatedly, When they run, Then any uncaught error or console error raised in Obsidian during the run is reported against the check that caused it

#### Feature 4: Failure evidence
- **User Story:** As the maintainer, I want a screenshot and the console output for every failed check so that I can diagnose it without re-running.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given a check fails, When the run finishes, Then a screenshot of the Obsidian window at the moment of failure and the console output since the check started are saved under a run output folder named in the summary
  - [ ] Given any run, When it finishes, Then a full run log is saved in the output folder; the output folder is not committed to the repository

#### Feature 5: Review screenshots for visual checks
- **User Story:** As the maintainer, I want screenshots of the visual states that need human judgement so that I can review layout and theming quickly.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the maintainer opts in to review screenshots, When the run finishes, Then screenshots exist for the brand header, the sidebar icon in light and dark theme, the four settings groups, the IDE bridge status and token rows, and the tag-filter prompt, each named after its checklist row
  - [ ] Given review screenshots in dark and light theme, When they are saved, Then each is verified to actually show the requested theme (not a blank or wrong-theme capture); a wrong capture is retried and otherwise reported
  - [ ] Given the maintainer did not opt in, When the suite runs, Then no review screenshots are taken

#### Feature 6: Regenerate documentation screenshots
- **User Story:** As the maintainer, I want one command that regenerates the docs images from a seeded demo vault so that the README and docs always show the current UI.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the screenshot command, When it runs, Then it writes these images into the repository's assets folder: settings-tab-chat-context, settings-tab-instruction-executor, settings-suggestion-editor, settings-connection (disconnected state), status-bar-tomo, status-bar-tomo-popover, status-bar-bridge, hook-disclosure, file-menu-execute, executor-progress, executor-summary, run-log
  - [ ] Given two runs on the same machine without code changes, When both finish, Then the images show the same content at the same size (stable window size, theme, no blinking caret, tooltips or notices)
  - [ ] Given the maintainer asks for only some images, When the command runs, Then only those are regenerated
  - [ ] Given an image cannot be produced, When the command finishes, Then it reports which image failed and why and leaves the previous image in place
  - [ ] Given the demo vault used for screenshots, When it is built, Then it contains only invented example content (no real notes)

#### Feature 7: Safe coexistence with the maintainer's running Hashi
- **User Story:** As the maintainer, I want live runs to work while my own Obsidian with Hashi is running so that I do not have to close it.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the maintainer's own Hashi runs the IDE bridge on the default port, When a live check starts the bridge, Then it uses a free port and does not disturb the maintainer's bridge
  - [ ] Given the check that verifies the default port, When the default port is already taken on the machine, Then that check is reported as skipped with the reason instead of failing
  - [ ] Given a check opens the Tomo instance picker, When it runs, Then it only checks that the picker opens and makes no change to Docker (any instance list shown is read-only)

#### Feature 8: How-to documentation
- **User Story:** As the maintainer (and any future contributor), I want a guide to running and extending the live suite so that the harness stays usable.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the developer docs, When read, Then they explain prerequisites (macOS, Obsidian ≥ the plugin's minimum version), the commands (run checks, regenerate screenshots, open an instance), options (opt-in review screenshots, keep instance, select checks), where output goes, and how to add a check
  - [ ] Given spec 007's QA checklist, When read after this spec ships, Then it marks for each row whether it is covered automatically (and by which check) or stays manual

### Should Have Features

#### Feature 9: Pin the Obsidian version under test
- **User Story:** As the maintainer, I want to run the suite against a specific Obsidian version so that I can test exactly the plugin's minimum version.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the maintainer names an Obsidian version, When the suite runs, Then that version's app package is used for the temporary instance (downloaded once and cached locally, never committed) and the run reports the version it tested
  - [ ] Given the requested version is older than the installed Obsidian's installer supports, When the suite starts, Then it stops with an explanation instead of running against a different version

#### Feature 10: Open an instance for manual inspection
- **User Story:** As the maintainer, I want to open the same temporary, seeded Obsidian and keep it open so that I can inspect a problem or walk the remaining manual rows.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the open command, When it runs, Then a temporary Obsidian with the seeded vault and current Hashi build opens and stays open until the maintainer closes it, after which its temporary files are removed
  - [ ] Given the open command with an empty-vault option, When it runs, Then the vault contains only Hashi and no seeded notes

### Could Have Features
- Live smoke checks for other Hashi surfaces (chat view in disconnected state, suggestions editor, garden-audit editor, instruction fixer, executor modal, status-bar popover) — the harness should make them easy to add later.

### Won't Have (This Phase)
- **Docker / Tomo-dependent checks** (007 rows 6.3 attach, 6.4 disconnect, 6.5 container stop) — owner decision: stay manual.
- **Docs images that need a real Tomo container** (populated instance picker, session view zoom, active file in Claude).
- **Running in CI or as a merge gate**; Linux or Windows support; headless runs.
- **Pixel-by-pixel image comparison** against reference images.
- **Testing Obsidian's own installer behaviour** (007 row 10.2).

## Detailed Feature Specifications

### Feature: Automated checks for spec 007's settings tab (Feature 3)
**Description:** The live suite turns the 89 automatable rows of spec 007's checklist into checks that run in the temporary instance. Each check sets up its own state (seeded settings, theme, bridge on/off, stand-in client or port holder), performs the user action (open settings, type, click, drag, search, switch tabs), and verifies what a user would see.

**User Flow:**
1. Maintainer builds Hashi and starts the live suite.
2. System launches the temporary instance and confirms Hashi is loaded and Obsidian meets the minimum version.
3. System runs the checks area by area (header, icon, groups, carry-over and defaults, validation and folders, connection, IDE bridge, search, lists, manifest).
4. For checks needing a different starting state (fresh install, previous settings), the system relaunches with a different seed.
5. System closes the instance and prints the summary with per-row results and the manual remainder.

**Business Rules:**
- Rule 1: Each check names the 007 checklist row(s) it covers; the summary is per row.
- Rule 2: A check never depends on another check's side effects; state is set up per check (or per relaunch).
- Rule 3: Stand-ins (fake bridge client, port holder) are started and stopped by the check that needs them.
- Rule 4: Visual-judgement rows are covered by an automated assertion where one exists plus a review screenshot.
- Rule 5: The 4 manual rows are listed in every summary so they are not forgotten.

**Edge Cases:**
- Obsidian opens settings in a separate window → checks still find the settings tab.
- Settings search shows a list of hits that must be clicked → checks click the hit before verifying the target row.
- Drag-and-drop reorder is timing-sensitive → retried a bounded number of times before failing, and reported if flaky.
- Clipboard access may be restricted → the Copy check reports skipped with the reason rather than failing.
- The maintainer's Docker daemon is running → the picker check still only checks that the picker opens.

## Success Metrics

### Key Performance Indicators

- **Adoption:** Spec 007's release QA is done with the live suite; afterwards 89 of 93 rows are automated and the manual remainder is 4 rows.
- **Engagement:** The live suite and screenshot command are run before each Hashi release that touches the UI.
- **Quality:** Three consecutive full runs on the maintainer's Mac are green (no flaky failures); a full run takes under 10 minutes; zero files written outside the temporary profile/vault, the run output folder and (for the screenshot command) the assets folder.
- **Business Impact:** The twelve missing or stale docs images are present and current after the first screenshot run; spec 007 merges on a green live run.

### Tracking Requirements
No telemetry (MiYo Constitution). Measured from the harness's own local output:

| Event | Properties | Purpose |
|-------|------------|---------|
| Live run summary | rows passed / failed / skipped / manual, duration, Obsidian version | Adoption + Quality KPIs |
| Three-run stability check (manual, before 007 merge) | pass/fail per run | Quality KPI (flakiness) |
| Screenshot command report | images written / failed | Business Impact KPI |
| File-change check after a run | files changed outside allowed locations | Quality KPI (isolation) |

---

## Constraints and Assumptions

### Constraints
- Runs only on the maintainer's macOS host with Obsidian installed; development happens in a Docker container without Obsidian.
- Must not collide with the existing Docker live suite (its names and its CI job).
- No new runtime dependencies for the plugin; development dependencies kept minimal and pinned.
- Obsidian binaries are never committed or redistributed (Obsidian's licence); version pinning downloads to a local, uncommitted cache.
- MiYo Constitution: no telemetry; tests must not touch real vault content; the real QA vault (`test/Hashi/`) holds real notes and is never used.
- Must follow the sibling plugins' approach (obsidian-manabi, obsidian-story-forge) so the MiYo plugins share one way of live testing.

### Assumptions
- The maintainer's Obsidian installation is version 1.14.4 or newer.
- Obsidian accepts a separate profile directory and remote debugging, as it does for the sibling plugins.
- The sibling plugins' harness can be adapted to Hashi without fundamental changes.
- Network access for the optional version download is available on the host.

## Risks and Mitigations

| Risk | Impact | Likelihood | Mitigation |
|------|--------|------------|------------|
| A live run touches the maintainer's real profile, vaults or running Hashi | High | Low | Separate profile and vault per run; free-port policy; isolation check after a run (Quality KPI) |
| Flaky UI checks (timing, drag-and-drop, focus) | Medium | Medium | Wait-for-condition instead of fixed delays; bounded retries; three-run stability gate |
| A future Obsidian update changes internal UI structure the checks rely on | Medium | Medium | Checks rely on Hashi's own markup where possible; version is reported in every run; version pinning (Feature 9) |
| Live checks accidentally run in the normal test run or CI | Medium | Low | Explicit exclusion; Feature 2 criteria |
| Screenshots differ between runs (fonts, animations, caret) | Low | Medium | Fixed window size and theme; clean-state styling; stable demo content |
| Screenshot demo vault leaks real content | High | Low | Demo content is invented and committed as fixtures; review the image diff before committing |

## Open Questions

- [x] Docker-dependent rows → manual (owner, 2026-12-09)
- [x] Docs screenshots → all producible without Docker, ~12 images (owner, 2026-12-09)
- [x] Separate spec vs. 007 phase → separate spec 008; 007 merges on a green 008 run (owner, 2026-12-09)

---

## Supporting Research

### Competitive Analysis
- **obsidian-manabi (MiYo):** custom harness launching the installed Obsidian with a temporary profile and vault, driven over the Chrome DevTools Protocol; live checks, opt-in review screenshots with theme verification, committed docs screenshots, optional version pinning; macOS only; skips in container/CI. Covers its declarative settings tab and settings search.
- **obsidian-story-forge (MiYo):** same harness family; its live-testing doc marks each manual checklist item as covered, partly covered or manual.
- **wdio-obsidian-service (community):** WebdriverIO-based alternative; not used by the sibling plugins, which avoid the dependency footprint.

### User Research
- Spec 007 QA inventory (2026-12-09): 93 rows → 85 automatable directly, 4 with a local stand-in, 3 need a real Docker/Tomo, 1 is Obsidian installer behaviour.
- Hashi load behaviour: no Docker contact unless an instance is remembered; IDE bridge off by default and only binds to localhost; no files written outside the plugin's data; the only global side effect is the bridge's TCP port.
- Docs assets: 3 stale settings screenshots; 12 referenced images missing, about 10 producible without Docker.

### Market Data
Not applicable (internal developer tooling).
