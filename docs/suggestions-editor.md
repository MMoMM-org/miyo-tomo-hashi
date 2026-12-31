# Suggestions Editor

The Suggestions Editor is a structured review surface for the `_suggestions.json`
documents Tomo publishes after an `/inbox` Pass 1. Instead of hand-editing flat
checkboxes in the sibling `.md`, you review and refine every proposed decision —
note titles, destinations, MOC links and their placement, MOC proposals, daily-note
updates and tag-handler captures — in one tabbed editor, then **Save** to approve
the whole run for Pass 2.

> Screenshot — Suggestions tab: the leaf header (run id · profile · item count · Revert / Save), the four-tab strip, one worthy card and one suppressed card.
<p align="center">
  <img src="../assets/suggestions-editor-suggestions.png" alt="Suggestions Editor — Suggestions tab. Header shows the run id, profile miyo, 34 items, and Revert/Save buttons. Tab strip: Daily 9, Suggestions 30 (active), Proposed MOCs 1, Tag-Handler 1. A worthy card with title, Approve/Skip/Delete source, Template, Location, Keep source file, tags, and a Link to a MOC list with a selected candidate and its callout anchor chip. Below it a suppressed card for Furano with a grey summary line, 20% worthiness, the daily-log hint, and a checked Force Atomic Note box." width="720" />
</p>

## Opening it

Run **Open Tomo editor** from the command palette (`Ctrl/Cmd+P`):

| Active file | Behaviour |
|---|---|
| A `_suggestions.json` (or its `.md` peer) | Opens that run directly |
| Anything else (or nothing) | Opens a picker over every `*_suggestions.json` in the vault |
| No suggestions doc exists anywhere | Shows *"Open a Tomo _suggestions.json (or its .md) first"* |

The editor is a **singleton leaf** — reopening it retargets the existing leaf rather
than spawning a duplicate. Tomo emits two review surfaces that both open here and share
the same schema: the primary `_suggestions.json` and the **Force-Atomic Resolve**
`_suggestions-fan.json` (a follow-up pass for items you forced into atomic notes).

## The four tabs

Each tab header shows a live count of its items. Empty tabs still appear (with a `· 0`
count) so nothing is hidden.

### Suggestions

One card per proposed atomic note, in two modes decided by Tomo's worthiness scoring:

- **Worthy** cards carry the full editable surface: the note **title** (the filename
  derives from it), an **Approve / Skip / Delete source** decision, **Template** and
  **Location** pickers, a **Keep source file** toggle, editable **tags**, and a
  **Link to a MOC** section. Each
  candidate MOC is an independent checkbox; a selected one exposes an anchor chip
  (`type · value · placement`, e.g. `callout · [!anchor] Overview · after`) that opens the
  spot picker to choose exactly where the link lands. **+ Add MOC…** fuzzy-adds any vault
  note beyond Tomo's own matches.
- **Suppressed** cards are notes Tomo kept in the inbox as light blocks (below the 0.5
  worthiness threshold). They show the origin note as an openable link, an editable atomic
  title, the worthiness badge, and a single real decision — **Force Atomic Note**, which
  promotes the note anyway.

Every card ends with an **Attachments** section listing the files the note embeds and
what happens to each: filed with the note, or kept in the inbox when the note isn't filed.

When an attachment's destination is already taken, its row opens a **conflict box**
(Tomo's `attachment_conflicts`, one per file, shared by every card that embeds it; a
*shared by N notes* badge names them on hover):

- **Rename** moves the attachment to a **Folder** and **Name** of your choice. The folder
  comes from a picker of folders that already exist; the inbox is not offered. Need a new
  folder? Create it in Obsidian first. Characters that can't be in a filename or would
  break the embed become `-`, shown under the field. The line also warns when the target
  is taken (Tomo then holds the attachment at Pass 2) and when the name exists elsewhere
  in the vault (Tomo then writes the embed with its full path).
- **Keep in inbox** leaves the attachment where it is; the filed note embeds it there.
- **Ignore** sends the move unchanged. If the destination is still taken, the move fails
  and the source note stays in the inbox.

A name or folder you set stays saved when you switch to another remedy. When no note
that embeds the file is being filed, the whole box is greyed out: the remedy would have
no effect. Approve the note, or tick **Force Atomic Note**, to bring it back.

A grey one-sentence **summary** leads each card — an analyst-authored gist of what the
note is about, so you can decide without opening the source.

