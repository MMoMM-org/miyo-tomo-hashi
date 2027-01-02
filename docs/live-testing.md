# Live testing

Most of Hashi's tests run against a fake of Obsidian (`npm test`). The live suite checks the parts only real Obsidian can show: the declarative settings tab of spec 007, settings search, the IDE bridge rows, the docs screenshots, and the [stale-write guard walks](#stale-write-guard-walks-spec-009) of spec 009. It starts a throw-away Obsidian with a temporary profile and vault, loads the freshly built Hashi plugin into it and drives it over the Chrome DevTools Protocol (CDP).

The live suite runs on the maintainer's macOS host only. Everywhere else (the Docker dev container, CI) every live check skips with the reason and the run exits 0. It is never part of `npm test` and never a CI gate.

## Prerequisites

- **macOS** with Obsidian installed. The default binary is `/Applications/Obsidian.app/Contents/MacOS/Obsidian`; set `OBSIDIAN_BIN` for another location.
- **Obsidian at or above the plugin's `minAppVersion`** (`manifest.json`, currently `1.14.4`). The launch stops before any check runs when the running Obsidian is older, and the message names both versions. See [Choosing the Obsidian version](#choosing-the-obsidian-version).
- **Node with a built-in `WebSocket` (Node 22 or newer).** The CDP client uses it; no extra dependency.
- **A plain production build in `build/`.** Run `npm run build` before every live run. The live commands do not build; they copy `build/main.js`, `manifest.json` and `styles.css` into the temporary vault and fail with "run npm run build first" when the build is missing.

> **Warning:** use plain `npm run build` before a live run, never `HASHI_DEPLOY_VAULT=1 npm run build`. The deploy flag also copies the plugin into the local QA vault `test/Hashi/`; the live suite does not need it and must not change that vault.

## Commands

```bash
npm run build                                          # required first, every time
npm run test:obsidian                                  # run the live checks
npm run test:obsidian:guards                           # only the stale-write guard walks of spec 009
npm run docs:screenshots                               # regenerate the 12 docs images in assets/
npm run obsidian:open                                  # open a temporary instance for manual inspection
node scripts/fetch-obsidian-asar.mjs <x.y.z|latest>    # download an Obsidian app version (prints its path)
```

### Run the checks

```bash
npm run build && npm run test:obsidian
```

The check files run one after another in a single worker, one Obsidian at a time, in a fixed order and without retries. Each file launches its own seeded instance, so a file can also run on its own. Your own Obsidian can stay open: every launch uses its own temporary profile, and bridge checks use a free port (except rows 7.1 and 7.2, see below).

Select checks with the usual vitest arguments after `--`:

```bash
npm run test:obsidian -- test/obsidian-live/settings-bridge.test.ts   # one suite file
npm run test:obsidian -- -t "007 7.4"                                 # checks whose title contains "007 7.4"
```

`-t` matches a substring of the full title; a filter that matches nothing reports the checks as skipped, which looks like a pass at a glance.

