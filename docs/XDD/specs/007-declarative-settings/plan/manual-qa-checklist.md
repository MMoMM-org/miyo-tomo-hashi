---
title: "Spec 007 manual QA checklist: declarative settings tab"
status: done
version: "1.0"
generated: 2026-12-09
target_vault: test/Hashi
---

# Manual QA checklist: declarative settings tab (spec 007)

Walk this in real Obsidian 1.14.4 or newer against the test vault `test/Hashi/` (guide: `test/Hashi/SETUP.md`). Fill the `Result` column with PASS, FAIL (plus note) or N/A. Set `status: done` in the frontmatter when every row is walked. Source: `plan/phase-4.md` T4.2 step 3 and the PRD acceptance criteria.

**Deploy the build**

```bash
HASHI_DEPLOY_VAULT=1 npm run build   # writes main.js, manifest.json, styles.css into test/Hashi/.obsidian/plugins/miyo-tomo-hashi/
```

Reload Obsidian (command palette: "Reload app without saving") after each deploy.

**Reset vault content** (keeps `.obsidian/`): `bash test/Hashi/reset-vault.sh`.

**Fresh install (no saved settings):** quit Obsidian, rename `test/Hashi/.obsidian/plugins/miyo-tomo-hashi/data.json` to `data.json.bak` (rename it back to restore), start Obsidian. Because `reset-vault.sh` preserves `.obsidian/`, one-shot flags and settings persist across resets unless you do this.

**Console:** open the developer console (Cmd+Opt+I) before the header and bridge areas and keep it open.

Refs: F = PRD feature, AC = acceptance criterion; ADR-3 and Error Handling are in the SDD. F8 AC2 (Obsidian withholding the update on versions below 1.14.4) is Obsidian behaviour and is not tested here. The `Automated by` column names the spec 008 live check(s) (`npm run test:obsidian`) that prove each row, as `` `file.test.ts` › `check title` `` entries separated by `<br>`, or `manual` for rows only a person can walk; the row-coverage gate in `npm test` fails when it no longer matches the check titles.

## 1. Header (F1)

| # | Step | Expected | Ref | Automated by | Result |
|---|------|----------|-----|--------------|--------|
| 1.1 | Open Settings, select the Hashi tab. | The first row is the brand header: plugin name, version, author, "Documentation" link, tagline "Bridge to your Tomo session — chat, review, run.", hanko image. No group heading above it. | F1 AC1 | `settings-layout.test.ts` › `[007 1.1] the first row is the brand header: name, version, author, Documentation link, tagline, hanko` | PASS (live run 2026-12-12) |
| 1.2 | Look at the header row. | Exactly one header; the plugin name is not shown a second time as a row title or description. | F1 AC1 | `settings-layout.test.ts` › `[007 1.2] exactly one header; the plugin name is not repeated as a row title or description` | PASS (live run 2026-12-12) |
| 1.3 | Look above, inside and below the header row. | No top border or divider line on the header row (if one shows, style `.setting-item.hashi-settings-header`). | T4.2 | `settings-layout.test.ts` › `[007 1.3] the header row has no top border or divider line` | PASS (live run 2026-12-12) |
| 1.4 | Type "Documentation" into settings search, then the tagline text. | The header row is not among the results. | F1 AC2 | `settings-layout.test.ts` › `[007 1.4] settings search for Documentation or the tagline does not list the header` | PASS (live run 2026-12-12) |
| 1.5 | Repeat 10 times: open settings, Hashi tab, switch to another tab, back to Hashi, close settings. Keep the developer console open. | Each time exactly one header; zero console errors across all 10 cycles. | F1 AC3 | `settings-layout.test.ts` › `[007 1.5] 10 open, switch tab, back, close cycles: one header each time, no console errors` | PASS (live run 2026-12-12) |

## 2. Sidebar icon (F2)