#### The three-way decision, and what happens to the source note

The decision segment mirrors the tri-state Tomo's `_suggestions.md` offers, and the three
legs are mutually exclusive:

| Leg | The atomic note | The source note in the inbox |
|---|---|---|
| **Approve** | created | consumed, unless **Keep source file** is ticked |
| **Skip** | not created | left in the inbox |
| **Delete source** | not created | **deleted** |

**Delete source** is for an inbox item you have finished with but do not want as a note —
a captured scrap you have read, or a duplicate. It is the only leg that removes a file
without producing anything, so it is styled red.

**Keep source file** greys out on both skip legs. That is not a UI quirk: Tomo's Pass 2
does not read the flag for a note it is not creating, so on those legs the decision above
is the only thing that governs the source note's fate. A live checkbox there would offer
a "keep" that does not keep.

Deletion honours your Obsidian **Files & Links → Deleted files** preference; if that is set
to *Permanently delete*, Hashi warns you once, the first time a run contains a deletion.

#### Force Atomic and the daily-log indicator

When Tomo also proposed a **daily-log entry** for a suppressed note's source, the hint line
leads with a calendar icon that reflects that entry's live state: **accent-highlighted** when
the daily-log entry is accepted (activated), **muted/grey** when it is not. It is an
at-a-glance cue for whether the source already has an active daily-log destination — no need
to switch to the Daily tab to check. Force Atomic stays in sync with the matching daily-log
entry by source stem, so toggling it here flips the daily mirror too.

> Screenshot — two suppressed cards: Asahikawa (20% worthiness, Force Atomic **on**, daily-log icon highlighted) and Asakusa (40%, Force Atomic **off**, daily-log icon muted).
<p align="center">
  <img src="../assets/suggestions-editor-suggestions-forceatomic-and-dailylog-indicator.png" alt="Two suppressed Suggestion cards. Asahikawa has 20% worthiness in red, a checked Force Atomic Note box, and an accent-highlighted calendar icon on its daily-log hint. Asakusa has 40% worthiness in amber, an unchecked Force Atomic Note box, and a muted grey calendar icon. Both lead with a grey summary line and the 'below the 0.5 threshold' daily-log hint." width="560" />
</p>

### Daily

One card per proposed daily-note update, grouped under each date. Log entries carry an
editable **content** textarea, a **Position** (at a time / after the last line / before the
first line), an optional **time**, an **Accept** toggle, and **Force Atomic Note** (kept in
sync with the matching Suggestions card). A read-only reason line explains why Tomo proposed
the entry and links its origin note. Tracker updates and log-links (links from the daily note
to a promoted atomic) render read-only alongside.

A tracker row shows the value as `current → new`, e.g. `7 → 6`: the value Tomo read in your
daily note, then the one it proposes. So you see what an accepted update would replace before
you approve it. `(empty) → 6` means the tracker has no value yet; `current unknown → 6` means
Tomo could not tell. A document from before Tomo reported the current value shows the new
value alone (`6`). Screen readers hear "Current value 7, new value 6".

