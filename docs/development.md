# Development Guide

## Setup

```bash
git clone https://github.com/MMoMM-org/miyo-tomo-hashi.git
cd miyo-tomo-hashi
git config core.hooksPath .githooks   # commit hooks (block-main, conventional commits)
npm install
```

`npm install` (or `npm ci` for lockfile-pinned installs) gets you a working dev environment.

**Node:** 22 or newer for build, test and lint (CI runs 24, the live tests 22.x).
The release tooling (semantic-release 26 and its plugins) needs Node >= 26.13, but
only the release workflow runs it. On an older Node, `npm install`/`npm ci` print
`EBADENGINE` warnings for those packages; they are harmless for development.

## Build

```bash
npm run build        # tsc check + esbuild production bundle (main.js + styles.css + manifest.json in build/)
npm run dev          # esbuild watch mode for development
```

`npm run build` writes the plugin files to `build/` (the folder the live harness copies from); `npm run dev` emits `main.js` at the repo root. Obsidian needs `main.js` at the plugin folder's root — not in `dist/`.

## Test

```bash
npm test             # vitest unit tests
npm run test:watch   # vitest watch mode
npm run test:coverage # vitest with v8 coverage
npm run test:live    # live integration tests (requires Docker + a Tomo container running)
```

The default `vitest run` covers ~3,800 unit tests across ~210 files. Live tests are excluded from the default config and run only via `test:live`.

### Live Obsidian checks

```bash
npm run build && npm run test:obsidian   # spec 007 settings checks in a temporary, real Obsidian (macOS host only)
npm run docs:screenshots                 # regenerate the generated docs images in assets/
npm run obsidian:open                    # open a temporary seeded Obsidian for manual inspection
```

These run on a macOS host with Obsidian installed; in the container and CI they skip and exit 0, and they are never part of `npm test`. Use plain `npm run build` before them, not `HASHI_DEPLOY_VAULT=1`. See [Live testing](live-testing.md) for prerequisites, options, the output folder and how to add a check.

### Shared live tests (`test/obsidian/`)

