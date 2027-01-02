# Instruction Executor

The executor reads `_instructions.json` files emitted by Tomo, validates them, previews the actions, and applies them to your vault through Obsidian's Vault API. Every run is observable, idempotent, and produces a per-run log file.

> Screenshot — preview modal with two source files expanded, a dozen actions grouped under each, **Execute** button highlighted.
<p align="center">
  <img src="../assets/executor-preview.png" alt="Execution modal preview view — actions grouped by source file, each row showing kind + summary, Execute and Cancel buttons" width="800" />
</p>

## Triggering a run

Three entry points; the right one depends on what's active in Obsidian:

| Entry point | Behaviour |
|---|---|
| **Command palette → "Execute instructions document"** with an `_instructions.json` (or its `.md` peer) open | Single-file run against that set |
| **Command palette → "Execute instructions document"** with no relevant file active (or a suggestions doc / plain note active) | Opens a **picker** over your inbox's `*_instructions.json` — a "run the whole inbox (batch)" entry (runs every doc in lexicographic order) plus one entry per doc. Empty inbox shows a Notice |
| **Right-click a `.md` peer → "Execute instructions…"** | Same as palette + active peer |

<p align="center">
  <img src="../assets/file-menu-execute.png" alt="Right-click file menu on a peer .md file, with the &quot;Execute instructions…&quot; entry below &quot;Open Tomo chat with @file reference&quot;" width="440" />
</p>