At apply time Hashi compares the tracker with the value Tomo read. If it holds something
else by then, the update is refused and you decide it in the
[Instruction Fixer](instruction-fixer.md#refused-changes-apply-anyway-or-drop).

> Screenshot — Daily tab: a date header with several log-entry cards, each with a content box, Position, time, Accept and Force Atomic Note controls.
<p align="center">
  <img src="../assets/suggestions-editor-daily.png" alt="Suggestions Editor — Daily tab. A 2026-04-29 date header with three log-entry cards. Each has an editable content textarea, a grey reason line describing the source note and why it's an inline log, a Position dropdown (At time / After last line), an optional time field, an Accept checkbox, and a Force Atomic Note checkbox." width="720" />
</p>

### Proposed MOCs

One card per new MOC Tomo proposes. Editable: **Name** (rename), **Parent** (reparent,
fuzzy), the **Members** (notes linked by their `S##` id), and **Tags**; plus an
**Approve / Skip** decision (default skip). Proposals can be **merged** into one another —
folding members and tags together and retargeting the reason count. Suggestion cards
cross-reference the proposed MOC they belong to, so a rename or merge shows through.

To change membership one note at a time, click **＋ note** on a card and pick a note from
this run, or click **×** on a member to take it off. The reason's leading note count
follows along. Membership stays within one suggestions doc: a note in the primary doc
cannot yet join a MOC that is proposed only in the Force-Atomic fan doc (tracked in
[#173](https://github.com/MMoMM-org/miyo-tomo-hashi/issues/173)).

> Screenshot — Proposed MOCs tab: a card with Name, Parent, Create? (Approve/Skip), Members, and Tags.
<p align="center">
  <img src="../assets/suggestions-editor-proposed-moc.png" alt="Suggestions Editor — Proposed MOCs tab. One card (M01) named 'Cooking (MOC)', Parent '2700 – Art & Recreation', a Create? Approve/Skip control with Approve selected, a Members row listing a linked note, a topic/japan tag, and a grey reason line: '1 note share topic Cooking and have no dedicated MOC.'" width="600" />
</p>

### Tag-Handler

One card per tag-handler group Tomo claimed. Editable: **Approve / Skip** and **Keep source
files**. The card carries read-only display context from the wire — the target note and its
marker (e.g. `Efforts/Tomo Dev Log.md ## Captures`), the claiming **handler**, the source
count, and a preview of the composed block that will be inserted.

> Screenshot — Tag-Handler tab: a group card with its target note and marker, read-only handler/sources/preview context, Approve/Skip, and Keep source files.
<p align="center">
  <img src="../assets/suggestions-editor-tag-handler.png" alt="Suggestions Editor — Tag-Handler tab. A card headed 'Efforts/Tomo Dev Log.md ## Captures', a read-only display-context box showing 'Handler tsukai · Sources 1' and a preview of the capture block, an Approve/Skip control with Approve selected, and a Keep source files checkbox." width="600" />
</p>

## Saving — Save is the approve

**Save persists the whole document and approves the run.** It writes the edited
`_suggestions.json` and refreshes the sibling `.md`, and:

- Preserves the `.md`'s **frontmatter verbatim** — Tomo discovers the run by its
  `tomo.state: pending-approval` frontmatter, so it is never stripped or rewritten.
  Hashi adds one line, `tomo-hashi-rendered: true`: the page below it is now Hashi's
  summary, so Tomo reads the JSON, even when you changed a decision and changed it back
  ([#255](https://github.com/MMoMM-org/miyo-tomo-hashi/issues/255)).
- Flips the Pass-2 gate to `- [x] Approved` — because saving from the editor **is** the
  approval.
- Never recomputes `emit_digest`. The stale digest is exactly how Tomo learns the JSON was
  edited: Pass 2 then rebuilds its entire output from the JSON alone (**JSON-only** — the
  markdown body is not re-read), so every untouched field (`daily_updates`,
  `tag_handler_groups`, read-only metadata) round-trips unchanged.

An **Edited** badge appears once the model is dirty; **Revert** reloads from disk and
discards in-memory edits. After saving, run `/inbox` in Tomo for Pass 2 to apply everything.

## Settings

**Settings → MiYo Tomo Hashi → Suggestions editor** scopes the fuzzy pickers so they only offer what's relevant
to your vault:

| Setting | Effect |
|---|---|
| **Template folder** | Limits the template picker to one folder. Empty = default template search. |
| **Location folders** | A list of folders. Limits the location picker to these folders (subfolders included). Empty = all folders. Add entries with **Add folder**. |
| **Tag filters** | A list of tag prefixes. Limits the tag picker to these prefixes (e.g. `topic/`). Empty = all tags. Add entries with **Add tag filter**. |

Location folders and Tag filters sit directly below the Suggestions editor group; each entry is its own row that you can delete or reorder. See [Configuration](configuration.md#suggestions-editor) for details.

> Screenshot — Settings → Suggestions editor section with the three picker-scope controls. *Note: this image shows the layout before Obsidian 1.14.4 (lists were text boxes then) and will be re-shot.*
<p align="center">
  <img src="../assets/settings-suggestion-editor.png" alt="Settings — Suggestions editor section. Three controls: Template folder (empty), Location folders (set to 'Atlas'), and Tag filters (set to 'topic/'), each with a one-line description of how it scopes the corresponding picker." width="720" />
</p>

## See also

- [Commands reference](commands-reference.md) — the **Open Tomo editor** command
- [Instruction executor](instruction-executor.md) — runs the `_instructions.json` Tomo renders from an approved run
- [How it works](how-it-works.md) — where the editor sits in the Tomo → Hashi flow
