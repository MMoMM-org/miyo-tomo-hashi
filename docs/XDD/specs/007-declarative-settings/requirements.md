---
title: "Declarative settings tab (Kokoro ADR-032)"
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
Hashi's settings look and behave like a native Obsidian 1.13+ settings page: every setting is findable from Obsidian's built-in settings search, the tab has its own icon in the settings sidebar, and it shares one layout with the other MiYo plugins.

### Problem Statement
Obsidian 1.13.0 (2026-05-28) made declarative setting definitions the settings API and deprecated the imperative `display()` rendering Hashi uses today. Consequences for Hashi users now:

- **Not searchable.** Only plugins with declarative settings appear in Obsidian's built-in settings search. None of Hashi's 13 settings can be found that way; a user must know the tab and scroll it.
- **No sidebar icon.** The Hashi entry in the settings sidebar has no icon, unlike plugins that set one.
- **Inconsistent MiYo look.** Kokoro ADR-032 fixes one settings shape for all MiYo plugins (brand header on top, unheaded general rows, sentence-case groups, lists for collections). Hashi does not follow it yet.
- **Free-text collections.** "Location folders" and "Tag filters" are newline-separated text boxes: a typo or a stray blank line is only cleaned up silently on save, and there is no per-entry add or remove.
- **Deprecated code path.** The Obsidian community linter (eslint-plugin-obsidianmd) already warns `prefer-setting-definitions` on Hashi's tab; the warning set grows once the minimum Obsidian version rises.

Not solving it leaves Hashi as the one MiYo plugin outside settings search and on a deprecated API whose removal date Obsidian has not announced.

### Value Proposition
Users find any Hashi setting by typing what they mean ("port", "docker", "hooks", "tags") in Obsidian's settings search, recognise Hashi in the sidebar by its icon, and edit folder and tag collections entry by entry with a folder picker, while every setting keeps its current value, default and safety checks.

## User Personas

### Primary Persona: Hashi user (vault owner running Tomo)
- **Demographics:** Adult knowledge worker who keeps a personal knowledge vault in Obsidian on macOS (Linux possible). Comfortable with Obsidian settings and community plugins; runs Tomo in Docker. Not necessarily a developer.
- **Goals:** Configure Hashi once (Tomo container, inbox folder, execution mode, hooks policy, picker filters) and change single settings later without hunting for them; trust that a setting change does what its name says.
- **Pain Points:** Has to remember which plugin tab holds a setting; Obsidian's search finds nothing for Hashi; multi-line text boxes for folder and tag lists invite silent typos.

### Secondary Personas
**MiYo maintainer (plugin author / reviewer).** Maintains several MiYo Obsidian plugins and reviews them against Kokoro ADRs and the Obsidian community review. Goal: one settings pattern across plugins, a clean community-review scorecard, and settings that can be verified with automated tests instead of manual clicking. Pain point: Hashi's imperative tab draws linter warnings and is only testable by inspecting rendered page markup.

## User Journey Maps

### Primary User Journey: Find and change one setting
1. **Awareness:** The user wants to change something specific (e.g. the IDE bridge port, or which tags the suggestions picker offers).
2. **Consideration:** They either open Settings → Hashi and scroll, or type a term into Obsidian's settings search.
3. **Adoption:** Search lists the Hashi setting with its name and Hashi as its source; they choose it.
4. **Usage:** The Hashi tab opens at that setting; they change it; the change is saved immediately and takes effect as it does today (e.g. a server restarts, a picker is narrowed).
5. **Retention:** Next time they go straight to search; the sidebar icon makes the Hashi tab easy to spot when browsing.

### Secondary User Journeys
**A — First-time setup (primary persona).** After installing or updating Hashi the user opens its tab: brand header (name, version, author, documentation link, tagline, hanko) at the top, then the sections Tomo chat, Tomo context, Instruction executor, Suggestions editor in sentence case. They connect to a Tomo instance, set the inbox folder with the folder picker, choose an execution mode and hooks policy, and add location folders and tag filters one entry at a time.

**B — Correcting invalid input (primary persona).** The user types an unsafe vault path (e.g. `../outside`) into the inbox folder or an out-of-range port. The tab shows the reason inline at that setting; the stored value stays the last valid one.

**C — Update on an older Obsidian (primary persona).** A user still on Obsidian below the new minimum version is not offered the Hashi update by Obsidian's community plugin installer and keeps the version they have; after updating Obsidian they receive it.

