# Run Log

Every executor run produces a markdown file in your configured **Tomo inbox folder**, alongside the `_instructions.json` it ran. The log captures every action's outcome, every error, and the notes and failures of your hooks — it's the audit trail you can read in Obsidian without leaving your vault.

> Screenshot — generated run log rendered in Obsidian: the frontmatter as Properties (format version, Tomo skip flag, start/end, mode, sources, totals), the `# Hashi run log` heading with the Instruction Fixer pointer, and one section for the source file with its `I##` / kind / summary / outcome / error table.
<p align="center">
  <img src="../assets/run-log.png" alt="Run log markdown rendered in Obsidian — frontmatter properties, the Instruction Fixer pointer line, and one table of actions with their outcomes for the source file" width="800" />
</p>

## Filename

`tomo-hashi-run-log_YYYY-MM-DDTHHMM.md`

- ISO-style timestamp at the run's start moment
- Always lands in the **Tomo inbox folder** — the same folder the executor reads `_instructions.json` from. Easy to keep input + output paired.
- Multi-file batch runs produce one log covering the whole batch, not one per source file.

## Tomo skips the run log

Because the log lands in the same inbox folder Tomo's `/inbox` scans, its frontmatter carries `tomo_skip_inbox_analysis: true`. Tomo's skip-flag pre-filter recognizes the key, marks the item done, and returns without classifying it — so a machine-generated audit artifact is never turned into a note proposal or daily link. The flag is a producer-declared contract: Hashi states intent, Tomo honours it.

## Structure