| # | Step | Expected | Ref | Automated by | Result |
|---|------|----------|-----|--------------|--------|
| 2.1 | With Hashi enabled, open Settings and look at the sidebar entry for Hashi, light theme. | The 橋 glyph is shown next to the Hashi entry in the theme icon colour. | F2 AC1 | `settings-layout.test.ts` › `[007 2.1] light theme: the 橋 glyph shows next to the Hashi entry in the theme icon colour` | PASS (live run 2026-12-12) |
| 2.2 | Switch to a dark theme and look again. | The glyph is still visible, in the dark theme icon colour. | F2 AC1 | `settings-layout.test.ts` › `[007 2.2] dark theme: the glyph is still visible, in the dark theme icon colour` | PASS (live run 2026-12-12) |
| 2.3 | Disable Hashi in Community plugins, open Settings. | No Hashi entry or icon in the sidebar; other plugins' icons are unchanged. Re-enable Hashi afterwards. | F2 AC2 | `settings-layout.test.ts` › `[007 2.3] with Hashi disabled the sidebar has no Hashi entry or icon; other icons are unchanged` | PASS (live run 2026-12-12) |

## 3. Groups and order (F3)

| # | Step | Expected | Ref | Automated by | Result |
|---|------|----------|-----|--------------|--------|
| 3.1 | Scroll the Hashi tab from the top. | After the header, headings appear in this order: Tomo chat, Tomo context, Instruction executor, Suggestions editor. | F3 AC1 | `settings-layout.test.ts` › `[007 3.1] after the header the headings are Tomo chat, Tomo context, Instruction executor, Suggestions editor` | PASS (live run 2026-12-12) |
| 3.2 | Check every heading. | Sentence case; none contains the word "settings". | F3 AC1 | `settings-layout.test.ts` › `[007 3.2] every heading is sentence case and none contains the word settings` | PASS (live run 2026-12-12) |
| 3.3 | Check rows per group. | Tomo chat: Container component, Connection. Tomo context: Status, Enable, Port, Auth token. Instruction executor: Tomo inbox folder, Execution mode, Run log retention, Clean up after full apply, Hooks directory, Hooks, Debug logging. Suggestions editor: Template folder. | F3 AC2 | `settings-layout.test.ts` › `[007 3.3] each group holds its rows in order` | PASS (live run 2026-12-12) |
| 3.4 | Look below the Suggestions editor group. | "Location folders" row with description "Limit the location picker to these folders (subfolders included). Empty = all folders." then its list; "Tag filters" row with "Limit the tag picker to these tag prefixes (e.g. topic/). Empty = all tags." then its list. Neither description says "one per line". | F3 AC2, F7 AC1 | `settings-layout.test.ts` › `[007 3.4] Location folders and Tag filters follow the Suggestions editor group with their descriptions and lists` | PASS (live run 2026-12-12) |
| 3.5 | Read the Port description. | "1024–65535, not 23026 (Kado). Locked while the bridge is running." | F3 AC2 | `settings-layout.test.ts` › `[007 3.5] the Port description` | PASS (live run 2026-12-12) |
| 3.6 | Open each dropdown (Execution mode, Run log retention, Hooks). | Execution mode: Confirm before run, Auto-run with preview, Silent. Run log retention: Always keep, Only after failed runs. Hooks: Enabled, Disabled, Ask. | F4 AC6 | `settings-layout.test.ts` › `[007 3.6] the Execution mode, Run log retention and Hooks dropdown options` | PASS (live run 2026-12-12) |

## 4. Carry-over and defaults (F4)