**D — Reviewing a release (secondary persona).** The maintainer runs the lint and test suite: no settings-API deprecation warnings, and automated tests verify every setting's name, default, validation and section without rendering the page by hand.

## Feature Requirements

### Must Have Features

#### Feature 1: Brand header as the first row
- **User Story:** As a Hashi user, I want the Hashi brand header at the top of the tab so that I can see which plugin and version I am configuring and reach its documentation.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the Hashi settings tab is open, When it renders, Then the first row shows the plugin name, version, author (a link when the manifest has an author URL), a "Documentation" link, the tagline "Bridge to your Tomo session — chat, review, run." and the hanko image, without a section heading above it
  - [ ] Given the user types a word from the header (e.g. "Documentation" or the tagline) into Obsidian's settings search, When results appear, Then the header row is not among them
  - [ ] Given the user switches to another settings tab and back, or closes and reopens settings, 10 consecutive times, When the Hashi tab renders again, Then exactly one header is shown and no error occurs

#### Feature 2: Sidebar icon
- **User Story:** As a Hashi user, I want an icon next to "Hashi" in the settings sidebar so that I can spot the tab quickly.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given Hashi is enabled, When the user opens Obsidian settings, Then the Hashi entry in the sidebar shows Hashi's own icon, drawn in the theme's icon colour in light and dark mode
  - [ ] Given Hashi is disabled, When the user opens Obsidian settings, Then no Hashi entry or icon appears and other plugins' icons are unaffected

#### Feature 3: Settings layout and sections
- **User Story:** As a Hashi user, I want the settings grouped into the four Hashi areas in a fixed order so that related settings stay together.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the tab is open, When it renders, Then below the header come the groups "Tomo chat", "Tomo context", "Instruction executor", "Suggestions editor" in that order, each heading in sentence case and none containing the word "settings"
  - [ ] Given the tab is open, When it renders, Then each existing setting appears in the same group and the same order as before the migration, with its current name and description — except: the connection status block becomes a row named "Connection"; Port gains the description "1024–65535, not 23026 (Kado). Locked while the bridge is running." (replacing the old "(locked while running)" text); the Location folders and Tag filters descriptions drop "one per line"; and those two collections sit directly below the Suggestions editor group (Obsidian cannot nest a list inside a group)
  - [ ] Given a future setting that applies to Hashi as a whole is added, When the tab renders, Then it appears directly below the header without a heading (rule recorded for the layout; today Hashi has no such setting, so no unheaded rows are shown)

#### Feature 4: Every setting keeps its value, default and checks
- **User Story:** As a Hashi user, I want all my settings to carry over unchanged and to be checked the same way so that the migration changes nothing about how Hashi behaves.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given a vault with saved Hashi settings from the previous version, When the user updates Hashi and opens the tab, Then all 13 settings (Container component, Enable, Port, Tomo inbox folder, Execution mode, Run log retention, Clean up after full apply, Hooks directory, Hooks, Debug logging, Template folder, Location folders, Tag filters) show their saved values and the auth token is unchanged
  - [ ] Given a fresh install, When the tab opens, Then each setting shows its documented default (Container component "tomo"; IDE bridge off on port 23027; Execution mode "Confirm before run"; Run log retention "Always keep"; Clean up after full apply off; Hooks directory ".tomo-hashi/hooks"; Hooks "Ask"; Debug logging off; Tomo inbox folder, Template folder, Location folders and Tag filters empty)
  - [ ] Given the user changes any setting, When the change is made, Then it is saved immediately without a save button
  - [ ] Given the user enters an unsafe vault path (absolute, drive letter, `..` segment or empty segment) in Tomo inbox folder or Hooks directory, When the value is entered, Then the reason is shown inline at that setting and the saved value stays the last valid one
  - [ ] Given the IDE bridge is stopped and the user enters a port outside 1024–65535, the value 23026 (reserved for Kado), or a non-number, When the value is entered, Then the reason is shown inline and the saved port stays unchanged
  - [ ] Given a dropdown setting (Execution mode, Run log retention, Hooks), When the user opens it, Then exactly these options are offered: Execution mode — "Confirm before run", "Auto-run with preview", "Silent"; Run log retention — "Always keep", "Only after failed runs"; Hooks — "Enabled", "Disabled", "Ask"
  - [ ] Given the user picks a folder for Tomo inbox folder, Hooks directory or Template folder, When the folder picker is used, Then only existing, non-hidden vault folders are offered and the picked path is saved (a hidden folder such as the default `.tomo-hashi/hooks` is typed, as today)

