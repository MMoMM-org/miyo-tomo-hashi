# test/ — Test Area Rules

Vitest unit tests. Tests import explicitly from `vitest` (no globals) and run against the obsidian mock in `test/__mocks__/obsidian.ts` — which needs a side-effect `import "obsidian"` so its `HTMLElement.prototype` shim installs.

## Naming
- File: `<module>.test.ts`, mirroring `src/` structure
- `describe('<unit>')` / `it('<behavior>')`

## Coverage (per MiYo Constitution L1 — Testing)
- Every public interface tested; happy path + at least one failure/denial path
- Permission, validation, and instruction-set logic must prove BOTH authorization AND rejection

## Test data
- Fakes/factories over a live Obsidian UI; each test builds its own state — no shared mutable fixtures
- `tsconfig.json` `include` must cover `test/**/*.ts` so `tsc -noEmit` type-checks the test surface (vitest's own resolver won't; see `docs/ai/memory/general.md`)

## Shared live tests (`test/obsidian/`, `npm run live:test`)
Real Obsidian, built plugin, empty throw-away vault (#263). Commands and exit codes: docs/development.md › Shared live tests. Not `test/obsidian-live/` (spec-008 harness, `npm run test:obsidian`) and not `test/live/` (Docker, `npm run test:live`).

- **Run them yourself** in a container session with the image variant `obsidian`. A session without Obsidian ends with exit 3: nothing was tested.
- **On the Mac, ask first.** A window opens and takes the focus. Obsidian starts from an agent's session only with `OBSIDIAN_E2E_ALLOW_GUI=1`.
- After a failure, read the error and look at `.obsidian-live/failed-tests/<test>/screenshot.png` before you change code.
- Import `test` from `./setup`, not from `vitest`: it starts each test without open settings and collects the evidence of a failure.
- `inObsidian()` runs code in Obsidian's page, `openSettings()` opens a settings page. Look for what a user sees: Obsidian is in English here.
- All tests of a run share one Obsidian and one vault, in file order. Set up what a test needs in the test itself, and wait for a condition, never for a time.
- What a mock can show belongs in a unit test.

## Documentation images (`test/obsidian/shots.mjs`, `npm run live:shots`)
Rules and gaps: docs/development.md › Documentation images. The two rules above on where to run hold here too.

- Make images to commit in a container session; those from a Mac are only for a first look. While working on one shot: `npm run live:shots -- --only <name>`.
- Each shot starts on a fresh copy of `test/obsidian/docs-vault/` (invented content only, never notes from `test/Hashi/`). A scene may change it.
- Write `await` before every `settings()`, `run()` and `waitFor()`. Wait for a condition, never for a time.
- **Look at every new image** before you commit it, and compare it with the old one. The status-bar shots fail without a CJK font: do not commit images with boxes instead of 橋/友.