*The file menu of an instruction-set peer `.md` (`npm run live:shots`, see [Development](development.md#documentation-images-liveshots)).*

The `_instructions.json` files themselves never get the file-menu entry — by design, you should interact with the human-readable `.md` peer.

## Execution modes

Settings → Execution mode controls what happens after the planner finishes loading the instruction sets:

| Mode | What happens | When to use |
|---|---|---|
| **Confirm before run** *(default)* | Modal opens at preview. Click **Execute** to start; **Cancel** anytime. | First-time setups; sensitive destinations |
| **Auto-run with preview** | Modal opens AND execution starts immediately. You can watch progress and **Cancel** mid-run. | Trusted Tomo instructions on routine inbox sweeps |
| **Silent** | No modal. The run-end notice summarises the result. The run log file records everything. | Background batch runs after you've stabilised the setup |

Every run, in every mode, ends with a notice: `Hashi run complete — 5 applied, 1 failed`. When changes were [refused](#stale-write-guards), it counts them apart from the other failures and says where to decide them: `Hashi run complete — 5 applied, 1 failed, 2 refused — decide in the Instruction Fixer`. A single refusal is named by kind and note: `…, 1 refused: update_tracker in Calendar/2026-12-28.md changed since Tomo read it — decide in the Instruction Fixer`; for a note with text at its top it reads `…, 1 refused: delete_source in <note> has text between its first two --- lines — decide in the Instruction Fixer`. When a set of a batch [failed validation](#3-validation-failed-alternative-to-summary) and did not run, the notice adds `· 1 set(s) not run, see the run log`. After a Silent run with refusals or with a set that did not run, the notice stays until you dismiss it, because nothing else on screen would tell you.

## Modal stages

The same Modal instance carries the user across three (or four) stages — `contentEl` is rebuilt in place rather than the modal being closed and reopened.

### 1. Preview

For Confirm and Auto-run modes. Shows:

- One row per action, grouped by source `_instructions.json`
- Each row: action ID (e.g., `I07`), kind (`create_moc`), and a 1-line summary
- **Banner** for partial-resume runs: *"N of M remaining (X already applied — re-run safe)"*. Changes you dropped are named after the count: *"… · 2 dropped, not attempted"*
- A change you [dropped](#stale-write-guards) in the Instruction Fixer is listed as a `⊘ dropped` row: the ⊘ glyph, its id, kind and summary, and the tag `dropped`. It does not run and is not part of the action count
- **Footer** disclosure: *"Approval lives in Tomo's review step. This preview is informational."*
- **Execute** + **Cancel** buttons

In Confirm mode the modal stops here until you click Execute. In Auto-run mode it advances to Progress immediately.

### 2. Progress

> Screenshot — progress view with rows partway through, some glyphs already ✓, the current row showing ⟳, and a sticky red error banner for one prior failure.
<p align="center">
  <img src="../assets/executor-progress.png" alt="Execution modal progress view — per-row glyphs animating ⏺ → ⟳ → ✓ / ✗, sticky error banner at top accumulating failures" width="800" />
</p>

- Each row's glyph updates ⏺ → ⟳ → (✓ / ✗ / ⊘) as actions complete
- A sticky error banner accumulates if anything fails (`aria-live="assertive"` so AT users hear it)
- A second, polite banner counts refused changes: `2 refused — changed since Tomo read them` (for notes with text between their first two `---` lines: `2 refused — text between the first two --- lines of the notes`; for a mix: `2 refused — to protect your text`). Their rows show ⚠, not ✗
- Progress text: `Running — N of M actions`
- **Cancel** halts the run *after* the current action commits — never mid-write. Remaining actions are recorded as `skipped-cancelled`.

The progress view uses a **fast-path renderer** for `running → running` transitions (only the index advances): instead of rebuilding the DOM tree on every store tick, it updates per-row glyphs and the header text in place. This avoids O(N²) main-thread teardown across long runs.

### 3. Summary

> Screenshot — summary view with stats line `✓ 18 · ⊘ 5 · ✗ 2 (4.3s)`, View errors button, Close button, and the Run log path below.
<p align="center">
  <img src="../assets/executor-summary.png" alt="Execution modal summary view — stats line with applied/skipped/failed counts and elapsed time, run-log filename, View errors and Close buttons" width="720" />
</p>

- Stats line: `✓ <applied> · ⊘ <skipped> · ✗ <failed> (<elapsed>s)`. With refused changes it gains a fourth count, `✓ 5 · ⊘ 0 · ✗ 1 · ⚠ 2 (1.2s)`; ✗ then counts only the failures that are not refusals
- When changes were refused: the line *"2 changes were refused: the notes changed since Tomo read them. Decide in the Instruction Fixer."* (when all are notes with text between their first two `---` lines: *"2 changes were refused: the notes have text between their first two --- lines. …"*; for a mix: *"2 changes were refused to protect your text. …"*) and one entry per refusal with action id, kind, note and guard field, e.g. `I07 update_tracker — Calendar/2026-12-28.md · expected_value`
- Run log filename + path
- **View errors** opens the run log in the active leaf and closes the modal. It is shown only when at least one failure is not a refusal: the run log explains a failure, a refusal is decided in the Fixer
- **Open instruction fixer** — one button per source with ≥1 failed/skipped action, opening the [Instruction Fixer](instruction-fixer.md) on that source with the run's outcomes still fresh. Labelled `Open instruction fixer` when only one source failed, or `Open instruction fixer: <name>` per source when a batch run left more than one behind. A source with refusals says how many: `Open instruction fixer (2 refused)`
- **Close** dismisses the modal and resets executor state to idle

### 3'. Validation failed (alternative to Summary)

If schema validation fails for one or more files at planner-time, no actions run; the modal jumps to a validation-failed view that lists each rejected file with its error message. Other valid files in a batch still execute. In **Silent** mode there is no modal: when no file passes, a notice that stays until you dismiss it names the first rejected file and its message; when some files pass, the [run-end notice](#execution-modes) counts the ones that did not run. A single action run from the Instruction Fixer shows the reason in the Fixer instead.

Four checks refuse a whole set with a message of their own:

| Message | Meaning | What to do |
|---|---|---|
| `/actions/3: update_tracker lacks expected_value. This set predates the guard update — have Tomo rebuild it` | A `schema_version` 5 set lacks a [guard field](#stale-write-guards) that version requires. Hashi will not run it unguarded | Have Tomo build the set again |
| `/actions/4: I05 depends on I09, which runs later` | A `depends_on` names an action Hashi runs after the one that waits for it, so it could never be satisfied. Checked in every `schema_version` | Have Tomo build the set again |
| `/actions/2: I03 is marked both dropped and applied` | The two flags state opposite outcomes, so Hashi trusts neither | Have Tomo build the set again, or remove the wrong flag in the `.json` by hand |
| `/actions/1: I02 move_note.destination "../Notes/a.md" is outside the vault. Hashi runs nothing from this set` | A path in the set leaves the vault or hides where it goes (a `..` or `.` segment, an absolute path, a drive letter, an empty segment or an empty path) or lies in a protected folder: Obsidian's config folder, `.git/`, `.trash/` or the hooks directory (any letter case). Every path of every action is checked before the first one runs | Have Tomo build the set again. Do not edit the path by hand to get past the check |

## Symbol legend

Six glyphs appear across preview, progress, and summary:

| Symbol | Meaning | Where |
|:---:|---|---|
| **✓** | **Applied** — vault was modified | Per-row glyph; summary stats |
| **✗** | **Failed** — error returned, nothing committed for that action | Per-row glyph; summary stats |
| **⚠** | **Refused** — the note changed since Tomo read it; nothing written. A failure that waits for your decision, see [Stale-write guards](#stale-write-guards) | Per-row glyph; summary stats |
| **⊘** | **Skipped** — did not need to run, or was preempted. With the tag `dropped` in the preview: a change you dropped, never run | Per-row glyph; summary stats |
| **⏺** | **Pending** — queued, not yet executed | Preview + progress |
| **⟳** | **Running** — currently executing | Progress (current row only) |

### Three flavours of "skipped"

Sub-categorised in the run log; all roll up into the ⊘ count in the summary stats:

- **`skipped-already`** — target state is already in place (bullet already in MOC, tracker field already at target, frontmatter property already at value, source file already trashed). Re-running is therefore safe — this is idempotency working correctly.

  One thing this outcome deliberately does *not* mean is "couldn't find it". `skipped-already` graduates an action to `applied: true` and filters it out of every later run, so a path that never actually verified the end state must not report it — see the [frontmatter-only match](troubleshooting.md) failure for what that looked like when it did.
- **`skipped-dependency`** — an action this one depends on did not reach its end state, so this one is withheld: the dependency failed, was refused, was itself skipped or cancelled, or you dropped it. See [Halt-on-dependency](#halt-on-dependency).
- **`skipped-cancelled`** — you clicked Cancel; the in-flight action committed, all remaining actions are recorded as cancelled.

## Partial-resume

The `_instructions.json` is the source of truth. After every successful action, Hashi writes `applied: true` next to that action in the source JSON. Re-triggering an already-completed file:

1. Planner reads the JSON
2. For each action with `applied: true`, the planner enqueues it as already-done (renders at reduced opacity with ✓ in the preview)
3. Only the unapplied actions execute

The preview banner reads *"N of M remaining (X already applied — re-run safe)"* so you know the difference at a glance. If `N == 0`, the **Execute** button is disabled — there's nothing left to do.

This is what makes Hashi safe to re-trigger after Obsidian crashes mid-run, after you reorganise a destination folder mid-instruction-set, or after a hook fails halfway: the next run picks up where the last one stopped without re-doing committed work.

## Cancellation

Clicking Cancel during preview tears the run down without any side effect (nothing committed yet). Clicking Cancel during progress:

1. Marks the cancellation flag in the executor's RunState
2. Lets the in-flight action finish (Hashi never aborts mid-write)
3. Records every remaining action as `skipped-cancelled`
4. Closes the run with a Summary view showing partial counts

Esc on Confirm / Auto-run preview is equivalent to Cancel; Esc on Summary closes the modal.

## Stale-write guards

Tomo builds an instruction set from what your notes held when it read them. You may edit a note before you apply the set. From instructions `schema_version` 5 on, the actions that would overwrite or delete your text carry what Tomo read, and Hashi compares it with the note directly before the write. If the two differ, the action is **refused**: nothing is written, your text stays, and the other actions of the set run as usual.

### What is protected

| Kind | Guard field | What must still be as Tomo read it |
|---|---|---|
| [`add_relationship`](action-reference.md#add_relationship) | `expected_line` | The marker line it rewrites |
| [`update_tracker`](action-reference.md#update_tracker) | `expected_value` | The tracker's current value (not for a checkbox tracker) |
| [`replace_section`](action-reference.md#replace_section) | `expected_section_sha256` | The body of the section it overwrites |
| [`replace_between_markers`](action-reference.md#replace_between_markers) | `expected_block_sha256` | The lines between the two markers |
| [`delete_source`](action-reference.md#delete_source) | `expected_body_sha256` | The body of the Markdown note it trashes, and that the part between its first two `---` lines holds properties only (refused as `text_at_top`, [#257](https://github.com/MMoMM-org/miyo-tomo-hashi/issues/257)) |
| [`insert_under_marker`](action-reference.md#insert_under_marker) | `expected_absent_marker` (optional) | The note has no line for that marker yet |
| [`edit_frontmatter`](action-reference.md#edit_frontmatter) | `expected` / `expected_absent` | The property's value, or its absence (every `schema_version`) |

Not protected:

- **Audio files and other attachments are not checked** when a `delete_source` trashes them. Only a Markdown note (`.md`, any letter case) has a body to compare; any other file goes to the trash unread.
- Checkbox trackers. A checkbox is ticked or not, so there is no earlier value to lose.
- The kinds not listed. They add text or change only the text they name, and do not overwrite what you wrote.
- Version 3 and 4 sets. They carry none of the fields in the first five rows and run as before.

A change the set itself makes is not a conflict. When an earlier action of the same set edits the guarded place, or moves a note so that Obsidian rewrites links in it, Hashi brings the later action's expectation up to date. What you, a hook or another plugin changed stays a conflict.

### What a refusal looks like

A refusal is a `failed` outcome with a fixed reason. It names the kind, the guard field and the note, and never a value or note text:

```text
update_tracker refused: expected_value in Calendar/2026-12-28.md changed since Tomo read it — decide in the Instruction Fixer
```

You see it as a ⚠ row in the progress view, in the ⚠ count and the refusal list of the summary, in the run-end notice, as an orange 橋 in the status bar, and as a `failed` row with that reason in the [run log](run-log.md#refused-changes).

### How to decide it

Open the [Instruction Fixer](instruction-fixer.md#refused-changes-apply-anyway-or-drop) from the summary's **Open instruction fixer (N refused)** button or from the command palette. The refused action's card shows the note's current text beside Tomo's proposal, and two buttons:

- **Apply anyway** — overwrite the current text with Tomo's proposal. Only this one action runs.
- **Drop** — keep your text. The action is marked `dropped: true` in the `.json` and is never attempted again; every action that depends on it is skipped in every later run.

A refused `edit_frontmatter` and a refused `expected_absent_marker` offer **Drop** only. Until you decide, the action stays open: running the set again refuses it again, as long as the note still differs.

## Cleanup after full apply

Off by default: applied instruction sets stay in your inbox until you delete them. Turn on **Settings → Clean up after full apply** to have Hashi tidy up a set once it is completely done (Kokoro ADR-018 §4, [#146](https://github.com/MMoMM-org/miyo-tomo-hashi/issues/146)).

A set qualifies when **every action is handled**: applied in this run, already correct (`skipped-already`), applied in an earlier run, [dropped](#stale-write-guards) by you, or skipped only because it depends on a dropped action. One action that failed, was refused, was cancelled or waits for a dependency that is not dropped keeps the whole set, and so does a cancel at preview or a run that aborts. For each qualifying set, after the `applied` flags are written:

1. `tomo.state` on the instructions `.md` is set to `applied` (frontmatter merge — your other keys are kept).
2. Every path in its `tomo.sources` (e.g. the suggestions doc) goes to the trash, if it lies inside the Tomo inbox folder. A source anywhere else, such as a filed note, is never trashed; it is skipped with a warning. A source named by a `delete_source` that was not applied (you dropped it, or it depends on a change you dropped) is kept, with the warning `source kept: deletion not applied`; the other sources are trashed.
3. The instructions `.md` goes to the trash, then the `_instructions.json`.

The order is deliberate: the instructions doc is Tomo's record that the work is done, so it goes **last**. If any trash fails, Hashi stops for that set and keeps the instructions doc — otherwise Tomo would rebuild the set from the still-approved suggestions doc. A source that is already gone or kept on purpose is a warning, not a stop. Paths outside the vault, in `.obsidian/`, `.git/`, `.trash/` or the hooks dir are never trashed. Every trashed path and warning is recorded in the run log's [Cleanup section](run-log.md#cleanup).

If the instructions `.md` has no `tomo.sources` list, Hashi cannot tell whether an approved suggestions doc still exists, so it cleans up nothing for that set. An empty list (`sources: []`) is fine. Whenever a set's cleanup stops early, the run-end notice says `cleanup skipped for N set(s)`, and the developer console names the reason for each set ([#212](https://github.com/MMoMM-org/miyo-tomo-hashi/issues/212)).

Trashing follows Obsidian's **Files & Links → Deleted files** preference, exactly like `delete_source`. If that is set to *Permanently delete*, Hashi shows its one-time warning before the first run with cleanup enabled.

Batch runs are judged per set: in a batch, the fully handled sets are cleaned up and the others stay. Turning the setting on also cleans up sets that were fully handled in earlier runs, the next time a run includes them. An **Apply anyway** in the Instruction Fixer that settles the last open action triggers the clean-up too; the Fixer then says *"Applied. That was the last open change, so Hashi cleaned up this instruction set."*

## Halt-on-dependency

An action runs only when every action it depends on has reached its end state (applied or already in place). Dependencies come from two places, and both count:

- **Derived:** a `link_to_moc` or `add_relationship` depends on the `create_moc` of the same set that creates its target MOC.
- **Declared:** the action's own `depends_on` list. `delete_source` always carries one; `link_to_moc`, `add_relationship`, `insert_under_marker` and `edit_frontmatter` may.

When a dependency failed, was **refused**, was skipped or cancelled, names an action the set does not have, or was **dropped**:

- The dependent action is recorded as `skipped-dependency`, and so is everything that depends on it in turn
- The run log row names the blocking action: `skipped-dependency (dependsOn: I01)`

A dependency that is `applied: true` from an earlier run is satisfied, so a re-run carries on. After you fix or decide the blocking action, run the set again and the dependents run. A dependent of a **dropped** action is skipped in every run: dropping a change also gives up what depended on it. If you want one of those dependents, have Tomo build the set again.

A `depends_on` must name an action Hashi runs earlier (Hashi runs actions by kind, then by id). One that names a later action is refused for the whole set by the [schema check](#3-validation-failed-alternative-to-summary).

## Status bar 橋

<p align="center">
  <img src="../assets/status-bar-bridge.png" alt="Status bar 橋 icon — gray (idle), green (running) and red (error window); the orange attention state is not in this image" width="480" />
</p>

*The 橋 icon in three of its four states — idle, running and error. All three are real executor states captured during demo runs and composed into one strip (`npm run docs:screenshots`, see [Live testing](live-testing.md)). The fourth state, attention (orange, dashed underline), is not in the strip yet.*

The 橋 (bridge) glyph carries the executor's state in the status bar:

| State | When | Tooltip |
|---|---|---|
| **idle** | No run, summary with 0 failures, ≥10 s after a failure or refusal | `Hashi: idle` |
| **running** | Run in progress | `Hashi: running — N of M actions` |
| **error** | Summary with ≥1 failure that is not a refusal, or validation-failed; auto-clears after ~10 s | `Hashi: last run had N failures — see <log>`, followed by ` · N changes need a decision` when changes were refused too |
| **attention** | Summary whose only failures are [refusals](#stale-write-guards); auto-clears after ~10 s | `Hashi: N changes need a decision` |

Click during running → focus the modal (PRD F10's "where's my modal" shortcut). Click during idle / error / attention → no-op. Enter and Space mirror the click for keyboard activation.

## See also

- [Action reference](action-reference.md) — what each action kind does
- [Hooks](hooks.md) — extend each action with custom Node code
- [Run log](run-log.md) — format, retention, troubleshooting
- [Instruction Fixer](instruction-fixer.md) — repair a failed/skipped action and re-run without a full Tomo regeneration; decide a refused change with Apply anyway or Drop
