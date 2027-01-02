# Hooks

Hooks let you extend each action with custom Node code — pre-flight checks, post-action notifications, side-effects that are vault-specific. Hashi loads hook files from a configured directory in your vault and runs them with full plugin privilege (same trust model as Templater).

> **Hooks run with full plugin privilege.** A hook has the same access as Hashi itself: vault read/write, Node filesystem and network, shell execution, environment variables. Only enable hooks from sources you trust.

## Policy

Settings → MiYo Tomo Hashi → Instruction executor → **Hooks** controls when hooks run:

| Policy | Behaviour |
|---|---|
| **Disabled** *(kill switch)* | Hooks never run, regardless of what's in the directory. |
| **Ask** *(default)* | Before a hook file runs for the first time, a disclosure modal appears. You choose Disable / Enable once / Always enable. **Always enable** is kept in the plugin's settings, also after a restart, until the hook file changes; **Disable** lasts until Obsidian restarts. |
| **Enabled** | Hooks run without per-invocation prompts. |

The default is `Ask`: no hook runs until you approve it in the disclosure modal. Choose `Disabled` to turn hooks off completely. A changed policy applies to the next run, without a restart.

> Screenshot — hook disclosure modal: hook filename, vault-relative path, file size, full-privilege warning, three buttons (Disable / Enable once / Always enable).
<p align="center">
  <img src="../assets/hook-disclosure.png" alt="Hook disclosure modal — filename, path, size, capability disclosure, three decision buttons (Disable focused as safe default)" width="560" />
</p>

The modal's **Disable** button is the auto-focused primary action so a reflexive Enter or Space cancels rather than enables an untrusted hook for good. Esc resolves to Disable.

## Naming convention

Place `.cjs` files in the configured **Hooks directory** (default: `.tomo-hashi/hooks/`). The filename selects when the hook fires:

- `before-<action>.cjs` — runs *before* the action's handler. A non-empty `errors` return short-circuits the handler and the action is recorded as `failed`.
- `after-<action>.cjs` — runs *after* the action's handler succeeds, and **only** then. Errors here do not retroactively fail the action; they are added to the action's row in the run log as `after-hook failed: …`.

Which outcomes count as "succeeds" for `after-`:

| Action outcome | `before-` runs | `after-` runs | Why |
|---|---|---|---|
| `applied` | yes | **yes** | the change was written |
| `skipped-already` | yes | **yes** | the desired end-state was already present |
| `failed` | yes | **no** | nothing was written — a hook named `after-move_note` must not fire when the move did not happen |
| `failed`, refused by a guard | yes | **no** | a refusal is a `failed` outcome: the note changed since Tomo read it, or a note to delete has text between its first two `---` lines, and nothing was written |
| `skipped-dependency` | no | no | withheld before the handler dispatched ([dependencies](instruction-executor.md#halt-on-dependency)) |
| `skipped-cancelled` | no | no | the run was cancelled before this action |

### Refused and dropped actions

From instructions `schema_version` 5 on, Hashi protects text you changed after Tomo read it: an action that would overwrite or delete it is **refused**, with the reason `<kind> refused: <field> in <note> changed since Tomo read it — decide in the Instruction Fixer`. A `delete_source` is also refused when the note holds text between its first two `---` lines, which the body check does not cover: `delete_source refused: text_at_top in <note> has text between its first two --- lines — decide in the Instruction Fixer` ([#257](https://github.com/MMoMM-org/miyo-tomo-hashi/issues/257)). What is protected and how you decide a refusal (**Apply anyway** or **Drop** in the Instruction Fixer) is described in [Stale-write guards](instruction-executor.md#stale-write-guards). For a hook this means:

- **A refused action** fires its `before-` hook and not its `after-` hook, like any other failed action. The `before-` hook cannot tell that a refusal is coming: the comparison happens after it, at the moment of writing.
- **Apply anyway** runs that one action through the same executor, so both hooks fire again — `before-` a second time, `after-` if the action is now applied.
- **A dropped action** is never run again, so neither hook fires for it. Actions that depend on it are `skipped-dependency`: no hooks either.
- **A `before-` hook that edits the note** the action is about to change counts as a change since Tomo read it. If it touches the guarded line, value, section, block or body, the action is refused. Do such edits in an `after-` hook.
- `ctx.action` carries the guard fields (`expected_line`, `expected_value`, the `expected_*_sha256` fingerprints) as the action holds them at that moment. Treat them as read-only context.

Your hook therefore does **not** need to guard on outcome — if it ran, the action's end-state is present. This is a deliberate contract: until 0.25.1 the executor invoked `after-` hooks on failed actions too, which let a hook write into a file the action had never touched (a failed `move_note` whose destination was occupied fired `after-move_note`, stamping an alias for the un-moved note onto the unrelated occupant).

`<action>` is one of the [action kinds](action-reference.md): `create_moc`, `move_note`, `move_asset`, `link_to_moc`, `edit_frontmatter`, `insert_under_marker`, `replace_section`, `replace_between_markers`, `add_relationship`, `edit_note_text`, `remove_up_link`, `resolve_dead_link`, `update_tracker`, `update_log_entry`, `update_log_link`, `delete_source`, `skip`.

Examples:

```
.tomo-hashi/hooks/
├── before-create_moc.cjs
├── after-move_note.cjs
└── after-delete_source.cjs
```

Multiple hooks for the same kind: only one file per `before-<kind>` / `after-<kind>` is loaded. If you need a chain, compose inside a single file.

## Hook function signature

Each hook file exports a single async function:

```js
// .tomo-hashi/hooks/before-create_moc.cjs
module.exports = async (ctx) => {
  // ctx.action  — the Action variant being executed (immutable);
  //               check ctx.action.action for the kind, then access
  //               kind-specific fields (ctx.action.destination, etc.)
  // ctx.app     — Obsidian's App instance. Read access is broad
  //               (vault, metadataCache, workspace, vault.adapter),
  //               so handle it with the same care as in-process plugin code.
  // ctx.logger  — { info, warn, error } — each takes a string and writes
  //               to the developer console, prefixed with [hashi/hook]
  //               (info only while Debug logging is on). Nothing written
  //               here reaches the run log: return the strings the user
  //               should see there (see "Return shape").

  if (ctx.action.action === "create_moc") {
    ctx.logger.info(`will create MOC at ${ctx.action.destination}`);
  }

  return { info: ["pre-flight ok"] };
};
```

### Return shape

```ts
{
  info?: string[];      // added to the action's row in the run log as a hook note
  warnings?: string[];  // added to the same hook note, do not fail the action
  errors?: string[];    // before-* hooks: short-circuit, action recorded as failed
                        // after-*  hooks: added to the action's row, outcome unchanged
}
```

`return undefined` (no return / `return;`) is equivalent to `return {}` — no log entries, no effect on the action.

### Stability of the `ctx` shape

The `ctx` shape is the **stable v0.1 hook API**. Future Hashi versions will only *add* fields (additive, non-breaking). Removing or renaming an existing `ctx` field would be a breaking change and ride a major version bump.

## Why CommonJS (`.cjs`)?

Hashi loads hooks via Node's `createRequire` against the bundled `main.js` file path. CommonJS is what `require()` consumes; ESM (`.mjs`) would need an async import path with different cache semantics. Sticking to `.cjs` keeps the loader synchronous and the cache eviction simple.

If you prefer ESM authoring style, use a CJS wrapper:

```js
// before-create_moc.cjs
module.exports = async (ctx) => {
  const { default: hook } = await import("./before-create_moc-impl.mjs");
  return hook(ctx);
};
```

## Caching and live reload

Hashi evicts the **entry-point file** (`before-<kind>.cjs` / `after-<kind>.cjs`) from `require.cache` on every run, so edits to the hook are picked up without a plugin reload.

> **Authoring caveat — module-level state in helpers.** Helpers transitively imported from your hook (e.g., `_helper.cjs`, `node:crypto`) stay cached for the session. Module-level mutable state in those helpers (counters, open file handles, accumulated buffers) survives between runs and is shared across hook invocations. Keep helpers pure or scope state inside the exported function.

If a helper *must* hold state (e.g., a DB connection), document it clearly and reset it in your hook's entry-point function.

## Disclosure modal lifecycle

When **Hooks = Ask** and a hook is encountered for the first time:

1. The modal opens with the hook's vault-relative path + file size in bytes.
2. The user sees a one-paragraph capability disclosure (vault, FS, network, shell, env).
3. The three buttons are ordered safe-first: **Disable** (focused), **Enable once**, **Always enable**.
4. The modal's title and the buttons are linked via `aria-labelledby` / `aria-describedby` so screen-reader users hear the warning before the action label.

| Button | Effect |
|---|---|
| **Disable** | This hook will not run until Obsidian restarts. If it was approved with Always enable before, that approval is removed. Other hooks are unaffected. |
| **Enable once** | This hook runs for *this* invocation only. The next time it's encountered, the modal opens again. |
| **Always enable** | This hook runs without prompting, also after a restart. The approval is kept in the plugin's settings (`hookApprovals` in `data.json`) with the file's size and modification time: when the file changes, the modal opens again. |

To withdraw an approval, set **Hooks** to **Disabled**, or change the hook file, or remove its entry from `hookApprovals` in `.obsidian/plugins/miyo-tomo-hashi/data.json`. An approval made on one device does not carry over to another through Obsidian Sync unless the file there has the same modification time.

Esc, click outside the modal, or click the X chrome → resolves to **Disable**. The modal cannot be dismissed without a decision.

## Run-log integration

A hook gets no row of its own in the [run log](run-log.md). What it **returns** is added to the `error` cell of the action's row; the full format is described in [Run log — Hook output](run-log.md#hook-output).

| What the hook does | What the action's row shows |
|---|---|
| returns `info` / `warnings` | `hook note: before-warn: …; before-info: …` (or `after-warn` / `after-info`); the outcome is the handler's |
| `before-` hook returns `errors` | outcome `failed`, reason `hook returned errors: …`; the handler does not run |
| `before-` hook throws | outcome `failed`, reason `before-hook threw: <message>` |
| `after-` hook returns `errors` or throws | `after-hook failed: hook returned errors: …` or `after-hook failed: after-hook threw: <message>`; the outcome stays the handler's (for example `applied`) |

When a hook returns `errors`, the `info` and `warnings` of the same return are not recorded.

A hook that runs longer than 30 seconds (fixed, no setting) is treated like one that throws, with the message `Hook exceeded 30000ms timeout`: a `before-` hook fails the action with `before-hook threw: Hook exceeded 30000ms timeout`, an `after-` hook adds `after-hook failed: after-hook threw: Hook exceeded 30000ms timeout` to the row. Hashi stops waiting; it cannot stop the hook's code, which may still finish in the background.

The run log does **not** record the hook's file path, your decision in the disclosure modal or how long the hook ran. A hook you disabled leaves no trace in the row: the action runs as if no hook existed.

`ctx.logger` writes to the developer console only (`Ctrl+Shift+I` / `Cmd+Option+I` → **Console**), prefixed with `[hashi/hook]`; `info` lines appear only while Settings → **Debug logging** is on. The strings a hook returns in `info` and `warnings` are echoed there the same way.

## Working examples

### Rewrite aliases after move

When Tomo renders a note, it sets the note name to an auto-generated value (e.g. `2026-05-26_1918_Asahikawa Hokkaido's second-largest city`). This hook replaces the alias with the note's title — not directly useful, but you can substitute it with a translation function for example :-) .

The same pattern works for both `after-move_note.cjs` and `after-create_moc.cjs` — both action types carry `ctx.action.destination` (the final vault path) and `ctx.action.title`.

```js
// .tomo-hashi/hooks/after-move_note.cjs
//
// Rewrites the aliases array in frontmatter after Hashi moves the note.
// ctx.action fields used:
//   - destination  (string) — vault-relative path of the moved note
//   - title        (string) — final note title
//
// Obsidian API used:
//   - app.vault.getAbstractFileByPath(path) — resolve TFile from path
//   - app.fileManager.processFrontMatter(file, fn) — atomic read-mutate-write
//     of YAML frontmatter. The callback receives a mutable object; changes
//     are serialised back to the file automatically.
//
// Return shape:
//   { info: string[] }   — added to the action's row in the Hashi run log
//   { errors: string[] } — recorded as hook failure (action still applied)
//
module.exports = async (ctx) => {
  const { action, app, logger } = ctx;

  // getAbstractFileByPath returns TFile | TFolder | null.
  // For a .md destination this will always be a TFile.
  const file = app.vault.getAbstractFileByPath(action.destination);
  if (!file) {
    return { warnings: [`File not found at ${action.destination}`] };
  }

  try {
    await app.fileManager.processFrontMatter(file, (fm) => {
      // fm is a mutable JS object representing the YAML frontmatter.
      // Assigning a property writes it back; deleting removes the key.
      fm.aliases = [`${action.title} (HASHI)`];
    });
  } catch (err) {
    return { errors: [`processFrontMatter failed: ${err}`] };
  }

  // logger writes to the developer console; the returned info is what
  // reaches the run log.
  logger.info(`alias set on ${action.destination}`);
  return { info: [`alias → "${action.title} (HASHI)"`] };
};
```

> **Tip — `create_moc` variant.** Copy the file as `after-create_moc.cjs`. The code is identical — both `move_note` and `create_moc` actions expose `destination` and `title`.

### Post-move backlink audit (read-only)

A minimal hook that logs information without modifying any files. Useful for debugging or vault analytics.

```js
// .tomo-hashi/hooks/after-move_note.cjs
//
// Read-only audit: count outgoing links in the moved note.
// Uses metadataCache — fast, no disk reads, no vault writes.
//
module.exports = async (ctx) => {
  const file = ctx.app.vault.getAbstractFileByPath(ctx.action.destination);
  if (!file) {
    return { warnings: [`moved file not found at ${ctx.action.destination}`] };
  }

  const cache = ctx.app.metadataCache.getFileCache(file);
  const linkCount = (cache?.links ?? []).length;
  return {
    info: [`moved → ${ctx.action.destination}; outgoing links: ${linkCount}`],
  };
};
```

### Pre-flight guard: block moves to protected folders

A `before-` hook that rejects actions matching a condition. The `errors` return short-circuits the handler — the action is recorded as `failed` and never executes.

```js
// .tomo-hashi/hooks/before-move_note.cjs
//
// Reject moves into folders the user wants to protect from automation.
//
const PROTECTED = ["Atlas/000 Archive", "Atlas/999 Restricted"];

module.exports = async (ctx) => {
  const dest = ctx.action.destination;
  for (const prefix of PROTECTED) {
    if (dest.startsWith(prefix)) {
      return { errors: [`Blocked: ${dest} is in a protected folder`] };
    }
  }
  // undefined return = no effect, handler proceeds normally
};
```

## See also

- [Action reference](action-reference.md) — what each `ctx.action.action` value carries
- [Run log](run-log.md) — where hook output ends up
- [Configuration / Instruction executor](configuration.md#instruction-executor) — settings reference