#### Feature 5: Live connection and IDE bridge controls
- **User Story:** As a Hashi user, I want the connection and IDE bridge controls to keep working in the new tab so that I can connect to Tomo and manage the bridge from settings.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the Tomo chat group is shown, When the connection state changes (disconnected, attaching, connected, reconnecting, error), Then the status line updates while the tab stays open, without reopening it
  - [ ] Given Hashi is disconnected, When the user presses Connect, Then the Tomo instance picker opens; Given it is connected, When the user presses Disconnect, Then the session disconnects
  - [ ] Given the user turns the IDE bridge on or off, When the toggle changes, Then the bridge starts or stops and the status, port and token rows reflect the new state without reopening the tab
  - [ ] Given the IDE bridge is running, When the tab renders, Then the port is shown as locked (read-only) with the current port
  - [ ] Given the user presses Copy on the auth token, When the clipboard write succeeds, Then the button reads "Copied!" for 1.5 seconds and then "Copy" again; When it fails, Then a notice says the copy failed
  - [ ] Given the user presses Regenerate and confirms, When the new token is created, Then the new token is shown and a notice confirms it; Given they cancel, Then the token is unchanged
  - [ ] Given the user leaves the tab or closes settings, When the tab is torn down, Then no status listener or timer from the tab keeps running (repeated open/close does not accumulate them)

#### Feature 6: Findable in Obsidian's settings search
- **User Story:** As a Hashi user, I want to find each Hashi setting through Obsidian's settings search, including by words that are not in its name, so that I do not need to know where it lives.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given Hashi is enabled, When the user searches for any word of a Hashi setting's name, Then that setting is listed as a Hashi result
  - [ ] Given the user searches for a related term that is not in the name (e.g. "docker" or "label" for Container component, "IDE" or "websocket" for the Tomo context settings, "scripts" for Hooks, "verbose" for Debug logging, "trash" or "delete" for Clean up after full apply), When results appear, Then the matching setting is listed
  - [ ] Given the user searches for the text of an individual list entry (a location folder or tag prefix they added), When results appear, Then the entry itself is not listed as a separate result

#### Feature 7: Location folders and tag filters as editable lists
- **User Story:** As a Hashi user, I want to add and remove location folders and tag prefixes one entry at a time so that I cannot break the list with a stray line or typo.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the Suggestions section, When it renders, Then directly below the Suggestions editor group "Location folders" and "Tag filters" each appear as a named row with its description, followed by a list with one row per saved entry, in saved order
  - [ ] Given a list is empty, When it renders, Then it shows "All folders are offered." (Location folders) or "All tags are offered." (Tag filters)
  - [ ] Given the user adds a location folder, When they choose it, Then they pick from existing vault folders only, the entry is appended and saved, and the list shows it at once
  - [ ] Given the user adds a tag filter, When they enter a prefix, Then it is trimmed, an empty or duplicate value is not added, and a valid value is appended and saved
  - [ ] Given the user deletes an entry, When they confirm the delete action, Then exactly that entry is removed and saved and the remaining entries keep their order
  - [ ] Given entries saved by the previous version (from the old one-per-line text box), When the user opens the tab after updating, Then each previous line appears as one list entry

#### Feature 8: New minimum Obsidian version
- **User Story:** As a Hashi user, I want Obsidian to install this Hashi version only where it works so that an update never leaves me with an empty settings tab.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given the released plugin manifest, When it is published, Then it declares Obsidian 1.14.4 as the minimum app version
  - [ ] Given a user on Obsidian older than 1.14.4, When Obsidian checks for plugin updates, Then this version is not offered and the previously installed Hashi keeps working

#### Feature 9: Configuration documentation matches the tab
- **User Story:** As a Hashi user, I want the configuration documentation to match what I see so that I can rely on it.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given `docs/configuration.md`, When it is read next to the tab, Then it lists the same four sections in the same order with the same setting names, defaults (including Hooks default "Ask") and the list-based Location folders and Tag filters
  - [ ] Given the README and installation docs, When they state a minimum Obsidian version, Then it is 1.14.4

### Should Have Features

