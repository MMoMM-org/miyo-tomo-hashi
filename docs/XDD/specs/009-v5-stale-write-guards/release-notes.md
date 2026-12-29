## Release notes — stale-write guards (instructions schema_version 5)

### What changes for you

Tomo builds an instruction set from what your notes held when it read them. If you edit a note before you apply the set, Hashi used to overwrite your edit. From this release on it does not:

- **Hashi checks before it overwrites or deletes.** For a version 5 instruction set, these actions compare the note with what Tomo read, directly before the write: `add_relationship` (the marker line), `update_tracker` (the tracker's value), `replace_section` (the section), `replace_between_markers` (the block between the markers), `delete_source` (the body of a Markdown note), `insert_under_marker` (a marker that must not exist yet) and `edit_frontmatter` (the property).
- **A changed note is refused, not overwritten.** Nothing is written for that action, your text stays, and the rest of the set runs. You see it as a ⚠ row and count in the execution summary, in the notice at the end of the run, as an orange 橋 in the status bar and as a `failed` row in the run log (`… refused: … changed since Tomo read it — decide in the Instruction Fixer`).
- **You decide each refusal in the Instruction Fixer.** The card shows the note's current text beside Tomo's proposal. **Apply anyway** overwrites the current text with the proposal. **Drop** keeps your text: the action is never attempted again, and actions that depend on it are skipped. A refused `edit_frontmatter` and a refused marker insert offer Drop only.
- **Every run now ends with a notice**, in every execution mode. After a Silent run with refusals it stays until you dismiss it.
- **The Suggestions Editor shows tracker updates as `current → new`** (e.g. `7 → 6`), so you see what an update would replace before you approve it.
- **Clean up after full apply** now runs when every action is handled — applied, already correct, or dropped by you. A source whose deletion was not applied is kept.
- **Not checked:** audio files and other attachments that a `delete_source` trashes (only Markdown notes have a body to compare), and checkbox trackers.

### Upgrade order

1. **Apply the instruction sets that are waiting** in your inbox with your current versions.
2. **Update Hashi.**
3. **Then update Tomo.**

Why this order: a version 5 set your current Tomo already built does not carry the new fields, and the updated Hashi refuses such a set as a whole (see below) — so apply those first. And Hashi goes before Tomo because the previous Hashi does not know the new fields and rejects the sets the updated Tomo builds.

### If a set is refused as a whole

A version 5 set that lacks one of the new fields does not run at all. The message is:

`… lacks <field>. This set predates the guard update — have Tomo rebuild it`

Nothing in your vault was changed. Have Tomo build the set again (run the step that produced it once more) and apply the new set. Do not edit the JSON by hand.

### Not affected

Version 3 and version 4 instruction sets carry none of the new fields and run exactly as before.