| # | Step | Expected | Ref | Automated by | Result |
|---|------|----------|-----|--------------|--------|
| 4.1 | Before the update: with the previous Hashi build, note all 13 settings values and the auth token (or use an existing data.json with non-default values). Deploy this build, reload Obsidian, open the tab. | All 13 settings show the saved values; the auth token is unchanged. | F4 AC1 | `settings-carryover.test.ts` › `[007 4.1] after the upgrade all 13 settings show the saved values; the auth token is unchanged` | PASS (live run 2026-12-12) |
| 4.2 | Fresh install: close Obsidian, rename `test/Hashi/.obsidian/plugins/miyo-tomo-hashi/data.json` to `data.json.bak`, start Obsidian, open the tab. | Container component "tomo" (the stored default — corrected 2026-12-09, spec 008 research: DEFAULT_SETTINGS.containerComponent = "tomo"); Enable off; Port 23027; Execution mode "Confirm before run"; Run log retention "Always keep"; Clean up after full apply off; Hooks directory ".tomo-hashi/hooks"; Hooks "Ask"; Debug logging off. | F4 AC2 | `settings-fresh.test.ts` › `[007 4.2] fresh install: Container component "tomo", Enable off, Port 23027, Confirm before run, Always keep, clean-up off, hooks directory and policy, debug off` | PASS (live run 2026-12-12) |
| 4.3 | Same fresh install: check the remaining settings. | Tomo inbox folder and Template folder empty; Location folders shows "All folders are offered."; Tag filters shows "All tags are offered." | F4 AC2 | `settings-fresh.test.ts` › `[007 4.3] fresh install: Tomo inbox folder and Template folder empty; both lists show their empty state` | PASS (live run 2026-12-12) |
| 4.4 | Change one setting of each control type (text, toggle, dropdown, folder). | Each change is saved at once, no save button (confirm in data.json or after reload). | F4 AC3 | `settings-values.test.ts` › `[007 4.4] a text, toggle, dropdown and folder change is each saved at once, with no save button` | PASS (live run 2026-12-12) |
| 4.5 | Restore the old file: close Obsidian, delete the new data.json, rename `data.json.bak` back, start Obsidian. | Previous values are back (step also resets the fresh-install state). | F4 AC1 | `settings-fresh.test.ts` › `[007 4.5] closing Obsidian, putting the old data.json back and starting again brings the previous values back` | PASS (live run 2026-12-12) |

## 5. Validation and folder controls (F4)

| # | Step | Expected | Ref | Automated by | Result |
|---|------|----------|-----|--------------|--------|
| 5.1 | Type `/abs` into Tomo inbox folder. | Inline message "Invalid path (absolute path)" at that setting; saved value stays the last valid one (reload to confirm). | F4 AC4 | `settings-values.test.ts` › `[007 5.1] /abs in Tomo inbox folder: inline Invalid path (absolute path); saved value unchanged` | PASS (live run 2026-12-12) |
| 5.2 | Type `C:\x` into Hooks directory. | Inline message "Invalid path (Windows drive letter)"; saved value unchanged. | F4 AC4 | `settings-values.test.ts` › `[007 5.2] C:\x in Hooks directory: inline Invalid path (Windows drive letter); saved value unchanged` | PASS (live run 2026-12-12) |
| 5.3 | Type `a/../b` and then `a//b` into Tomo inbox folder. | Inline message "Invalid path (traversal or empty segment)" for both; saved value unchanged. | F4 AC4 | `settings-values.test.ts` › `[007 5.3] a/../b and a//b in Tomo inbox folder: inline Invalid path (traversal or empty segment); saved value unchanged` | PASS (live run 2026-12-12) |
| 5.4 | Type an unsafe path into Template folder. | Accepted without a path check (Template folder has none by design). | PRD Won't Have | `settings-values.test.ts` › `[007 5.4] an unsafe path in Template folder is accepted without a path check` | PASS (live run 2026-12-12) |
| 5.5 | With the bridge stopped, type `80` into Port. | Obsidian's built-in inline validation message (e.g. "Value must be at least 1024"); saved port unchanged. | F4 AC5 | `settings-values.test.ts` › `[007 5.5] bridge stopped, 80 in Port: inline validation message; saved port unchanged` | PASS (live run 2026-12-12) |
| 5.6 | Type `23026` into Port. | Inline message "Port 23026 is reserved for Kado."; saved port unchanged. | F4 AC5 | `settings-values.test.ts` › `[007 5.6] 23026 in Port: inline Port 23026 is reserved for Kado; saved port unchanged` | PASS (live run 2026-12-12) |
| 5.7 | Type `abc` and `12.5` into Port (non-numeric / non-integer). | An inline validation message: Hashi's "Port must be a whole number from 1024 to 65535." for `abc`, Obsidian's built-in message for `12.5`; saved port unchanged. | F4 AC5 | `settings-values.test.ts` › `[007 5.7] abc and 12.5 in Port: inline validation message; saved port unchanged` | PASS (live run 2026-12-12) |
| 5.8 | Tomo inbox folder: type an existing folder path (e.g. `100 Inbox`). | Accepted and saved. | F4 AC4 | `settings-values.test.ts` › `[007 5.8] an existing folder typed into Tomo inbox folder is accepted and saved` | PASS (live run 2026-12-12) |
| 5.9 | Tomo inbox folder: clear the field to empty. | Accepted and saved as empty, no error. | F4 AC7 | `settings-values.test.ts` › `[007 5.9] Tomo inbox folder cleared to empty is accepted and saved as empty, no message` | PASS (live run 2026-12-12) |
| 5.10 | Tomo inbox folder: use the folder suggestions to pick a folder. | Only existing, non-hidden folders are offered; the picked path is saved. | F4 AC7 | `settings-values.test.ts` › `[007 5.10] the Tomo inbox folder picker offers only existing, non-hidden folders and saves the pick` | PASS (live run 2026-12-12) |
| 5.11 | Repeat clear and pick for Hooks directory and Template folder. | Same behaviour: clear to empty works, picker offers only non-hidden folders and saves the pick. | F4 AC7 | `settings-values.test.ts` › `[007 5.11] Hooks directory and Template folder: clearing to empty and picking work like Tomo inbox folder` | PASS (live run 2026-12-12) |
| 5.12 | Hooks directory: look for `.tomo-hashi/hooks` in the picker, then type it. | Hidden folder is not offered in the picker; typing `.tomo-hashi/hooks` is accepted and saved. | F4 AC7 | `settings-values.test.ts` › `[007 5.12] Hooks directory: .tomo-hashi/hooks is not in the picker, but typing it is accepted and saved` | PASS (live run 2026-12-12) |