Hashi is moving to the live tests shared by the MMoMM Obsidian plugins ([#263](https://github.com/MMoMM-org/miyo-tomo-hashi/issues/263)). They replace the harness above one part at a time; until then both exist.

```bash
npm run live:test                        # the live tests in test/obsidian/, in a real Obsidian
npm run live:test -- -t "brand header"   # arguments go to vitest
npm run live:open                        # try the plugin in a copy of the test vault (--empty: an empty vault)
npm run live:shots                       # the documentation images in assets/, from test/obsidian/shots.mjs
npm run live:shots -- --only run-log     # … or only some: names with commas between
```

- They run in a container session with the image variant `obsidian`, and on macOS (a window opens there and takes the focus).
- Each command builds the plugin first, with `OBSIDIAN_LIVE_BUILD=1`: `esbuild.config.mjs` then deploys into no vault, even with `HASHI_DEPLOY_VAULT` set.
- Obsidian gets its own profile and a vault that is deleted at the end. Your vaults and your running Obsidian are not touched.
- A test that changes Hashi's settings runs inside `plugin.withPatchedData()` (or `withSeed()` in `test/obsidian/settings.ts`): the harness puts `data.json` back after each test but does not load the plugin again, so without it the plugin keeps the changed settings for the tests after it.
- The readers of rows, lists and dialogs are the page code of `test/obsidian-live/page.ts` and `pageActions.ts`, shared by both suites until the old harness goes. `test/obsidian/driver.ts` gives the old harness's helpers the part of its driver they use, on the shared test's Obsidian; a click lands on the element at the point the old harness sent its mouse to. Obsidian 1.16 shows folder fields as a combobox; `page.ts` reads its whole path.
- A test fails when Obsidian's console shows an error while it runs, also if the test itself passed, as the checks of `test/obsidian-live/` do. Warnings do not fail it.
- A failed test leaves a folder in `.obsidian-live/failed-tests/` with a picture (`screenshot.png`), the console (`console-messages.json`) and the errors (`runtime-errors.json`). Git ignores it.
- Exit codes: 0 passed, 1 failed (a test, the build, the start of Obsidian), 2 wrong call, 3 no Obsidian found (nothing was run).
- The spec 007 checks move from `test/obsidian-live/` to `test/obsidian/` one file at a time, with their titles unchanged: the row-coverage gate in `npm test` reads both folders. Moved so far: `settings-connection.test.ts` (rows 6.1, 6.2), `settings-carryover.test.ts` (4.1, 9.19), `settings-search.test.ts` (8.1–8.26), `settings-fresh.test.ts` (4.2, 4.3, 4.5, 7.1, 7.2).
- A failed shot keeps its old image; the reason is in `.obsidian-live/failed/<name>.json`, with a picture beside it.
- `scripts/obsidian-live.mjs` and `scripts/obsidian-live/` are delivered by the MMoMM baseline: never edit them here. The test configuration is `vitest.obsidian.config.ts`, the name the script runs; the spec-008 harness therefore uses `vitest.obsidian-live.config.ts`.

#### Documentation images (`live:shots`)

`test/obsidian/shots.mjs` lists the 12 generated images, the same ones `docs:screenshots` makes. Each shot gets its own Obsidian with a copy of the docs demo vault `test/obsidian/docs-vault/` (invented content only) and the settings in the list's `data`. Make the images to commit in a container session with the image variant `obsidian`: on macOS they go to `.obsidian-live/` and are only for a first look. Two runs give the same bytes.

- **The three status-bar images need a CJK font** for 橋 and 友, which the session image does not have yet. Their shots fail there on purpose and keep the committed images. Until the image has one, make `status-bar-tomo`, `status-bar-tomo-popover` and `status-bar-bridge` with `npm run docs:screenshots -- --only …` on the Mac. That is why `docs:screenshots` still exists.
- Composed images: the strips of status-bar states and the images of more than one settings group put copies or the groups into an element of their own (`#hashi-shot`), which is the region. A menu with what it belongs to is the box around both.
- The executor images run the real executor on the vault's copy, with the page clock frozen at 2026-03-14 09:30 UTC. The progress image holds the run at the gate hook `.tomo-hashi/hooks/before-link_to_moc.cjs`.
- In the container the pending marks of the progress image are drawn by the emoji font, and dialogs show the focus ring of their first button.

## Lint

```bash
npm run lint         # eslint (src/ + manifest.json) AND stylelint (styles.css)
npm run lint:css     # stylelint styles.css only
```

ESLint's Obsidian-specific rules check for forbidden DOM patterns, raw `fs` writes to vault paths, and the patterns enumerated in our internal audit (see [the registerDomEvent hardening PR](https://github.com/MMoMM-org/miyo-tomo-hashi/pull/1) for an example).

`npm run lint` also runs **stylelint** with `stylelint-no-unsupported-browser-features`, which mirrors the Obsidian community-plugin bot's CSS check: it reports any CSS feature only *partially* supported by Obsidian's Chromium (pinned via the `browserslist` floor `chrome 124`, the engine in Obsidian 1.6.5 / Electron 30). This is what catches `text-decoration` with a style value (`solid`/`wavy`) — the bot flags it even though ESLint never lints CSS. Prefer `border-bottom` for underline-style state cues (see `styles.css`).

## Test vault

The `test/Hashi/` directory is a local manual-QA Obsidian vault (gitignored). See [`test/Hashi/SETUP.md`](../test/Hashi/SETUP.md) for the full guide.

```bash
HASHI_DEPLOY_VAULT=1 npm run build   # build + deploy plugin into test/Hashi/.obsidian/plugins/miyo-tomo-hashi
bash test/Hashi/reset-vault.sh       # restore vault content from Archive.zip (preserves .obsidian/)
```

The deploy build copies `main.js`, `manifest.json`, and `styles.css` into the test vault's plugin folder, with the manifest version stamped to `0.1.0-dev.YYYYMMDD-HHMM` so you can tell which build is loaded.

After the manual-QA pass, walk the checklist at `docs/XDD/specs/002-instruction-executor/plan/manual-qa-checklist.md`.

## Architecture

See [How It Works](how-it-works.md) for the runtime architecture — the three-component split, the layer boundaries, and what each module owns.

| Layer | Module | Notes |
|---|---|---|
| Plugin entry | `src/main.ts` | Registers everything; double-onload-guarded |
| Connection | `src/connection/` | Docker dial, attach stream, reconnect loop |
| Chat UI | `src/ui/chat-view/`, `src/ui/status-bar/` | xterm host, status-bar 友 |
| Schema | `src/schema/` | Vendored Tomo schema + ajv validator |
| Executor | `src/executor/` | RunState store, planner, per-action handler |
| Actions | `src/actions/` | One handler per action kind |
| Hooks | `src/hooks/` | Loader, runner, disclosure modal |
| Vault adapter | `src/vault/` | `ObsidianVaultFS` (production), `FakeVaultFS` (tests) |
| Executor UI | `src/ui/ExecutionModal.ts`, `src/ui/modalContent/`, `src/ui/statusBar.ts` | Preview / progress / summary; status-bar 橋 |

## Spec-driven development

Hashi follows the XDD pattern: **PRD → SDD → Plan → Implement → Validate**. Each spec lives under `docs/XDD/specs/NNN-<slug>/`:

- `requirements.md` (PRD) — product requirements + acceptance criteria
- `solution.md` (SDD) — solution-level design + ADRs
- `plan/README.md` — phase index
- `plan/phase-N.md` — per-phase tasks + status

Active specs at the time of writing:

- **001-session-view** — Tomo Docker session GUI (closed)
- **002-instruction-executor** — `_instructions.json` runner + hooks (closed)

Future work either extends an existing spec (decision logged in its README) or scaffolds a new spec via `/xdd`.

## Committing

- Conventional commits — `feat:`, `fix:`, `docs:`, `refactor:`, `chore:`. Release notes are generated from commit history.
- `main` is protected at the git-hook level (`block-main-edits.sh` PreToolUse hook + `.githooks/pre-commit`). Any non-trivial change uses a feature branch.
- Single-session escape if you genuinely need to edit `main`: relaunch Claude with `CLAUDE_ALLOW_MAIN_EDITS=1`.

## Pull requests

1. Open an issue first for anything non-trivial so we can align on scope.
2. Branch from `main` with a descriptive name (e.g., `fix/path-traversal`, `feat/granular-hook-policy`).
3. Keep changes focused — one feature or one fix per PR.
4. `npm run build`, `npm test`, and `npm run lint` must pass before pushing.
5. PR description should reference the spec ID and any acceptance criteria touched.

For security issues, do **not** open a public issue — email marcus@mmomm.org instead.

## Contributing patterns

- Avoid raw `fs` writes that target vault paths — go through `ObsidianVaultFS` (`src/vault/ObsidianVaultFS.ts`). Raw `fs` is allowed *only* in `src/hooks/FsHookLoader.ts` (read-only hook discovery) and `src/util/paths.ts` (realpath containment check). Both are documented and tested.
- DOM event listeners on long-lived elements (`document`, `window`, status-bar items) → use `plugin.registerDomEvent`. See the [registerDomEvent hardening PR](https://github.com/MMoMM-org/miyo-tomo-hashi/pull/1) for the rationale and exceptions (Modal subclasses, repeated-onOpen views).
- New actions → add a handler in `src/actions/<name>.ts`, register in `src/actions/index.ts` HANDLERS map, add the discriminant to the schema (`src/schema/instructions.schema.json`), write tests in `test/unit/actions/<name>.test.ts` covering happy + denial path.
- New settings → extend `PluginSettings` (`src/types/index.ts`), add to `DEFAULT_SETTINGS`, surface in `SettingsTab.ts`, write a path-safety unit test if it's a path field.

## License

[MIT](../LICENSE)
