# Specification: 007-declarative-settings

## Status

| Field | Value |
|-------|-------|
| **Created** | 2026-12-09 |
| **Current Phase** | Implemented |
| **Decomposition tier** | Incremental |
| **Model tier** | hard |
| **Last Updated** | 2026-12-12 |

## Documents

| Document | Status | Notes |
|----------|--------|-------|
| requirements.md | completed | 10 features (9 Must, 1 Should), 37 ACs |
| solution.md | completed | 9 ADRs confirmed, 26 SDD ACs traced to PRD |
| plan/ | completed | 4 phases, 15 tasks (5 parallel); validated 2026-12-09 |

**Status values**: `pending` | `in_progress` | `completed` | `skipped`

**Decomposition tier**: `Direct` (no plan) | `Incremental` (phase plan). Set by the classifier at the decomposition step and confirmed by the user; leave the placeholder until then. Read back by `spec.py --read`, which treats anything it does not recognise as absent.

**Model tier**: `routine` | `hard` | `frontier`. The classifier recommends it at the decomposition step and the user confirms it; leave the placeholder until then. `spec.py --read` treats anything it does not recognise as absent.

## Decisions Log

| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-12-09 | Spec created | Kokoro ADR-032 handoff (`_inbox/from-kokoro/2026-11-27_kokoro-to-hashi_declarative-settings-adr-032.md`) asks Hashi to move its settings tab to Obsidian's declarative settings API via the spec workflow |
| 2026-12-09 | Research mode: Standard; start with PRD | Single repo, one API migration; ADR-032 already pins the target shape |
| 2026-12-09 | `minAppVersion` → 1.14.4 (not ADR-032's 1.13.0 floor) | 1.13.1 changed `action`/`addItem.action`/`group.search` signatures incompatibly, so 1.13.0 is not a usable floor; 1.14.4 matches the lockfile's `obsidian` types and the Linter reference, and brings item `id` (1.14.0) and `secret` (1.13.2) |
| 2026-12-09 | Location folders + Tag filters → declarative `list` (were newline textareas) | ADR-032 "editable collections → list"; per-entry add/delete instead of free-text lines |
| 2026-12-09 | IDE-bridge auth token storage unchanged (stays in data.json, render row with Copy/Regenerate) | Owner decision: keep as is; spec 007 is a UI migration, no storage change, no follow-up issue |
| 2026-12-09 | `docs/configuration.md` rewritten within 007 | Settings page is restructured anyway; also fixes existing drift (Hooks default `ask` not Disabled, four sections not three, missing Suggestions editor section) |
| 2026-12-09 | PRD approved; sidebar icon = 橋 kanji SVG glyph | Owner approval; 橋 matches the status-bar glyph (Hashi = bridge) |
| 2026-12-09 | SDD approved — ADR-1..9 confirmed | Pure definition builder + thin adapter; single write path via saveSettings; render rows own cleanup (IDE status becomes live, absorbs PRD Could-have); Port = disabled number control; built-in folder control, FolderSuggest deleted; lists as own blocks + TextPromptModal; 橋 icon outline from Noto Sans JP (OFL); minApp + obsidian 1.14.4; tests on definitions |
| 2026-12-09 | Decomposition tier: Incremental | Classifier recommended Incremental (9 Must features; 6 new components: definitions, settingValues, rows, lists, TextPromptModal, hashiIcon; 37 PRD ACs; no parallel markers in PRD/SDD — the plan later marks 5 parallel tasks). Accepted. |
| 2026-12-09 | Model tier: hard | Classifier recommended hard (adr_count=9; high_risks=2; novel_pattern=false — only existing patterns extended). Accepted. |
| 2026-12-09 | Spec validation (2 validators) — fixes applied to PRD, SDD, plan | 6 FAIL: obsidian is a peerDependency (→ `>=1.14.4`, stays peer); token-persistence test covers port+enable, not regenerate; Enable must `update()` not `refreshDomState()` (first start() creates the token); connection onClick registered once, action chosen at click time; lists cannot nest in a group and have no name/desc → headingless group with a searchable name+desc row before each list; PRD list placement aligned. Also: 13 settings (not 14) named; PRD copy exceptions recorded (Connection row name, Port desc); vague ACs pinned (10 cycles, 1.5 s, empty-state texts, dropdown labels); header infoEl hidden; port 0 case; hidden-folder note; T1.3 depends on T1.1; extra FolderSuggest comment sites; QA rows for update() redraw, folder typing/clearing, first-start token |
| 2026-12-09 | Phase 1 complete (T1.1–T1.4, commits b4d813b..a82e9ee) | All tasks PASS spec + code-quality review; suite gate green (165 files / 2857 tests, baseline 0 failures). T1.3 needed one fix round (OFL notice) |
| 2026-12-09 | Phase 1 drift: spec updated | THIRD_PARTY_NOTICES.md + README licence line added to Directory Map; HASHI_ICON_SVG documents stroke="none"; ADR-7 attribution = repo notice only (owner: sufficient, no legal comment in main.js); TextPromptModal gets a Cancel button (owner); EditableKey compile-tied to the value rules; T3.2 removes the duplicate SettingsPersistence |
| 2026-12-09 | Phase 2 complete (T2.1–T2.3, commits 43de32c..e936ad8 + drift fix 641a979) | All tasks PASS spec + code-quality review; T2.2 and T2.3 needed one fix round each (disposed copy timer + tests; lists log + refresh on failed save). Suite gate green twice in isolation (167 files / 2919 tests); 3 one-off failures seen by an implementer were load effects from parallel full-suite runs |
| 2026-12-09 | Phase 2 drift: spec updated | Error Handling: lists log a failed save and still refresh; failed Regenerate is caught + logged (ConfirmModal voids the promise). ADR-3: header returns undefined. ADR-6: lists headingless. UI copy for list add/prompt recorded. Gotcha: addItem.action is (el). T3.2: rebuild definitions per call, wiring notes, `[hashi]` log prefix + rows.ts comment carry-overs; T3.3: collapse header controlEl; T4.2: confirm `+` shows on headingless lists |
| 2026-12-09 | T3.3 waiver: dead-CSS removal ahead of T3.2 | Code review flagged that 9bdc114 removes `.hashi-settings-connection` / `.hashi-settings-status` while the legacy tab still uses them (cosmetic regression in intermediate commits only). Accepted: the branch merges as one PR and T3.2 deletes the legacy tab; T3.4 verifies with git grep. Advisory: QA checks the header row for a `.setting-item` border (T4.2) |
| 2026-12-09 | Phase 3 complete (T3.1–T3.3 + follow-up; commits 9bdc114, 21f65cb, e189dcc, 638ff0b, 7ca35c5) | Declarative-only tab live: SettingsTab 706 → 121 LOC, FolderSuggest removed, minAppVersion 1.14.4, peer obsidian >=1.14.4, eslint override removed; eslint 0 errors / 0 warnings; suite green (168 files / 2895 tests — count down because the old 987-line DOM suite was replaced). T3.1 needed one fix (no new hooksDir placeholder); follow-up added update() in finally after bridge start/stop + literal PRD defaults test |
| 2026-12-09 | Phase 3 drift: spec updated | Error Handling: rejected values are not logged (validate shows the reason; debug-warn clause dropped); bridge start/stop failure propagates but update() runs in finally. Directory Map lists InstancePickerModal.test.ts and styles-settings-header.test.ts. T4.1: installation.md line is replaced (not added), HeaderSection comment fix, copy source of truth, 3 stale screenshots; T4.2: port-in-use and live-status QA rows |
| 2026-12-09 | Release marker: minor, no `!` (owner decision) | Raising minAppVersion to 1.14.4 ships as the next minor (0.34.0): Obsidian withholds the update from older apps; README/installation state the minimum. PR/squash title uses `feat(settings): …` without `!` |
| 2026-12-09 | QA approach: automated temporary-Obsidian harness (owner decision) | Instead of a manual 93-row walk, adopt the approach of sibling plugins (obsidian-manabi, storyforge): temporary Obsidian instance, seeded vault, automated UI tests + screenshots where possible; manual-qa-checklist.md stays the row inventory the harness covers. Research in progress |
| 2026-12-09 | 007 T4.2/T4.3 gated on spec 008 (owner decision) | The 93-row manual-qa-checklist.md becomes the coverage inventory for spec 008 (Obsidian live harness ported from obsidian-manabi / obsidian-story-forge: temporary profile + vault, CDP-driven, macOS host only, skips in container/CI). Spec 008 is built on a branch from feat/declarative-settings; the 007 PR merges once the 008 host run of the 007 suites is green |
| 2026-12-10 | Likely defects found while writing the 008 live suites (fix at 007 close-out, after the 008 host run confirms) | (1) Row 7.5: a busy bridge port writes no console entry (`wsServer` EADDRINUSE → `onListenError` → `IdeBridge.transitionError` updates the store only; `start()` swallows the rejection), but the checklist expects the error exactly once — fix src (log once on the final listen failure) or correct the row. (2) After a failed bridge start, Enable off leaves Status "Error: …" instead of "Stopped" (`IdeBridge.stop()` returns early when `server === null`). (3) Row 9.9: two quick deletes can remove a neighbour — `lists.ts` deletes by render-time index and redraws only after `await saveSettings()`; delete by value or redraw before saving. The 008 checks assert the checklist as written |
| 2026-12-11 | First 008 host run (Obsidian 1.15.0): one more defect, port message follows Obsidian (owner decisions) | (4) Regenerate token: every Regenerate adds another token span to the Auth token row — `rows.ts` `authToken` appends `.hashi-ide-bridge-token` to `settingEl`, and `update()` re-runs `render` on the same row without removing it; make `render` idempotent and remove the span in its cleanup, with a regression test (fix at 007 close-out, owner decision). Rows 5.5/5.7: Obsidian's built-in number validation shows its own inline message (e.g. "Value must be at least 1024") before Hashi's; the owner accepts Obsidian's built-in message — checklist rows 5.5/5.7 now expect an inline validation message, saved port unchanged. At close-out check whether `settingValues.ts`'s own port message is still reachable (remove it if not) |
| 2026-12-11 | Row 9.20: tag pickers offer parent tags (owner decision) | With empty lists the Suggestions editor's tag picker also offers each tag's parents (#area for #area/garden); intended — a parent tag covers its children. Checklist row 9.20 and the 008 check updated |
| 2026-12-11 | T4.2 close-out fix: busy bridge port logs once (QA row 7.5) | `IdeBridge.startServer` swallowed the listen rejection after setting the store to error, so nothing reached the console. The failed-start teardown now logs `[hashi/ide] IDE bridge could not start: <reason>` via the injected `log.error` (console.error in production) — once per failed attempt (manual start or the crash auto-restart), never from status reads. Commit 944834f |
| 2026-12-11 | T4.2 close-out fix: Enable off after a failed start reads "Stopped" | `IdeBridge.stop()` returned early without a server, leaving Status on "Error: …". From the `error` state it now sets `stopped` (listeners notified); an already-stopped bridge stays a silent no-op. Commit 9323884 |
| 2026-12-11 | T4.2 close-out fix: list delete by rendered value (QA row 9.9) | The stale index was real: the redraw follows `await saveSettings()`, so a second delete click before it indexed the already-shifted array (double click on B in `[A,B,C]` removed B and C). Each built list keeps the values it rendered; `onDelete(i)` removes `rendered[i]` from the live array (entries are unique), an already-gone value is ignored. The 1.15 live check passed on timing. `onReorder` keeps index semantics (a drag is not a double click). SDD Complex Logic updated. Commit 612af4e |
| 2026-12-11 | T4.2 close-out fix: one token span per Auth token row (QA row 7.8) | `authToken` render drops a stale `.hashi-ide-bridge-token` child of `settingEl` before adding its own; the row cleanup removes its span. Commit 2628682 |
| 2026-12-11 | T4.2 check: `validatePort` range message kept | Not dead code: `validatePort` is also the write-path guard in `applySettingValue` (`SettingsTab.setControlValue`), which must reject an out-of-range port whatever the UI shows, and its Kado branch (23026, row 5.6) is Hashi-only. The range message stays as the inline fallback for input Obsidian's min/max check may not cover — the candidate is `12.5` (the number control declares `step: 1`; whether Obsidian enforces step is not documented). The 008 run logs the message shown per input (row 5.5/5.7 `console.log`); if 12.5 shows Obsidian's message, the range text is display-unreachable but stays as the guard |
| 2026-12-11 | Row 5.7 wording from the host log | The 008 host run logged the inline message per input: `80` and `12.5` show Obsidian's built-in "Value must be at least 1024", `abc` shows Hashi's "Port must be a whole number from 1024 to 65535." — so Hashi's range message is reachable (confirms the `validatePort` check). Checklist row 5.7 now names both messages |
| 2026-12-11 | T4.2 check: no out-of-tab write to a tab-rendered setting | Writes outside the tab touch only keys the tab does not render as controls (`chosenInstanceName` — TomoConnection.ts:228, `zoomLevel` — main.ts onZoomChange, `permanentDeleteWarningShown` — main.ts:494) or values read at render time / live (`ideBridgeAuthToken` minted by `IdeBridge.ensurePersistedToken` → the token row reads `getToken()` at render; the Toggle IDE bridge command changes running state only — Status is live via `ideBridgeStore`, the Port lock is a function Obsidian evaluates per render). Hashi does not implement `onExternalSettingsChange` (no hits in src/), so a Sync/data.json change is not loaded into `plugin.settings` at all and the tab matches the plugin's in-memory state. No `update()` call added; reloading external changes would be a separate feature |
| 2026-12-12 | T4.2 release validation done | Host run on Obsidian 1.15.0 (`npm run test:obsidian`): 89 automatable rows pass (7.1/7.2 after freeing port 23027, held by a Kado instance); 10.2 N/A. Rows 6.3–6.5 recorded N/A as an accepted gap (owner): they need a real Tomo container and spec 007 did not change the connection layer. Checklist `status: done`. |
| 2026-12-12 | T4.3 drift check | `/validate` drift for 007: no FAIL; SDD Must-Not-Touch and Directory Map aligned with the IdeBridge close-out fix (adc87b5); manual QA closed by T4.2. |
| 2026-12-12 | Implementation complete | Branch `feat/declarative-settings` (phases 1–4, spec 008 harness merged in via #196, 4 close-out fixes with regression tests); PR to main pending; Kokoro ADR-032 handoff with the release version after merge. |

## Context

Kokoro ADR-032 (`global/decisions/ADR-032-obsidian-declarative-settings.md`): Obsidian 1.13.0 (2026-05-28) made `PluginSettingTab.getSettingDefinitions()` the settings API; `display()` is deprecated and only declarative plugins appear in the built-in settings search.

Kokoro pins the target shape; the mechanism (registry shape, file layout, tests) is Hashi's:

- Declarative only: implement `getSettingDefinitions()`, delete `display()`. `minAppVersion` ≥ 1.13.0 (1.13.2 if `secret` items are used, 1.14.0 if item `id` is used). Bump the `obsidian` dev dependency — 1.12.x types lack the API.
- Brand header stays at the top: first item without heading — a `render` row rendering the existing `HeaderSection` (name · version · author · Documentation, tagline, hanko), `searchable: false`.
- Sidebar icon: `SettingTab.icon` with Hashi's own SVG glyph registered via `addIcon` (the PNG hanko is not usable).
- Layout: general settings directly below the brand row, no heading. Sections → `group` with sentence-case heading; large areas → `page`; editable collections → `list`. `aliases` for search terms not in names.
- Pitfall: a `render` callback must return a cleanup function or `undefined` — anything else crashes 1.13 on page switch.

Hashi today: `src/settings/SettingsTab.ts` with four `setHeading()` sections (Tomo chat, Tomo context, Instruction executor, Suggestions editor); `minAppVersion` 1.7.2.

References: Obsidian developer docs "Settings" and "Migrate to declarative settings"; `obsidianmd/obsidian-api` `obsidian.d.ts` ≥ 1.13; `platers/obsidian-linter` `src/ui/settings.ts` (declarative-only example); Manabi `src/ui/settings/SettingsTab.ts` (`HeaderSection` as first `render` row); Notebook Navigator (`addIcon` + `this.icon`; GPL-3.0 — patterns only, no code).

---
*This file is managed by the xdd-meta skill.*