## 6. Tomo chat: Connection (F5)

| # | Step | Expected | Ref | Automated by | Result |
|---|------|----------|-----|--------------|--------|
| 6.1 | With no Tomo container attached, look at the Connection row. | Description "Disconnected"; button reads "Connect". | F5 AC1 | `settings-connection.test.ts` › `[007 6.1] with no Tomo container attached the Connection row reads "Disconnected" and its button "Connect"` | PASS (live run 2026-12-12) |
| 6.2 | Press Connect. | The Tomo instance picker opens. | F5 AC2 | `settings-connection.test.ts` › `[007 6.2] pressing Connect opens the Tomo instance picker (closed with Escape, nothing picked)` | PASS (live run 2026-12-12) |
| 6.3 | Pick an instance. | With the tab still open the row shows "Attaching to <name>…" then "Connected to <name>"; button becomes "Disconnect" with no reopen. | F5 AC1 | manual | N/A (accepted gap, owner 2026-12-12: needs a real Tomo container; connection layer unchanged by spec 007) |
| 6.4 | Press Disconnect. | Session disconnects; row returns to "Disconnected" and button to "Connect". | F5 AC2 | manual | N/A (accepted gap, owner 2026-12-12: needs a real Tomo container; connection layer unchanged by spec 007) |
| 6.5 | Stop the container while connected (tab open). | Row updates live to "Reconnecting to <name> (attempt N)…" or "Connection error" without reopening. | F5 AC1 | manual | N/A (accepted gap, owner 2026-12-12: needs a real Tomo container; connection layer unchanged by spec 007) |

## 7. Tomo context: IDE bridge (F5)