#### Feature 10: Reorder list entries
- **User Story:** As a Hashi user, I want to drag location folders and tag filters into a different order so that I can keep my lists tidy.
- **Acceptance Criteria (Gherkin Format):**
  - [ ] Given a list with at least two entries, When the user drags an entry to a new position, Then the new order is saved and shown after reopening the tab
  - [ ] Given a list with one entry, When it renders, Then reordering has no effect and the entry stays

### Could Have Features
- **Live IDE bridge status while the tab stays open.** Today the Status row is read when the tab renders and after the Enable toggle; client connects/disconnects while the tab is open are not reflected until it re-renders. *Realised by SDD ADR-3* (the Status row subscribes to the bridge state), so no separate work is planned.

### Won't Have (This Phase)
- **Moving the IDE bridge auth token out of `data.json`** (e.g. into Obsidian's secret storage). Owner decision 2026-12-09: storage stays as is; this spec changes the settings UI only.
- **Sub-pages for settings areas.** No Hashi area is large enough to need its own page; all four stay groups on one page.
- **New settings or changed defaults.** No setting is added, removed or renamed (except presentation of Location folders/Tag filters as lists).
- **A path-safety check for Template folder.** It has none today; adding one is a behaviour change outside this migration.
- **Support for Obsidian below 1.14.4** (no fallback rendering).
- **Changes to the chat view zoom, instance memory or one-time warning flags** — these are stored settings without a control in the tab and stay untouched.

## Detailed Feature Specifications

### Feature: Location folders and tag filters as editable lists (Feature 7)
**Description:** Two collections that narrow the Suggestions editor's pickers become lists. Each saved entry is one row with a delete control. Each list has an add control. An empty list means "no limit" (all folders / all tags), as today.

**User Flow:**
1. User opens Settings → Hashi → Suggestions editor.
2. System shows "Location folders" and "Tag filters" with current entries, or an empty-state text.
3. User chooses "add" on Location folders.
4. System offers existing vault folders to pick from.
5. User picks a folder.
6. System appends it, saves, and shows the new row.
7. User deletes an entry.
8. System removes exactly that entry, saves, and redraws the list.

**Business Rules:**
- Rule 1: A location folder entry is always an existing vault folder at the time it is added; subfolders are included in the picker limit, as today.
- Rule 2: A tag filter entry is a trimmed, non-empty prefix (e.g. `topic/`); duplicates are not added.
- Rule 3: An empty list means no limit; it is never treated as "offer nothing".
- Rule 4: Order of entries is preserved; it has no effect on filtering.
- Rule 5: Values saved by earlier versions are read as-is (each saved item becomes one entry); nothing is rewritten until the user edits the list.
- Rule 6: Every add, delete (and reorder, Feature 10) is saved immediately.

**Edge Cases:**
- A saved location folder no longer exists in the vault → Expected: it stays listed and can be deleted; the picker behaves as today for a missing folder.
- The user tries to add a folder already in the list → Expected: it is not added twice.
- The vault has no folders besides the root → Expected: the add control offers nothing to pick and the list stays unchanged; no error.
- Settings file edited by hand to contain blank or whitespace entries → Expected: shown as-is and deletable; blank entries are ignored by the pickers, as today.
- Two deletes in quick succession → Expected: each removes the entry the user clicked, not a neighbour.

## Success Metrics

### Key Performance Indicators
Hashi has no telemetry (MiYo Constitution L1: no analytics or background network calls). Success is measured in the release build and by manual QA, not by user tracking.

- **Adoption:** 100% of Hashi's 13 settings (listed in Feature 4 AC1) and the three live rows (Connection, Status, Auth token) are returned by Obsidian's settings search for their name (verified in the QA vault).
- **Engagement:** The aliases in Feature 6 return their setting in search (each listed alias checked once in the QA vault).
- **Quality:** Zero settings-API deprecation warnings from the Obsidian linter (`prefer-setting-definitions`, `no-deprecated-display`, `prefer-update-over-display`); all automated tests pass; zero errors in the developer console across 10 consecutive open/switch/close cycles of the settings window.
- **Business Impact:** Hashi follows the MiYo settings shape (Kokoro ADR-032) and its community-hub scorecard shows no new settings-related warnings; the Kokoro handoff is closed with the release version.

### Tracking Requirements

| Event | Properties | Purpose |
|-------|------------|---------|
| Lint run in CI | settings-tab rule warnings (count) | Quality KPI: no deprecation warnings |
| Automated test run in CI | per-setting name, group, default, validation accept/reject results | Quality KPI + Feature 4 regression guard |
| Manual QA: settings search per setting and alias | setting name, search term, found yes/no | Adoption + Engagement KPIs |
| Manual QA: open/switch/close cycles | console errors (count), duplicate headers (count) | Quality KPI, Features 1 and 5 |
| Community-hub scorecard after release | settings-related findings | Business Impact KPI |

---

## Constraints and Assumptions

### Constraints
- Obsidian's settings API decides how rows look, how search works and what can be customised; Hashi can only use what the API offers (e.g. a setting name is plain text).
- Minimum Obsidian version becomes 1.14.4 (owner decision 2026-12-09; ADR-032's 1.13.0 floor is not usable because the API changed incompatibly in 1.13.1).
- Kokoro ADR-032 pins the target shape (declarative only, brand header first and not searchable, own sidebar icon, groups/lists, aliases); deviations need a Kokoro update.
- Desktop only, as today; macOS is the primary platform.
- MiYo Constitution: no telemetry; vault content and settings stay local; filesystem/path validation must keep tests for accept and reject paths.
- One spec, one feature: no unrelated behaviour changes ride along.

### Assumptions
- Hashi users update Obsidian regularly; Obsidian 1.16 is current (2026-12), so few users are below 1.14.4.
- Obsidian's community plugin installer withholds an update whose minimum app version is above the installed Obsidian (standard Obsidian behaviour).
- The hanko PNG cannot be used as a sidebar icon; a separate monochrome glyph is needed (per ADR-032).
- Existing saved settings need no migration step: every stored value keeps its meaning.

## Risks and Mitigations

| Risk | Impact | Likelihood | Mitigation |
|------|--------|------------|------------|
| A setting's behaviour silently changes in the migration (default, validation, side effect) | High | Medium | Feature 4 acceptance criteria per setting; automated tests for every default and every accept/reject path; QA vault walk |
| Custom rows (header, connection, token) leave listeners or timers running or crash when switching tabs | High | Medium | Feature 1 and 5 criteria for repeated open/switch/close; console-error check in QA |
| Users on Obsidian < 1.14.4 lose the update path | Low | Low | Obsidian withholds the update; README states the minimum version |
| Obsidian's settings API changes again (it changed in 1.13.1) | Medium | Medium | Build against current API types; pin the minimum version; type-check catches signature drift |
| Settings search finds the brand header or list entries, cluttering results | Low | Medium | Feature 1 and 6 criteria exclude them |
| Documentation drifts again from the tab | Medium | Medium | Feature 9 rewrites configuration.md in the same change |

## Open Questions

- [x] Minimum Obsidian version → 1.14.4 (decided 2026-12-09)
- [x] Location folders / Tag filters form → lists (decided 2026-12-09)
- [x] Auth token storage → unchanged (decided 2026-12-09)
- [x] Documentation rewrite inside this spec → yes (decided 2026-12-09)
- [x] Sidebar icon artwork → 橋 ("bridge") kanji as a single-colour vector glyph, matching the status bar (decided 2026-12-09)

---

## Supporting Research

### Competitive Analysis
- **Linter (platers/obsidian-linter):** declarative-only settings with minimum Obsidian 1.14.4; general rows first without heading, then groups and per-category pages; editable collections as lists inside a page with an add form; side-effect toggles as custom rows. Shows the target pattern works for a large settings surface.
- **Notebook Navigator:** registers its own vector glyph and uses it as the settings sidebar icon — the pattern ADR-032 asks for (reviewed as a pattern only; GPL-3.0, no code reused).
- **Manabi (MiYo):** brand header as the first custom row of a declarative tab — the in-house precedent for Feature 1.

### User Research
- Inventory of the current tab (2026-12-09): 4 sections, 13 persisted controls, plus a live connection block, IDE status, auth token with Copy/Regenerate, 3 folder pickers, 2 newline text boxes; documentation drift found (Hooks default documented as Disabled but is Ask; "three sections" vs four; Suggestions editor section missing from configuration.md).
- Obsidian developer documentation ("Settings", "Migrate to declarative settings") and the API types for Obsidian 1.13–1.16: only declarative tabs appear in settings search; style guide asks for sentence case, no "settings" in headings, general settings first without heading, text boxes avoided.

### Market Data
- Obsidian 1.13.0 introduced declarative settings on 2026-05-28; the current release line is 1.16 (npm `obsidian` 1.16.0, 2026-12-03). Obsidian has not announced a removal date for the deprecated `display()` path.
