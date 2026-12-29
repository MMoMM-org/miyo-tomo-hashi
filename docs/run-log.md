# Run Log

Every executor run produces a markdown file in your configured **Tomo inbox folder**, alongside the `_instructions.json` it ran. The log captures every action's outcome, every hook line, and every error — it's the audit trail you can read in Obsidian without leaving your vault.

> Screenshot — generated run log rendered in Obsidian: header (start/end, mode, source files), per-bucket counts, and the per-action table with ID / kind / summary / outcome columns.
<p align="center">
  <img src="../assets/run-log.png" alt="Run log markdown rendered in Obsidian — header table, per-bucket counts, per-action breakdown with outcomes" width="800" />
</p>

## Filename

`tomo-hashi-run-log_YYYY-MM-DDTHHMM.md`

- ISO-style timestamp at the run's start moment
- Always lands in the **Tomo inbox folder** — the same folder the executor reads `_instructions.json` from. Easy to keep input + output paired.
- Multi-file batch runs produce one log covering the whole batch, not one per source file.

## Tomo skips the run log

Because the log lands in the same inbox folder Tomo's `/inbox` scans, its frontmatter carries `tomo_skip_inbox_analysis: true`. Tomo's skip-flag pre-filter recognizes the key, marks the item done, and returns without classifying it — so a machine-generated audit artifact is never turned into a note proposal or daily link. The flag is a producer-declared contract: Hashi states intent, Tomo honours it.

## Structure

```markdown
# Hashi run log

Errors can be viewed and repaired in the Instruction Fixer (command: 'Open instruction fixer').

| Field | Value |
|---|---|
| Started | 2026-04-30 14:07:12 |
| Ended | 2026-04-30 14:07:16 |
| Duration | 4.3 s |
| Mode | confirm |
| Source files | `100 Inbox/2026-04-23_1405_instructions.json` |
| Total actions | 25 |

## Counts

| Outcome | Count |
|---|---:|
| ✓ Applied | 18 |
| ⊘ Skipped (already) | 4 |
| ⊘ Skipped (dependency) | 1 |
| ⊘ Skipped (cancelled) | 0 |
| ✗ Failed | 2 |

## Actions

| ID | Kind | Summary | Outcome | Detail |
|---|---|---|:-:|---|
| I01 | create_moc | `Atlas/200 Maps/Topic.md` | ✓ | created |
| I02 | move_note | `100 Inbox/note.md → Atlas/100 Notes/note.md` | ✓ | moved |
| I03 | link_to_moc | `Atlas/200 Maps/Topic.md ← note.md (Key Concepts)` | ✓ | bullet appended |
| I04 | link_to_moc | `Atlas/200 Maps/Topic.md ← other.md (Key Concepts)` | ⊘ | already in section |
| I05 | update_tracker | `Atlas/300 Trackers/Tracker.md status=stable` | ⊘ | already at value |
| I06 | edit_frontmatter | `Atlas/100 Notes/note.md :: up (set)` | ✓ | property written |
| I07 | delete_source | `100 Inbox/note.md` | ✓ | trashed |
| I08 | link_to_moc | `Atlas/200 Maps/MissingMoc.md ← x.md (Key Concepts)` | ⊘ | dependency I00 (failed) |
…
```

The exact column set is stable across versions — additions go to the right, no rename or removal. A `Detail` cell may carry extra context (path-safety reason, hook IDs, dependency reference).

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
click-to-open into the [Instruction Fixer](instruction-fixer.md) from here or from any `ID`
cell in the Actions table. Open the Fixer from the command palette, or from the execute
modal's **Open instruction fixer** button while the run summary is still on screen.

## Retention

Settings → **Run log retention** controls when log files are kept:

| Mode | Behaviour |
|---|---|
| **Always keep** *(default)* | Every run leaves a log file in the inbox folder. |
| **Only after failed runs** | Zero-failure runs delete their log at the end. Inbox folder stays clean for routine sweeps; you only get a log file when something needs attention. |

The retention check runs at the very end of a run, after the summary has been computed. A refusal is a failure here: a run whose only failures are refused changes keeps its log. A cancelled run is treated as a failure for retention purposes (so you can always inspect what was cancelled mid-flight).

## Hook output

When hooks run, their output is recorded inline:

```markdown
| I02 | move_note | `100 Inbox/note.md → Atlas/100 Notes/note.md` | ✓ | moved |
|     | hook | `after-move_note.cjs` | i | moved → Atlas/100 Notes/note.md; outgoing links: 3 |
```

Each hook line carries:
- The hook filename (relative to the hooks directory)
- One of `i` / `w` / `e` (info / warning / error) for the line's severity
- The line itself, truncated to 200 characters with `…` if longer

If a `before-` hook short-circuits the action (returns `errors: [...]`), the action row shows `✗` and the next row is the hook's error line.

## Validation failures

If a file fails schema validation, no actions run. The log records:

```markdown
## Validation failures

| File | Error |
|---|---|
| `100 Inbox/2026-04-23_1109_instructions.json` | unexpected discriminant value at /actions/3/action |
```

Other valid files in a batch run normally; their actions appear in the **Actions** section as usual.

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

If a hook accidentally puts secret values into a log line via `ctx.logger`, those are recorded — Hashi can't introspect strings to redact them. Treat hook log output as you would any debug log.

## Inspecting via the modal

The execution modal's **View errors** button opens the run log in Obsidian's active leaf and closes the modal. It is visible only when at least one failure is not a refusal; for refused changes the modal offers **Open instruction fixer (N refused)** instead. This avoids the modal-overlay-hides-the-log bug and gets you reading the failure context immediately.

You can also open the file from the file explorer or via Obsidian's quick-switch (`Ctrl/Cmd+O`) — it's just a normal markdown file in your vault.

## See also

- [Instruction Executor / Modal stages](instruction-executor.md#modal-stages) — where View errors is wired
- [Hooks](hooks.md) — what `ctx.logger` lines look like
- [Action reference](action-reference.md) — outcome semantics for each kind
- [Instruction Fixer](instruction-fixer.md) — repair a failed/skipped action, decide a refused one; parses this log's table when no in-session run summary is available