| # | Step | Expected | Ref | Automated by | Result |
|---|------|----------|-----|--------------|--------|
| 7.1 | Fresh install (see 4.2), open the tab. Turn Enable on. | Bridge starts; Status shows "Running on 127.0.0.1:23027 — 0 client(s)"; Auth token row shows the newly created token without reopening the tab. | F5 AC3 | `settings-fresh.test.ts` › `[007 7.1] turning Enable on starts the bridge on 127.0.0.1:23027 and shows the new auth token without reopening the tab` | PASS (live run 2026-12-12, port 23027 freed) |
| 7.2 | While running, look at Port. | Port is locked (read-only) and shows 23027. | F5 AC4 | `settings-fresh.test.ts` › `[007 7.2] while the bridge runs, Port is locked (read-only) and shows 23027` | PASS (live run 2026-12-12, port 23027 freed) |
| 7.3 | Turn Enable off. | Status shows "Stopped"; Port editable again. | F5 AC3 | `settings-bridge.test.ts` › `[007 7.3] turning Enable off shows Status "Stopped" and makes Port editable again` | PASS (live run 2026-12-12) |
| 7.4 | Turn Enable on again; connect a client (IDE/Tomo) to the bridge, keep the tab open. | Status updates live to "Running on 127.0.0.1:<port> — 1 client(s)"; after disconnecting the client it returns to 0, without reopening the tab. | PRD Could-have, ADR-3 | `settings-bridge.test.ts` › `[007 7.4] with the tab open, Status counts a connected client live and returns to 0 after it disconnects` | PASS (live run 2026-12-12) |
| 7.5 | Occupy the port (e.g. `nc -l 23027` in a terminal), stop the bridge if needed, then turn Enable on. | Toggle stays on; Status shows "Error: <reason>"; Port stays editable; the developer console shows the error exactly once. | SDD Error Handling | `settings-bridge.test.ts` › `[007 7.5] with the port taken, Enable stays on, Status shows "Error: <reason>", Port stays editable, the console shows the error once` | PASS (live run 2026-12-12) |
| 7.6 | Click Copy on the Auth token row. | Button reads "Copied!" for about 1.5 s, then "Copy"; clipboard holds the token. | F5 AC5 | `settings-bridge.test.ts` › `[007 7.6] Copy on the Auth token row reads "Copied!" for about 1.5 s, then "Copy"; the clipboard holds the token` | PASS (live run 2026-12-12) |
| 7.7 | Click Regenerate, then Cancel in the confirm dialog ("Regenerate token?"). | Token unchanged. | F5 AC6 | `settings-bridge.test.ts` › `[007 7.7] Regenerate, then Cancel in "Regenerate token?" leaves the token unchanged` | PASS (live run 2026-12-12) |
| 7.8 | Click Regenerate, then confirm. | Notice "IDE bridge token regenerated"; the new token is shown at once; connected clients are dropped. | F5 AC6 | `settings-bridge.test.ts` › `[007 7.8] Regenerate, then Confirm: notice "IDE bridge token regenerated", the new token shows at once, connected clients are dropped` | PASS (live run 2026-12-12) |
| 7.9 | Do the 10x open/switch/close cycle again with the bridge running and a connection attached; watch the console. | No errors; status rows still update (no leaked listeners or timers). | F5 AC7 | `settings-bridge.test.ts` › `[007 7.9] 10 open, switch tab, back, close cycles with the bridge running and a client attached: no console errors, Status still updates` | PASS (live run 2026-12-12) |

## 8. Settings search (F6)

| # | Step | Expected | Ref | Automated by | Result |
|---|------|----------|-----|--------------|--------|
| 8.1 | Search "Container component". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.1] searching "Container component" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.2 | Search "Connection". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.2] searching "Connection" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.3 | Search "Status". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.3] searching "Status" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.4 | Search "Enable". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.4] searching "Enable" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.5 | Search "Port". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.5] searching "Port" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.6 | Search "Auth token". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.6] searching "Auth token" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.7 | Search "Tomo inbox folder". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.7] searching "Tomo inbox folder" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.8 | Search "Execution mode". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.8] searching "Execution mode" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.9 | Search "Run log retention". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.9] searching "Run log retention" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.10 | Search "Clean up after full apply". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.10] searching "Clean up after full apply" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.11 | Search "Hooks directory". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.11] searching "Hooks directory" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.12 | Search "Hooks". | Listed (Hooks and Hooks directory). | F6 AC1 | `settings-search.test.ts` › `[007 8.12] searching "Hooks" lists Hooks and Hooks directory` | PASS (live run 2026-12-12) |
| 8.13 | Search "Debug logging". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.13] searching "Debug logging" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.14 | Search "Template folder". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.14] searching "Template folder" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.15 | Search "Location folders". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.15] searching "Location folders" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.16 | Search "Tag filters". | Listed as a Hashi result. | F6 AC1 | `settings-search.test.ts` › `[007 8.16] searching "Tag filters" lists it as a Hashi result` | PASS (live run 2026-12-12) |
| 8.17 | Search "docker". | Container component (and Connection) listed. | F6 AC2 | `settings-search.test.ts` › `[007 8.17] searching "docker" lists Container component and Connection` | PASS (live run 2026-12-12) |
| 8.18 | Search "label". | Container component listed. | F6 AC2 | `settings-search.test.ts` › `[007 8.18] searching "label" lists Container component` | PASS (live run 2026-12-12) |
| 8.19 | Search "IDE". | Status, Enable, Port, Auth token listed. | F6 AC2 | `settings-search.test.ts` › `[007 8.19] searching "IDE" lists Status, Enable, Port and Auth token` | PASS (live run 2026-12-12) |
| 8.20 | Search "websocket". | Status, Enable, Port, Auth token listed. | F6 AC2 | `settings-search.test.ts` › `[007 8.20] searching "websocket" lists Status, Enable, Port and Auth token` | PASS (live run 2026-12-12) |
| 8.21 | Search "scripts". | Hooks (and Hooks directory) listed. | F6 AC2 | `settings-search.test.ts` › `[007 8.21] searching "scripts" lists Hooks and Hooks directory` | PASS (live run 2026-12-12) |
| 8.22 | Search "verbose". | Debug logging listed. | F6 AC2 | `settings-search.test.ts` › `[007 8.22] searching "verbose" lists Debug logging` | PASS (live run 2026-12-12) |
| 8.23 | Search "trash". | Clean up after full apply listed. | F6 AC2 | `settings-search.test.ts` › `[007 8.23] searching "trash" lists Clean up after full apply` | PASS (live run 2026-12-12) |
| 8.24 | Search "delete". | Clean up after full apply listed. | F6 AC2 | `settings-search.test.ts` › `[007 8.24] searching "delete" lists Clean up after full apply` | PASS (live run 2026-12-12) |
| 8.25 | Add a location folder and a tag filter (see 9), then search for that folder name and tag text. | The entries themselves are not listed as separate results. | F6 AC3 | `settings-search.test.ts` › `[007 8.25] a location folder and a tag filter entry are not listed as search results of their own` | PASS (live run 2026-12-12) |
| 8.26 | Choose a search result (e.g. Port). | The Hashi tab opens at that setting. | Journey | `settings-search.test.ts` › `[007 8.26] choosing the Port search result opens the Hashi tab at the Port row` | PASS (live run 2026-12-12) |