A log has three parts, in this order: the YAML [frontmatter](#frontmatter) with the run's times, mode, sources and totals; the `# Hashi run log` heading with the [Instruction Fixer pointer](#instruction-fixer-pointer); then **one section per source file**, headed by the file's vault path, with one table row per action. The body below belongs to the frontmatter example in the next section (rows I10–I25 left out):

```markdown
# Hashi run log

Errors can be viewed and repaired in the Instruction Fixer (command: 'Open instruction fixer').

## 100 Inbox/2026-12-28_1405_instructions.json

| I##  | kind | summary | outcome | error |
|------|------|---------|---------|-------|
| I01 | create_moc | 100 Inbox/2026-12-28_1402_moc-proposal.md → Atlas/200 Maps/Sourdough.md | applied |  |
| I02 | move_note | 100 Inbox/Starter feeding.md → Atlas/100 Notes/Starter feeding.md | applied |  |
| I03 | link_to_moc | Sourdough (MOC) | applied |  |
| I04 | link_to_moc | Baking (MOC) | skipped-already |  |
| I05 | create_moc | 100 Inbox/2026-12-28_1403_moc-proposal.md → Atlas/200 Maps/Rye.md | failed | destination already exists: Atlas/200 Maps/Rye.md |
| I06 | link_to_moc | Rye (MOC) | skipped-dependency (dependsOn: I05) |  |
| I07 | update_tracker | Calendar/2026-12-28.md :: mood | failed | update_tracker refused: expected_value in Calendar/2026-12-28.md changed since Tomo read it — decide in the Instruction Fixer |
| I08 | edit_frontmatter | Atlas/100 Notes/Starter feeding.md :: up (set) | applied |  |
| I09 | delete_source | 100 Inbox/Starter feeding.md | applied |  |
```

- **`I##`** — the action's id from the instruction set, as plain text.
- **`kind`** — the action kind (see the [Action reference](action-reference.md)).
- **`summary`** — paths, keys and markers that say what the action targets. Never a value or note text.
- **`outcome`** — the outcome as a word: `applied`, `skipped-already`, `skipped-dependency`, `skipped-cancelled` or `failed`. A `skipped-dependency` row adds the id of the action it waited for: `skipped-dependency (dependsOn: I05)`. The writer would put `pending` for a row that has no outcome; a finished run has none.
- **`error`** — empty unless the action failed (then it holds the reason) or a hook added something (see [Hook output](#hook-output)).

A batch run over several files has one such section per file, in the order of `sources`. There are no count tables in the body: the per-outcome counts are the `totals` of the frontmatter.

The five columns are stable across versions — additions go to the right, no rename or removal. Extra context goes into the `error` cell (the failure or refusal reason, hook notes) and into the `outcome` cell (the dependency reference).

## Frontmatter

Every log starts with a YAML block. The counts in it are the same ones the summary shows:

```yaml
---
log_format_version: 1
refused: 1
tomo_skip_inbox_analysis: true
started: 2026-12-28T14:07:12
ended:   2026-12-28T14:07:16
mode: confirm
sources:
  - 100 Inbox/2026-12-28_1405_instructions.json
totals:
  applied: 18
  skipped-already: 4
  skipped-dependency: 1
  skipped-cancelled: 0
  failed: 2
---
```

- **`refused`** — how many actions a [stale-write guard](instruction-executor.md#stale-write-guards) refused. Always written, also as `0`. It is a **subset of `totals.failed`**, never added on top: the example has two failures, one of which is a refusal.
- **`single_action: <id>`** — present only in the log of an **Apply anyway** from the Instruction Fixer, which runs one action of a set. Such a log has one row and says nothing about the set's other actions. The Fixer lays it over the newest log of a whole run, so the other cards keep their outcomes.

Both are optional top-level fields; `log_format_version` stays `1`.

## Refused changes

A refused action is a `failed` row. Its error cell holds the fixed refusal reason, which names the kind, the guard field and the note — never a value or note text:

```markdown
| I07 | update_tracker | Calendar/2026-12-28.md :: mood | failed | update_tracker refused: expected_value in Calendar/2026-12-28.md changed since Tomo read it — decide in the Instruction Fixer |
```

The note was protected because it changed after Tomo read it; nothing was written. The log is where you read *that* it happened. You decide it in the [Instruction Fixer](instruction-fixer.md#refused-changes-apply-anyway-or-drop), with **Apply anyway** (Tomo's proposal replaces the current text) or **Drop** (your text stays, the action is never attempted again). A dropped action is not run any more, so later logs have no row for it; actions that depend on it appear as `skipped-dependency`.

## Instruction Fixer pointer

Every log carries one informational line right below the `# Hashi run log` heading:
*"Errors can be viewed and repaired in the Instruction Fixer (command: 'Open instruction
fixer')."* It's a pointer, not a link — the log stays a plain-text artifact, and there's no
click-to-open into the [Instruction Fixer](instruction-fixer.md) from here or from any `I##`
cell in the per-source tables. Open the Fixer from the command palette, or from the execute
modal's **Open instruction fixer** button while the run summary is still on screen.

## Retention

Settings → **Run log retention** controls when log files are kept:

| Mode | Behaviour |
|---|---|
| **Always keep** *(default)* | Every run leaves a log file in the inbox folder. |
| **Only after failed runs** | A run without a failure writes no log file. Inbox folder stays clean for routine sweeps; you only get a log file when something needs attention. |

The log is written once, at the very end of a run, and the retention check decides whether it is written at all: with **Only after failed runs** it is kept when `totals.failed` is above zero. A refusal is a failure here: a run whose only failures are refused changes keeps its log. A file that failed validation counts as one failure too. Skipped and cancelled actions are not failures: a run you cancelled, in which nothing failed, leaves no log in this mode.

## Hook output

Hooks get no rows of their own. What a hook reports goes into the `error` cell of the action's row, and the `outcome` stays the handler's:

```markdown
| I02 | move_note | 100 Inbox/Starter feeding.md → Atlas/100 Notes/Starter feeding.md | applied | hook note: after-info: alias added |
| I03 | link_to_moc | Sourdough (MOC) | applied | after-hook failed: hook returned errors: index note is missing |
| I04 | move_note | 100 Inbox/Oven log.md → Atlas/100 Notes/Oven log.md | failed | hook returned errors: destination folder is archived |
```

- **Notes** — the `info` and `warnings` strings a hook returns appear as `hook note: `, followed by `before-warn: …`, `before-info: …`, `after-warn: …` or `after-info: …`. Several strings of one group are joined with ` | ` (written `\|` in the raw file, because it is inside a table cell), the groups with `; `.
- **After-hook failure** — `after-hook failed: <reason>`. The row keeps its outcome (`applied` above): the change was already written when the hook ran.
- **Before-hook failure** — a `before-` hook that returns `errors`, throws or runs into the timeout stops the action. The row is an ordinary `failed` row with the hook's reason: `hook returned errors: …`, `before-hook threw: …`.
- If one cell holds several of these, they are joined with `; `. Line breaks in a hook's text become spaces. The text is not shortened.

Only the strings a hook **returns** reach the log. Lines written with `ctx.logger` go to the developer console.

## Validation failures

If a file fails schema validation, none of its actions run. In a batch, the other files run normally, and the log gets a section for the failed file, marked in its heading, with one row in the usual five columns:

```markdown
## 100 Inbox/2026-12-28_1109_instructions.json (validation failed)

| I##  | kind | summary | outcome | error |
|------|------|---------|---------|-------|
| — | — | (validation failure) | failed | /actions/3: update_tracker lacks expected_value. This set predates the guard update — have Tomo rebuild it |
```

The row counts as one failure in `totals.failed`. The failed file is not listed under `sources` in the frontmatter, and its section comes after the sections of the files that ran. When **no** file of a run is valid, nothing runs and no log is written — the message is shown in the execution modal (or returned to the caller) instead.

The same row shape records a run that broke off with an unexpected error: a section `## (run error) (validation failed)` whose error cell reads `run aborted: <reason>`.

## Cleanup

When [Clean up after full apply](instruction-executor.md#cleanup-after-full-apply) is on and at least one set qualified, the log ends with a section listing what was trashed, per set — paths and warnings only:

```markdown
## Cleanup

### 100 Inbox/2026-10-23_0915_instructions.json

- trashed: 100 Inbox/2026-10-23_0901_suggestions.md
- trashed: 100 Inbox/2026-10-23_0915_instructions.md
- trashed: 100 Inbox/2026-10-23_0915_instructions.json
- warning: source already gone: 100 Inbox/2026-10-23_0858_moc-proposal.md
- warning: source kept: deletion not applied: 100 Inbox/2026-10-23_0855_voice-memo.md
```

`source kept: deletion not applied` marks a source that a `delete_source` of the set names, when that deletion was not applied — you dropped it, or it depends on a change you dropped. The clean-up leaves that file where it is and trashes the set's other sources.

Cleanup warnings never count as failures, so **Only after failed runs** retention is unaffected.

## What's NOT in the log

By [constitution rule L2](../README.md#part-of-miyo) (audit logs record metadata only, never content):

- **No frontmatter values** that were written. `edit_frontmatter` is the one kind
  that writes them, and its summary carries the path, the key and the operation
  only — never the value on either side of the change. Its refusal message names
  the kind, the field and the note path for the same reason.
- **No body text** of created or modified notes
- **No hook return-value contents** beyond the explicitly-logged `info` / `warnings` / `errors` strings the hook itself emits
- **No environment variables**, API tokens, or credentials

If a hook accidentally puts secret values into a string it returns, those are recorded — Hashi can't introspect strings to redact them. Treat hook output as you would any debug log.

## Inspecting via the modal

The execution modal's **View errors** button opens the run log in Obsidian's active leaf and closes the modal. It is visible only when at least one failure is not a refusal; for refused changes the modal offers **Open instruction fixer (N refused)** instead. This avoids the modal-overlay-hides-the-log bug and gets you reading the failure context immediately.

You can also open the file from the file explorer or via Obsidian's quick-switch (`Ctrl/Cmd+O`) — it's just a normal markdown file in your vault.

## See also

- [Instruction Executor / Modal stages](instruction-executor.md#modal-stages) — where View errors is wired
- [Hooks](hooks.md) — what a hook can return, and how it is written
- [Action reference](action-reference.md) — outcome semantics for each kind
- [Instruction Fixer](instruction-fixer.md) — repair a failed/skipped action, decide a refused one; parses this log's table when no in-session run summary is available
