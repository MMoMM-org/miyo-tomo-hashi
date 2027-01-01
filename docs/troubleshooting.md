# Troubleshooting

Recover from the most common Hashi failure modes without filing an issue. Each
entry below is written from the symptom you see — find yours, then follow the fix.

## Common errors

### The plugin doesn't appear, or won't enable

**Cause.** Hashi is **desktop-only** (`isDesktopOnly: true`) and requires
**Obsidian ≥ 1.14.4**. On Obsidian Mobile it never appears; on an older desktop
build it shows but refuses to enable.

**Fix.**

- Use desktop Obsidian — Hashi relies on Node APIs (Docker socket, filesystem)
  that don't exist on mobile.
- Update Obsidian to **1.14.4 or newer** (Settings → General → check for updates).
- For a manual install, confirm all three files — `main.js`, `manifest.json`,
  `styles.css` — sit inside `<your-vault>/.obsidian/plugins/miyo-tomo-hashi/`,
  then reload Obsidian. See [Installation](installation.md).

### The Session View stays "Disconnected" or keeps reconnecting

**Cause.** The [Session View](session-view.md) attaches to a [Tomo](https://github.com/MMoMM-org/miyo-tomo)
Docker container over the Docker socket. If your Docker runtime isn't running,
no container has been chosen, or the container is down, the header indicator reads
`Disconnected — <reason>` or cycles `Reconnecting (attempt N)…`. When the daemon
itself can't be reached the reason is `Docker isn't reachable — is Docker running?`;
a socket the plugin can't open reads `Permission denied on the Docker socket …`.
Both are terminal — Hashi stops the reconnect backoff immediately rather than
retrying, since neither resolves by waiting.

**Fix.**

- Start your Docker runtime (Docker Desktop or OrbStack).
- Make sure a Tomo container is actually running.
- Pick the instance in the picker modal, then click **Force reconnect** to retry.
- The [instruction executor](instruction-executor.md) does **not** need Docker —
  only the Session View does. If only chat is broken, executor runs are unaffected.

### A hook never runs

**Cause.** In order of likelihood:

1. **The Hooks setting is `Disabled`** — the kill switch. Hooks never run
   regardless of what's in the directory. (The default is `Ask`; a hook you
   chose *Disable* for in the disclosure modal also stays off for the session.)
2. **The file is `.js`, not `.cjs`** — Electron treats `.js` as ESM, so
   `module.exports` yields an empty object and the hook silently does nothing.
3. **The filename or location is wrong** — it must be `before-<action>.cjs` /
   `after-<action>.cjs`, sit in the configured hooks directory (default
   `.tomo-hashi/hooks/`), and use one of the seventeen [action kinds](action-reference.md).

**Fix.** Settings → **Hooks** → switch to *Ask* or *Enabled*; rename
the file to `.cjs`; match the exact `before-`/`after-<action>` naming. See
[Hooks](hooks.md).

### "Validation failed" — an instruction set won't execute

**Cause.** The `_instructions.json` failed schema validation, so none of its
actions run. The modal's validation-failed view (and the run log's *Validation
failures* table) names the rejected file and the error, e.g.
`unexpected discriminant value at /actions/3/action`. Other valid files in a batch
still execute.

Three messages name their own cause:

- `… lacks expected_value. This set predates the guard update — have Tomo rebuild it` —
  a `schema_version` 5 set without a field the [stale-write guards](instruction-executor.md#stale-write-guards)
  need. Hashi does not run it unguarded. Have Tomo build the set again; no edit in
  the JSON is needed or wanted. Version 3 and 4 sets are not affected.
- `… I05 depends on I09, which runs later` — a `depends_on` that could never be
  satisfied. Have Tomo build the set again.
- `… I03 is marked both dropped and applied` — the two flags contradict each other.
  Have Tomo build the set again, or remove the wrong flag by hand.

**Fix.** Read the JSON-pointer path in the error (`/actions/3/action` → the 4th
action's `action` field), correct that field in the source JSON — it's emitted by
Tomo, so regenerate or fix it there — and re-run. See the
[instruction executor](instruction-executor.md#3-validation-failed-alternative-to-summary).

### Actions show ⊘ (skipped) instead of ✓

**Not an error.** ⊘ has three flavours, all benign:

- **`skipped-already`** — the target state was already in place; idempotency
  working as intended. Re-running is safe.
- **`skipped-dependency`** — an action this one depends on did not get done: it
  failed, was refused, was skipped or cancelled itself, or you dropped it. The run
  log names it (`dependsOn: I01`). For a failure, fix it and re-run. For a refusal,
  decide it in the [Instruction Fixer](instruction-fixer.md#refused-changes-apply-anyway-or-drop)
  and re-run. If you **dropped** the dependency, this action is skipped in every run
  — that is what dropping means, and it does not block the clean-up. If you want it
  after all, have Tomo build the set again.
- **`skipped-cancelled`** — you clicked Cancel; the in-flight action committed and
  the rest were recorded as cancelled.

Re-triggering a file is safe: [partial-resume](instruction-executor.md#partial-resume)
re-runs only the unapplied actions.

### "delete_source refused: text_at_top in … has text between its first two --- lines"

**Not a bug: Hashi kept a note that would have lost text.** The note starts with a `---`
line, and between it and the next `---` line there is something that is not a property,
for example a paragraph you framed with two `---` rules. Obsidian shows that part as
properties, and the body fingerprint does not cover it, so it would have gone to the trash
unseen. Open the set in the Instruction Fixer: **Apply anyway** shows the text and deletes
the note with it, **Drop** keeps the note. To keep the text, move it below the second `---`
line, or remove the `---` rules, before you delete the note yourself ([#257](https://github.com/MMoMM-org/miyo-tomo-hashi/issues/257)).

### "… refused: … changed since Tomo read it — decide in the Instruction Fixer"

**Not a bug: a guard protected your text.** From instructions `schema_version` 5
on, an action that would overwrite or delete text carries what Tomo read there.
The note holds something else now — you edited it between Tomo's read and the
apply — so Hashi wrote nothing for that action. The rest of the set ran.

Protected are the marker line of `add_relationship`, the value of
`update_tracker`, the section of `replace_section`, the block of
`replace_between_markers`, the body of a Markdown note that `delete_source`
trashes, the absent marker of `insert_under_marker`, and the property of
`edit_frontmatter`. See [Stale-write guards](instruction-executor.md#stale-write-guards).

You see it as a ⚠ row and count in the execution modal, in the run-end notice
(`… 2 refused — decide in the Instruction Fixer`), as an orange 橋 in the status
bar, and as a `failed` row in the run log. The message names the kind, the field
and the note, never a value.

**Fix.** Open the [Instruction Fixer](instruction-fixer.md#refused-changes-apply-anyway-or-drop)
(the summary's **Open instruction fixer (N refused)** button, or the command
palette). The card shows the note's current text beside Tomo's proposal:

- **Apply anyway** overwrites the current text with Tomo's proposal.
- **Drop** keeps your text; the action is never attempted again, and actions
  that depend on it are skipped.

Running the set again without deciding refuses the action again.

### A deleted audio file or attachment was not checked

`delete_source` compares only the body of a **Markdown note** with what Tomo read.
An audio file, an image, a PDF or any other attachment has no text to compare, so
it goes to the trash unchecked — as it always did. It still waits for the actions
in its `depends_on`, and it follows Obsidian's *Deleted files* setting, so with
the system or `.trash` option the file can be restored.

### "Could not read source: <path>"

A `delete_source` could not read the note it was to compare before trashing it.
Nothing was deleted. This is a plain failure, not a refusal, so the Fixer offers no
Apply anyway: make the file readable (sync finished, not locked) and re-run.

### "new_section: heading not found and placement: inside cannot hold a new heading"

A `link_to_moc` was to put its entry under a heading (`new_section`) that the MOC
does not have, and its fallback position is *inside* a callout. A heading written
into a callout body would not be a section a later entry could find, so nothing is
written. Add the heading to the MOC by hand and re-run, or have Tomo build the set
again.

### "dead link found only in the YAML frontmatter"

A `resolve_dead_link` whose target exists in a note's frontmatter but nowhere in
its body. Same shape as the `edit_note_text` case below, same reasoning: the
action is body-only by design, so no re-run will ever reach it.

This one matters more in practice, because `resolve_dead_link` is the kind
garden-audit actually emits. Before the fix it returned a no-op success, so the
action was marked done and the dead link stayed.

**This was a live bug, not a theoretical one — confirmed 2026-09-01.** Obsidian
*does* index links inside frontmatter properties: a dead `up: "[[Foo]]"` shows up
under Outgoing links → Unresolved, which is the same graph
(`metadataCache.unresolvedLinks`) Tomo's audit reads. So the audit could see the
dead link, emit a `resolve_dead_link` for it, and have that action mark itself
done without ever touching the note.

**If you have instruction sets written before this fix**, a `resolve_dead_link`
sitting at `applied: true` may never have run — the dead link is still there, and
a graduated action is filtered out of every later run. Set those back to
`applied: false` and re-run; they now come back `failed` with the reason instead
of silently passing. Notes imported from a vault that used frontmatter `up:` into
one using the Dataview `up::` marker are the population where this bites hardest.

**Fix.** The property needs [`edit_frontmatter`](action-reference.md#edit_frontmatter).

### "match found only in the YAML frontmatter"

An `edit_note_text` whose `match` exists in the note's frontmatter but nowhere in
the body. **This is a real failure, not a near-miss** — `edit_note_text` is a
note-*body* action and the YAML block is frozen to it, so no re-run will ever
succeed.

It used to report success and quietly do nothing, which meant the action was
marked applied and filtered out of every later run while the note stayed wrong.
If you have instruction sets from before that fix, check them: an action in this
situation is sitting at `applied: true` and will never re-run. Set it back to
`false` by hand.

**Fix.** The property needs [`edit_frontmatter`](action-reference.md#edit_frontmatter)
instead. Either re-run the audit so Tomo emits the right kind, or repair the
action in the [Instruction Fixer](instruction-fixer.md).

### "edit_frontmatter refused: expected in <path> changed since Tomo read it"

An `edit_frontmatter` whose `expected` value does not match what the note holds
right now. With `expected_absent`, the message names that field instead: the
property was to be absent and is there. **The note is untouched** — not merely unchanged in value: the file
is never opened for writing, so it does not even lose its comments the way a
successful write would.

This is the guard doing its job, not a bug. The instruction set was written
against the note as it looked during the audit; someone or something has changed
that property since. Overwriting blindly would discard whichever change is newer,
so Hashi refuses and tells you.

The message names the action kind, the field and the note, and ends with
"decide in the Instruction Fixer". It carries no value, neither the expected nor
the found one — the run log holds metadata only, never note content.

**Fix.** Open the [Instruction Fixer](instruction-fixer.md#refused-changes-apply-anyway-or-drop)
on the refused action. Its card shows what Tomo proposes and offers two ways out:

- **Drop** — keep the property as it is. The action is never attempted again.
- **Carry it out after all** — a refused `edit_frontmatter` has no **Apply
  anyway** button (the other refused kinds have one). Use the repair field
  instead: **Read from note** on *Expected current value* fills in what the note
  holds now. Check that the action still makes sense against that value, save,
  and re-run. If the property has since been deleted entirely, the button fills
  in `null`, which is the correct way to say "this property must not exist".

### My note's frontmatter comments disappeared

`edit_frontmatter` writes through Obsidian's own frontmatter API, which
re-serialises the whole block from its parsed form. **YAML comments do not
survive that** — every `#` line in the block is gone after a successful write.

This is not something Hashi chooses. The alternative is editing YAML as text,
which is the corruption vector the kind exists to avoid; there is no third
option that both edits structurally and preserves comments.

Key order, nested maps and untargeted values are all preserved — see
[what a write does to the rest of the block](action-reference.md#edit_frontmatter).
If a note's frontmatter comments matter, keep that note out of the audit's reach.

### "edit_frontmatter only handles markdown notes"

The target is a `.canvas`, `.base` or some other non-markdown file. Obsidian's
frontmatter API is markdown-only, so this is rejected before the vault is
touched rather than failing partway. There is no workaround — those formats have
no frontmatter block to edit.

### An empty folder appeared after a failed move

**Cause.** `create_moc`, `move_note` and `move_asset` create the destination
folder first and move the file second. If the move itself fails (disk full,
missing permission, a name Obsidian refuses), the run log shows
`handler threw: <reason>` for that action — and the folder it just created stays
behind, empty. Hashi does not roll back partial writes.

**Fix.** Nothing is lost: the source file is still where it was and the action
is not marked applied. Fix the cause named in the run log and run the
instruction set again — the move lands in that same folder. If you no longer
want the move, delete the empty folder by hand.

## Where to look for logs

- **Run log** — `tomo-hashi-run-log_YYYY-MM-DDTHHMM.md`, written to your configured
  **Tomo inbox folder** (the same folder the executor reads `_instructions.json`
  from). It records every action's outcome, hook lines, and validation failures.
  The execution modal's **View errors** button opens it directly; it is shown when
  at least one failure is not a refusal. Refused changes are decided in the
  Instruction Fixer instead. See [Run log](run-log.md).
- **Run log retention** — if Settings → *Run log retention* is set to *Only after
  failed runs*, zero-failure runs delete their log. Switch to *Always keep* while
  you're debugging.
- **Developer console** — `Ctrl+Shift+I` (Windows/Linux) or `Cmd+Option+I` (macOS)
  → **Console** tab. This surfaces plugin-load errors and uncaught exceptions that
  never reach the run log.

> The run log records **metadata only** — paths, action kinds, outcomes — never
> note content or credentials. Excerpts are safe to share, with one caveat: a hook
> that puts a secret into a string it returns (`info`, `warnings`, `errors`) or into
> an error it throws will have that text recorded verbatim. Lines written with
> `ctx.logger` go to the developer console, not to the run log.

## Diagnostic steps

Run through this checklist before escalating:

1. Confirm **desktop** Obsidian **≥ 1.14.4**, with Hashi enabled under
   Settings → Community plugins.
2. **Session View not connecting?** Confirm Docker is running and a Tomo container
   exists, then click **Force reconnect**.
3. **Executor problem?** Open the [run log](run-log.md) in your inbox folder and read the
   frontmatter (`totals` and `refused`), the table under each source file's heading, and
   any section whose heading ends in `(validation failed)`.
4. **Hook not firing?** Confirm the Hooks setting isn't *Disabled*, the file is `.cjs`,
   and the filename matches `before-`/`after-<action>`.
5. Open the **developer console** and look for errors at plugin load or during the run.
6. Reload Obsidian (`Ctrl/Cmd+R`) to rule out stale plugin state.

## Escalation

File unresolved issues at
**<https://github.com/MMoMM-org/miyo-tomo-hashi/issues>**.

Include enough to reproduce:

- Obsidian version and your OS.
- Which surface is affected — **Session View** (also note your Docker runtime and
  version), the **instruction executor**, or **hooks**.
- The relevant **run log excerpt** (metadata only — scrub any secret a hook may
  have returned).
- Any **developer console** errors.
- Your **Hashi version** (Settings → Community plugins, or `manifest.json`).

Hashi is a solo-maintained project — issues are handled on a best-effort basis;
there is no guaranteed response time.