## 9. Lists: Location folders and Tag filters (F7, F10)

| # | Step | Expected | Ref | Automated by | Result |
|---|------|----------|-----|--------------|--------|
| 9.1 | With empty lists, look at Location folders and Tag filters. | Empty states: "All folders are offered." and "All tags are offered." | F7 AC2 | `settings-lists.test.ts` › `[007 9.1] with empty lists both show their empty state` | PASS (live run 2026-12-12) |
| 9.2 | Desktop: look for the `+` add button on each list (the lists have no heading). | A `+` button is visible on both lists; its label/tooltip reads "Add folder" and "Add tag filter". | T4.2 | `settings-lists.test.ts` › `[007 9.2] each list has a + button labelled Add folder / Add tag filter` | PASS (live run 2026-12-12) |
| 9.3 | Location folders: press `+`. | A folder picker opens offering existing vault folders only. | F7 AC3 | `settings-lists.test.ts` › `[007 9.3] + on Location folders opens a picker offering the existing vault folders only` | PASS (live run 2026-12-12) |
| 9.4 | Pick a folder. | Entry appears in the open tab at once and is saved (check data.json or reload). | F7 AC3 | `settings-lists.test.ts` › `[007 9.4] a picked folder appears in the open tab at once and is saved` | PASS (live run 2026-12-12) |
| 9.5 | Add the same folder again. | Not added twice. | F7 Edge | `settings-lists.test.ts` › `[007 9.5] adding a listed folder again does not add it twice` | PASS (live run 2026-12-12) |
| 9.6 | Add a second and third folder. | Entries appear in saved order, each redrawn at once. | F7 AC1 | `settings-lists.test.ts` › `[007 9.6] a second and third folder appear in saved order, each at once` | PASS (live run 2026-12-12) |
| 9.7 | Drag the third entry to the top. | New order shows at once and after closing/reopening the tab. | F10 AC1 | `settings-lists.test.ts` › `[007 9.7] dragging the third entry to the top shows at once and after closing and reopening the tab` | PASS (live run 2026-12-12) |
| 9.8 | Delete the middle entry. | Exactly that entry is removed; remaining order kept; list redraws at once. | F7 AC5 | `settings-lists.test.ts` › `[007 9.8] deleting the middle entry removes exactly it and keeps the order, at once` | PASS (live run 2026-12-12) |
| 9.9 | Delete two entries quickly in a row. | Each removes the entry clicked, not a neighbour. | F7 Edge | `settings-lists.test.ts` › `[007 9.9] two quick deletes in a row each remove the entry clicked, not a neighbour` | PASS (live run 2026-12-12) |
| 9.10 | Delete the last entry. | Empty state "All folders are offered." shows again. | F7 AC2 | `settings-lists.test.ts` › `[007 9.10] deleting the last entry shows the empty state again` | PASS (live run 2026-12-12) |
| 9.11 | With exactly one entry, try to drag it. | No effect; the entry stays. | F10 AC2 | `settings-lists.test.ts` › `[007 9.11] dragging the only entry has no effect; the entry stays` | PASS (live run 2026-12-12) |
| 9.12 | Tag filters: press `+`. | Modal titled "Add tag filter" with input placeholder "topic/", buttons "Add" and "Cancel". | F7 AC4 | `settings-lists.test.ts` › `[007 9.12] + on Tag filters opens the Add tag filter prompt with placeholder topic/ and Add / Cancel` | PASS (live run 2026-12-12) |
| 9.13 | Press Add with an empty input. | Hint "Enter a value."; modal stays open; nothing added. | F7 AC4 | `settings-lists.test.ts` › `[007 9.13] Add with an empty input shows 'Enter a value.', keeps the prompt open and adds nothing` | PASS (live run 2026-12-12) |
| 9.14 | Type `topic/` and press Add. | Entry "topic/" appears in the open tab at once and is saved. | F7 AC4 | `settings-lists.test.ts` › `[007 9.14] Add with topic/ lists it in the open tab at once and saves it` | PASS (live run 2026-12-12) |
| 9.15 | Press `+`, type `topic/` again (also try `  topic/  ` with spaces), press Add. | Hint "Already in the list."; nothing added. | F7 AC4 | `settings-lists.test.ts` › `[007 9.15] a listed tag, also with spaces around it, shows 'Already in the list.' and adds nothing` | PASS (live run 2026-12-12) |
| 9.16 | Press `+`, type `  work/  `, press Add. | Entry saved trimmed as "work/". | F7 AC4 | `settings-lists.test.ts` › `[007 9.16] '  work/  ' is saved trimmed as work/` | PASS (live run 2026-12-12) |
| 9.17 | Press `+`, then Cancel. | Modal closes; list unchanged. | F7 AC4 | `settings-lists.test.ts` › `[007 9.17] Cancel closes the prompt and leaves the list unchanged` | PASS (live run 2026-12-12) |
| 9.18 | Tag filters: reorder and delete entries as in the location list. | Same redraw-at-once behaviour; empty state "All tags are offered." when empty. | F7 AC5, F10 | `settings-lists.test.ts` › `[007 9.18] tag filters reorder and delete with the same at-once redraw; empty state when empty` | PASS (live run 2026-12-12) |
| 9.19 | Old values: close Obsidian, write `"suggestionsTagFilters": ["a/","b/"]` and a location folder that does not exist into data.json, start Obsidian. | Each previous value is one list entry; the missing folder stays listed and deletable. | F7 AC6, Edge | `settings-carryover.test.ts` › `[007 9.19] old list values are one entry each; the missing folder stays listed and deletable` | PASS (live run 2026-12-12) |
| 9.20 | Use the lists in the Suggestions editor (open a suggestions doc, location/tag pickers). | Pickers are limited to the entries; with empty lists all folders and all tags are offered, parent tags included. | F7 Rule 3 | `settings-lists.test.ts` › `[007 9.20] the Suggestions editor's location and tag pickers are limited to the list entries`<br>`settings-lists.test.ts` › `[007 9.20] with empty lists the Suggestions editor's pickers offer all folders and tags` | PASS (live run 2026-12-12) |

## 10. Build and manifest (F8)

| # | Step | Expected | Ref | Automated by | Result |
|---|------|----------|-----|--------------|--------|
| 10.1 | Open `test/Hashi/.obsidian/plugins/miyo-tomo-hashi/manifest.json` after deploy. | `minAppVersion` is `1.14.4`. | F8 AC1 | `settings-layout.test.ts` › `[007 10.1] the deployed manifest.json has minAppVersion 1.14.4` | PASS (live run 2026-12-12) |
| 10.2 | Installer withholding on Obsidian older than 1.14.4. | Not tested: standard Obsidian behaviour, noted only. | F8 AC2 | manual | N/A (Obsidian behaviour, not tested) |
