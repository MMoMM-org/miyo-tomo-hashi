# Tools Memory

<!-- 2026-04-28 -->
- **Obsidian's `Plugin` class is `abstract` — code that needs to be testable against the obsidian mock should depend on a structural slice of `Plugin`, not the class itself.**
  `import { Plugin } from "obsidian"; new Plugin()` does not type-check (abstract). Vitest's mock can construct it at runtime via `test/__mocks__/obsidian.ts` (where `Plugin` is a concrete `vi.fn`-equipped class), but `tsc -noEmit` resolves the real `node_modules/obsidian` types and rejects the call. The same trap exists for any helper that types its argument as `Plugin` and is consumed in tests.
  - **Why:** the dual resolution (vitest aliases `obsidian` → mock, tsc resolves to real types) means the mock-compatible production type must be a structural subset of `Plugin`, not the abstract class itself. A `Pick<Plugin, "loadData" | "saveData">` alias works because both real `Plugin` and the mock satisfy it structurally.
  - **How to apply:** when writing a helper that needs `loadData` / `saveData` / a small slice of the Plugin surface, declare a local type alias `type PluginDataHost = Pick<Plugin, "loadData" | "saveData">` and use that as the parameter type. The actual `main.ts` wire-up passes `this` and satisfies the alias structurally; tests construct the mock `Plugin` and pass it in. Real example: `src/connection/settingsPersistence.ts` (commit `4072675`).

<!-- 2026-06-09 -->
- **`HASHI_DEPLOY_PRIVAT=1 npm run build` deploys the built plugin into the Privat-Test QA vault** (`../temp/Privat-Test/.obsidian/plugins/miyo-tomo-hashi`) — parallel to the documented `HASHI_DEPLOY_VAULT=1`, which targets `test/Hashi`. Both flags are independent and can be set together (handled by the `copy-assets` plugin in `esbuild.config.mjs`). CLAUDE.md only documents `HASHI_DEPLOY_VAULT`; the Privat-Test flag is undocumented there. The deploy copies outside the repo, so under the command sandbox it needs sandbox disabled — the in-repo `tsc`/`esbuild` part runs fine; only the final `copyFileSync` to `../temp/...` hits `EPERM`.

<!-- 2026-07-26 -->
- **Post-hoc RED check when a test is added after its production fix already landed:** `git stash push -- <prod-file>` (leaves the new test in place, reverts only the production file to HEAD), then `npx vitest run <test-file> -t "<substring-of-the-new-test's-name>"` to confirm it fails against the old behavior, then `git stash pop` to restore. Cheap way to prove RED-then-GREEN ordering without a throwaway branch or a manual revert/reapply. The `-t` filter matches a substring of the full `describe > it` name, not any arbitrary phrase — a filter string that isn't a literal substring silently matches zero tests and reports "skipped", which looks like a pass at a glance.

<!-- 2026-12-10 -->
- **Live Obsidian harness (spec 008) — commands, options and output layout: see `docs/live-testing.md`.**
  - **Container/CI:** no Obsidian → every live check skips with the reason, exit 0; never part of `npm test`, never a CI gate. In this container only the harness unit tests (`test/unit/obsidian-live/`, incl. the row-coverage gate) and `tsc` (`npm run build`, the static gate — lint covers `src/` only) can run.
  - **Discovery results (ADR-11, first host run, T5.2):** _pending — record settings window separate or not, settings-search classes, control commit event, list drag mechanism, inline-error element, executor time source, notice/suggest/list-entry/clipboard paths from the `run.log` discovery block._
  - **Console allowlist (`OBSIDIAN_CORE_NOISE` in `consoleTap.ts`):** _pending — empty until the first host run records Obsidian-core noise._