The terminal shows a banner (Obsidian binary, plugin build, output folder, review shots on or off), progress and the isolation result. Everything else goes to the [output folder](#where-output-goes).

> The checks are moving to the shared live tests (`npm run live:test`, `test/obsidian/`), one file at a time ([#263](https://github.com/MMoMM-org/miyo-tomo-hashi/issues/263)). Moved so far: `settings-connection.test.ts` (rows 6.1, 6.2), `settings-carryover.test.ts` (4.1, 9.19), `settings-search.test.ts` (8.1–8.26), `settings-fresh.test.ts` (4.2, 4.3, 4.5, 7.1, 7.2). See [Development › Shared live tests](development.md#shared-live-tests-testobsidian).

The checks cover the 89 automatable rows of spec 007's [manual QA checklist](XDD/specs/007-declarative-settings/plan/manual-qa-checklist.md). Rows 6.3, 6.4, 6.5 (need a real Tomo container) and 10.2 (Obsidian's own installer) stay manual. The checklist's `Automated by` column names the check behind each row. Rows 7.1 and 7.2 check the default bridge port 23027 and skip with "port 23027 in use" when it is taken, for example by your own Hashi or by another local service configured on that port (e.g. a Kado instance); `lsof -nP -iTCP:23027 -sTCP:LISTEN` shows the holder.

### Regenerate the docs screenshots

> `npm run live:shots` makes these images now ([Development › Documentation images](development.md#documentation-images-liveshots)). `docs:screenshots` stays only for the three status-bar images, until the container session image has a CJK font.

```bash
npm run build && npm run docs:screenshots
npm run docs:screenshots -- --only status-bar-tomo,status-bar-bridge   # only these images
```

This launches Obsidian on an invented demo vault (no real notes) at a fixed 1200×800 window in the light theme, hides carets, tooltips and notices, and writes each image atomically to `assets/<name>.png`. The 12 names are `settings-tab-chat-context`, `settings-tab-instruction-executor`, `settings-suggestion-editor`, `settings-connection`, `status-bar-tomo`, `status-bar-tomo-popover`, `status-bar-bridge`, `file-menu-execute`, `executor-progress`, `executor-summary`, `run-log` and `hook-disclosure`. `--only` takes a comma-separated list (also `--only=a,b`, or repeated); an unknown name is an error that lists the valid ones.

A shot that fails keeps its previous image, is named with its reason in the terminal, and leaves its diagnosis in the output folder; the command then exits 1. Two runs without code changes produce the same images (the executor and run-log shots use a frozen page clock).

Two images are staged or composed:

- `status-bar-tomo.png` (友): the disconnected state is real; connected and reconnecting are staged with the status bar's CSS classes, because no Tomo container is attached.
- `status-bar-bridge.png` (橋): idle, running and error are real executor states, composed into one strip. The attention state (a run that ended with refusals only) is not captured yet.

Images that need a real Tomo container (a populated instance picker, the session view, the active file in Claude) and the other hand-made images in `assets/` are not generated.

### Open an instance for manual inspection

```bash
npm run build && npm run obsidian:open                # standard seeded vault
npm run obsidian:open -- --empty                      # a vault with Hashi and its settings only, no notes
npm run obsidian:open -- --docs                       # the docs demo vault that docs:screenshots uses
npm run obsidian:open -- --keep                       # keep the temp vault and profile afterwards
```

The instance stays open until you quit Obsidian (Cmd-Q) or press Ctrl-C; then the temporary vault and profile are removed unless `--keep` (or `HASHI_OBSIDIAN_KEEP=1`) is set. The terminal prints the vault, profile and Obsidian log paths. `--empty` and `--docs` exclude each other; `--help` prints the usage. Use it to inspect a failure or to walk the manual rows.

## Options

| Option | Default | Effect |
|---|---|---|
| `HASHI_OBSIDIAN_REVIEW_SHOTS=1` | off | Also save review screenshots of the visual rows (brand header, sidebar icon in light and dark, the four settings groups, the bridge Status and Auth token rows, the tag-filter prompt) to `review/`. Each themed shot is checked to really show its theme and retaken up to three times; a wrong capture is reported, not saved. |
| `HASHI_OBSIDIAN_KEEP=1` | off | Keep each launch's temporary vault and profile; their paths are printed. |
| `OBSIDIAN_BIN` | `/Applications/Obsidian.app/Contents/MacOS/Obsidian` | The Obsidian executable (inside the `.app` bundle, not the `.app` folder). |
| `OBSIDIAN_ASAR` | unset | Path to an `obsidian-<x.y.z>.asar` (from the fetch script). It is placed in the temporary profile so the installer runs that app version. |
| `OBSIDIAN_EXPECT_VERSION` | the version in the `OBSIDIAN_ASAR` file name, else unset | The launch fails unless Obsidian reports this version, for example `1.15.0`. |
| `HASHI_OBSIDIAN_LIVE=0` | unset | Skip all live checks even when Obsidian is installed (exit 0). |
| `HASHI_OBSIDIAN_PLUGIN_DIR` | `build` | The folder the plugin files are copied from. |
| `HASHI_OBSIDIAN_WINDOW` | `1280x900` | Window size in CSS px as `WIDTHxHEIGHT` (640x480 to 16000x16000). The docs screenshots always use 1200×800. |
| `HASHI_OBSIDIAN_ISOLATION_MTIME=0` | unset | Compare your real `obsidian.json` and Hashi `data.json` by content only, not content and modification time. Use it when your own running Obsidian rewrites `obsidian.json` during a run. |

Command flags: `--only <names>` for `docs:screenshots`; `--empty`, `--docs`, `--keep`, `--help` for `obsidian:open`. `OBSIDIAN_BIN`, `OBSIDIAN_ASAR`, `OBSIDIAN_EXPECT_VERSION`, `HASHI_OBSIDIAN_KEEP`, `HASHI_OBSIDIAN_PLUGIN_DIR` and `HASHI_OBSIDIAN_LIVE` apply to all three commands.

Combined example:

```bash
npm run build
HASHI_OBSIDIAN_REVIEW_SHOTS=1 HASHI_OBSIDIAN_KEEP=1 npm run test:obsidian
```

## Where output goes

Each run writes one folder, `test/obsidian-live/output/<YYYYMMDD-HHMMSS>/` (gitignored, never committed). Without Obsidian nothing ran and nothing is written.

```
test/obsidian-live/output/<stamp>/
├── run.log                         # every check with its result, error stacks, the checks' console output,
│                                   # the Obsidian version and the self-test's discovery block
├── summary.md                      # per spec 007 row: PASS / FAIL / SKIP (reason) / MISSING, links to
│                                   # failure folders, the Isolation line, and the manual rows (always)
├── guard-walks.md                  # one row per stale-write guard walk (only when that suite ran)
├── obsidian-<label>-<n>.log        # stdout/stderr of each Obsidian launch
├── failures/<row>-<slug>/          # one per failed check (first row id + a slug of the title): <window>.png (main + settings window),
│                                   # console.txt (console since the check started), state.json
├── review/<row>-<name>-<theme>.png # review screenshots (HASHI_OBSIDIAN_REVIEW_SHOTS=1 only)
└── docs-shots/                     # docs:screenshots only: report.json (written / failed / skipped),
    └── failed/                     # <name>-<window>.png and <name>.json for each failed shot
```

The images of `docs:screenshots` themselves go to `assets/`. A downloaded app asar goes to `.obsidian-cache/` (gitignored).

**After a run, read `summary.md` first, then `run.log`.** An example `summary.md` (shortened):

```
# Hashi live run summary

Obsidian 1.15.0 · 4 min 12 s · output: test/obsidian-live/output/20261210-091200/

Rows: 86 pass, 2 fail, 1 skip, 0 missing, 4 manual

Isolation: OK (3 files checked, mode content+mtime)

- FAIL 1.5, 7.9 → [failures/1.5-open-switch-close/](failures/1.5-open-switch-close/)
- SKIP 7.2 (port 23027 in use)
- PASS 1.1, 1.2, …

Manual: 6.3, 6.4, 6.5, 10.2
```

A row covered by several checks is FAIL if any of them fails and SKIP only if all skip. MISSING means no check with that row id ran. When the isolation check finds that one of your real files changed, it names the file and the run exits 1.

## Stale-write guard walks (spec 009)

The walks answer the two questions spec 009 is measured by, in a real Obsidian: does Hashi refuse nothing when no note changed (**0 needless refusals**), and does it leave a note alone that you edited after Tomo read it (**0 user edits overwritten**)?

```bash
npm run build && npm run test:obsidian -- test/obsidian-live/stale-write-guards.test.ts
npm run build && npm run test:obsidian:guards        # the same, shorter
```

The suite `stale-write-guards.test.ts` runs on an invented vault (`guardWalkSeed.ts`): a Tomo inbox, a few notes and one `schema_version` 5 instruction set with ten actions, one of each guarded kind among them. Deleted sources go to the temporary vault's own `.trash/`, never to your system trash. It starts Obsidian three times (four with walk E). A full `npm run test:obsidian` runs these walks too.

| Walk | What happens | What it proves |
|---|---|---|
| A | The set is applied; no note was touched. | All 10 actions apply; the run log says `refused: 0`; the summary shows no ⚠. |
| B | Seven notes are edited first (through Obsidian's vault, one per guarded kind), then the set is applied. | The 7 edited actions are refused; each edited note is byte for byte as the edit left it; the other actions apply. Summary (`⚠ 7`, "Open instruction fixer (7 refused)"), run-end notice, status bar 橋 (attention state) and run log (`refused: 7`) name note and kind and hold none of the note text or values. |
| D.1 to D.5 | In the same Obsidian as B, in the Instruction Fixer. | A refused card shows **Current in note** beside **Tomo proposes**; **Apply anyway** with its confirmation writes only that change; when the note changed again, nothing is written and the card says "The note changed again — review the new text."; **Drop** mutes the card; frontmatter and absent-marker refusals offer Drop only; applying the set again enters nothing twice, does not try the dropped change and skips its dependent. |
| C | The MOC one action targets is renamed, then the set is applied. | That action fails plainly (no ⚠, no refusal), its dependent waits, and no file appears at the old path. |
| E | Optional: walk A on a real Tomo-built set (see below). | No refusal on an unedited real set. |

Walk D continues from walk B on purpose; when walk B fails before its summary, the D checks fail and say so. The titles of these checks carry no `[007 …]` row id, because they prove no row of the spec 007 checklist.

### Walk E: a real Tomo-built set

Walk E is skipped unless `HASHI_LIVE_SET` names a folder:

```bash
npm run build && HASHI_LIVE_SET=/path/to/folder npm run test:obsidian:guards
```

The folder is a copy of the vault content the set needs, laid out as in the vault: the Tomo inbox with the `*_instructions.json`, its `.md` peer, the rendered notes and the inbox sources, and every folder the set's actions target. For the QA vault that is, for example, a copy of `test/Hashi/` after you put a fresh set into `100 Inbox/`. `.obsidian/`, `.trash/`, `*.zip` and `*.sh` are left out. The folder is only read; the walk runs on a temporary copy, with Hashi's Tomo inbox folder set to the folder that holds the set.

Every `schema_version` 5 set in the folder is applied without an edit. A refusal fails the walk as a "needless refusal" and is named by action id, kind and guard field. Sets of another schema version are not run and are counted in the result. The walk also fails when the sets have no open action left: use a set Hashi has not applied yet.

> **Warning:** the result file of walk E holds no note text, values, note paths or failure reasons. The other files of that run can: `run.log` and `failures/` may show note paths and a screenshot of the vault. They stay in the gitignored output folder; do not paste them anywhere.

### The result

Each walk appends one row to `test/obsidian-live/output/<stamp>/guard-walks.md`, and the terminal prints the row and the file's path:

```
| Walk | What | Result | Counts | Notes |
|---|---|---|---|---|
| A | no edits | PASS | 10 applied · 0 refused · 0 failed · 0 skipped | run log refused: 0 |
| B | one edit per guarded kind | PASS | 2 applied · 7 refused · 0 failed · 1 skipped | run log refused: 7 |
```

Paste the table into `docs/XDD/specs/009-v5-stale-write-guards/plan/phase-6.md` under T6.2. A row says PASS only when the walk's checks held and Obsidian logged no error meanwhile. For a FAIL, the row carries the first line of the failure; the rest is in `run.log` and `failures/` as for every live check.

## Choosing the Obsidian version

A fresh profile runs the app version bundled with the installer you launch, not the version your everyday Obsidian has updated itself to. The harness compares the running version with `minAppVersion` and, when set, with `OBSIDIAN_EXPECT_VERSION`, and stops before any check on a mismatch.

To run a newer app over an older installer, fetch its asar and pass the path:

```bash
npm run build
OBSIDIAN_ASAR=$(node scripts/fetch-obsidian-asar.mjs latest) npm run test:obsidian
OBSIDIAN_ASAR=$(node scripts/fetch-obsidian-asar.mjs 1.15.0) npm run test:obsidian
```

The script downloads `obsidian-<x.y.z>.asar.gz` from the obsidianmd/obsidian-releases GitHub releases once, unpacks it into `.obsidian-cache/` (gitignored, never committed), reuses it afterwards without a request, and prints only the path. It follows https redirects to the GitHub hosts only, with timeouts and size caps; Obsidian publishes no hash for older versions, so none is checked.

**An asar only upgrades.** Obsidian uses it only when it is newer than the installer's bundled app. An ignored asar is caught: the expected version comes from the asar's file name, so the launch fails naming both versions. To test exactly `minAppVersion` (1.14.4), install that version's installer under another name, for example `/Applications/Obsidian-1.14.4.app`, and point `OBSIDIAN_BIN` at `…/Contents/MacOS/Obsidian`.

## How a run stays isolated

- **Vault:** a new folder under the OS temp dir (`hashi-live-vault-*`) holding only the seeded files and the built plugin, enabled without the restricted-mode prompt.
- **Profile:** Obsidian starts with `--user-data-dir=<temp>/hashi-live-profile-*`, which lists only the temp vault and turns app updates off. Your real profile and vaults are never opened.
- **No Docker:** the seeds set no Tomo instance, so Hashi never dials Docker. The instance-picker check only opens the picker and closes it with Escape.
- **Bridge:** checks start the IDE bridge on a free port (except rows 7.1/7.2, see [Run the checks](#run-the-checks)) and provide local stand-ins (a client that answers PING, a port holder) themselves.
- **Cleanup:** after each file, and on a failure or Ctrl-C, the harness quits the Obsidian it started and deletes its temp vault and profile (unless kept).
- **Isolation gate:** your real `obsidian.json` and Hashi `data.json` are fingerprinted before the run and compared after it; the self-test also scans the repository for stray writes.

After a hard crash, quit any stray Obsidian started with `--user-data-dir=…hashi-live-profile-…` and delete `$TMPDIR/hashi-live-*`.

## How to add a check

1. **Pick the suite file** in `test/obsidian-live/` that owns the area (`settings-layout`, `settings-values`, `settings-bridge`, `settings-lists`, …; the files already moved to `test/obsidian/` are listed at the top of this section) or add a new `*.test.ts` file following the same shape: `describe.skipIf(!liveConfig.available)(…)`, `launch(…)` with a seed from `fixtures.ts` in `beforeAll`, `s.close()` in `afterAll`, and `installCheckHooks(() => s)`. Start the file with a comment saying why it exists.
2. **Name the check after its checklist rows.** The title must start with `[007 x.y]` or `[007 x.y, x.z]` and be a plain string literal, for example `it('[007 7.4] with the tab open, Status counts a connected client live …', …)`. The per-row summary is built from these ids.
3. **Update the checklist.** Put the check into the row's `Automated by` cell of `docs/XDD/specs/007-declarative-settings/plan/manual-qa-checklist.md` as `` `file.test.ts` › `check title` `` (several separated by `<br>`).
4. **Run `npm test`.** The row-coverage gate (`test/unit/obsidian-live/row-coverage.test.ts`, logic in `coverage.ts`) reads the titles from source, without Obsidian, and fails when:
   - an automatable row has no check, a title names an unknown row, or a check claims a manual row (6.3, 6.4, 6.5, 10.2);
   - the `Automated by` column does not match the titles;
   - a check or group uses `.skip`, `.todo` or `.only`, a check uses `.each`, or a title is not a plain string literal (an interpolated template, a concatenation or a variable; a template without `${}` is fine). Use `.skipIf(condition)` for a conditional skip.
5. **Run it on the host:** `npm run build && npm run test:obsidian -- test/obsidian-live/<file>.test.ts`.

Helpers to reuse instead of reinventing:

- `checkHooks.ts`: `undoAfter(s, what, undo)` (call before changing anything; the undo runs after the evidence is taken), `await useTheme(s, "light" | "dark")` (restores the theme afterwards), `hooks.expectConsole(match)` (declare a console error the check provokes on purpose and assert its count). Any other console error during a check fails it.
- `checks.ts`: pure helpers and the UI copy the checks compare against (unit-tested in `test/unit/obsidian-live/checks.test.ts`).
- `bridgeActions.ts`, `searchActions.ts`, `listActions.ts`, `cycles.ts`: suite-level actions on the driver (start the bridge, stand-ins, search with settling, drag, open-switch-close cycles).
- `driver.ts`: `s.driver` opens settings, reads rows and controls, types, clicks, and takes review shots with `d.reviewShot(row, name, { region })`.

Keep checks independent: each restores what it changed, or gets its own launch when it needs a different starting state. Pure logic belongs in a module with a unit test under `test/unit/obsidian-live/` (node environment); unit tests must not import `harness.ts`.

## Troubleshooting

- **"Obsidian not found at … (set OBSIDIAN_BIN)"** on the host: point `OBSIDIAN_BIN` at the executable inside the app bundle.
- **"Plugin build not found … run npm run build first":** `build/` is missing; run `npm run build`.
- **A version message naming two versions:** the installer's app is older than `minAppVersion` or differs from `OBSIDIAN_EXPECT_VERSION` / the `OBSIDIAN_ASAR` name. See [Choosing the Obsidian version](#choosing-the-obsidian-version).
- **"Obsidian exited during start":** start the app once by hand to clear the macOS first-open prompt; the launch's `obsidian-<label>-<n>.log` holds its output.
- **Isolation failed on `obsidian.json` with an mtime-only change:** your own running Obsidian rewrote it; rerun with `HASHI_OBSIDIAN_ISOLATION_MTIME=0`.

## Related

- [Development guide](development.md) — build, unit tests, lint
- Spec 008 (the harness design): `docs/XDD/specs/008-obsidian-live-harness/`
- The harness is ported from the MIT-licensed live harness of the sibling plugin obsidian-manabi (see `THIRD_PARTY_NOTICES.md`).
