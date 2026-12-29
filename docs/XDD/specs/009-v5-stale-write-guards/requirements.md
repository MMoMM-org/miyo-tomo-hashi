---
title: "Hashi never overwrites what the user changed after Tomo read it"
status: approved
version: "1.0"
---

# Product Requirements Document

## Validation Checklist

### CRITICAL GATES (Must Pass)

- [x] All required sections are complete
- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Problem statement is specific and measurable
- [x] Every feature has testable acceptance criteria (Gherkin format)
- [x] No contradictions between sections

### QUALITY CHECKS (Should Pass)

- [x] Problem is validated by evidence (not assumptions)
- [x] Context → Problem → Solution flow makes sense
- [x] Every persona has at least one user journey
- [x] All MoSCoW categories addressed (Must/Should/Could/Won't)
- [x] Every metric has corresponding tracking events
- [x] No feature redundancy (check for duplicates)
- [x] No technical implementation details included
- [x] A new team member could understand this PRD

---

## Product Overview

### Vision

The user can keep editing their notes while a Tomo set waits. When they apply it in Hashi, everything that still fits is applied, and the one change that collides with their edit is held back for them to decide, right there in Hashi.

### Problem Statement

Tomo proposes changes to notes; Hashi, the Obsidian plugin, carries them out from an instruction set (a "set"). Days can lie between proposal and apply, and the user keeps working in the same notes.

Tomo spec 052 (approved 2026-12-27) found from Hashi's code that four of Hashi's sixteen kinds of change overwrite or delete a user's edit without noticing:

- **Relationship lines.** The whole `up::` or `related::` line is replaced; a link the user added is lost.
- **Tracker values.** A value the user entered in the daily note is replaced.
- **Review blocks.** Edits inside a block written by Tomo's `/review` are replaced at the next run.
- **Inbox sources.** The inbox note is deleted together with text added after Tomo read it; with Obsidian's "Deleted files: permanently" setting, the text is gone for good.

A fifth fault has the same cause: when a note cannot be moved because its destination was taken, its link is still entered in the MOC (Map of Content, a note listing other notes), where it then points at the other note of that name.

Hashi reports none of this. MiYo's rule is that no component overwrites the user's data. Hashi 0.35.0 already checks replaced sections (spec 051) and frontmatter edits. This spec closes the rest on Hashi's side. Tomo's side, which supplies what Hashi checks against, is Tomo spec 052.

### Value Proposition

- The user's own edits survive, however long a set waits.
- One collision costs one change, not the whole set.
- The user settles a collision in Hashi, without a new Tomo run.
- A MOC never lists a note that was not filed.

## User Personas

### Primary Persona: The applier

- **Demographics:** The owner of a personal Obsidian vault who applies Tomo's sets in Hashi, often a day or more after the proposal. Comfortable in Obsidian; reads names, checkboxes and short reports, not JSON or frontmatter.
- **Goals:** Apply what was approved without first checking whether a note changed.
- **Pain Points:** Cannot see that something was overwritten; would have to compare notes by hand.

### Secondary Personas

**The approver.** The same owner earlier, ticking proposals in Hashi's Suggestions Editor. Needs to see that a tracker already holds a value before replacing it.

## User Journey Maps

### Primary User Journey: Apply a set after editing a note

1. **Awareness:** A set with five changes waits in the inbox. Meanwhile the user changed `up::` in one of the notes.
2. **Consideration:** Today the alternatives are applying before touching any note, or accepting that edits may be lost.
3. **Adoption:** The user applies the set as usual. There is nothing to switch on.
4. **Usage:** Four changes are applied. The `up::` change is refused; the run summary names the note and that its line changed since Tomo read it. The user opens the set in the Instruction Fixer, sees the current line beside Tomo's proposal, and applies it anyway or drops it.
5. **Retention:** Waiting sets are no longer a risk, so the user applies them when it suits.

### Secondary User Journeys

1. **A tracker that already has a value (approver).** The Suggestions Editor shows `7 → 6` for "sleep". The user leaves it unticked, and 7 stays.
2. **An extended inbox note (applier).** The user added a paragraph to an inbox note after the proposal. On apply, the new note is filed and the source is kept, with a message saying why.
3. **A destination that was taken (applier).** One of three notes cannot be moved. The other two are filed and listed in the MOC; the third appears in neither, and its source is kept.
4. **Applying again (applier).** After deciding a refusal, the user runs the set again. What was done stays done, nothing is entered twice, and a dropped change is not tried again.
5. **Updating the plugins (applier).** The user applies waiting sets, updates Hashi, then Tomo. A set from before the update that needs the new checks is refused as a whole, with a message to have Tomo build it again.
6. **Applying without a window (applier).** In the "Silent" execution mode no modal opens. The completion notice and the run log still say how many changes were refused and where to decide them.

## Feature Requirements

"Unchanged" always means: the same as what the user's approval was based on, as recorded by Tomo in the set. "Refused" means the change is not made, nothing is written to the place concerned, and the run reports it as failed with a reason that says it changed since Tomo read it.

Criteria are traced to Tomo spec 052 in brackets, e.g. `[052 F1-AC1]`. Criteria without a bracket are Hashi-only.

### Must Have Features

#### Feature 1: Relationship lines keep the user's edits

- **User Story:** As the applier, I want a changed `up::` or `related::` line to stay as I left it, so that links I added are not lost.
- **Acceptance Criteria:**
  - [ ] F1-AC1 Given the relationship line is unchanged, When the set is applied, Then the line is replaced as proposed [052 F1-AC1]
  - [ ] F1-AC2 Given the user changed the line, When the set is applied, Then the line stays as the user left it and the change is refused [052 F1-AC2]
  - [ ] F1-AC3 Given a proposal to add a relationship line the note did not have, When the user has added such a line meanwhile, anywhere in the note and also inside a callout, Then no second line is written and the change is refused [052 F1-AC3]
  - [ ] F1-AC4 Given the line already reads as proposed, When the set is applied, Then the change counts as already done, not as refused
  - [ ] F1-AC5 Given the line differs from the recorded one only in trailing whitespace, When the set is applied, Then it counts as unchanged

#### Feature 2: Tracker values keep the user's entries

- **User Story:** As the approver, I want to see that a tracker already has a value, and as the applier I want a value I entered to stay, so that I replace it only on purpose.
- **Acceptance Criteria:**
  - [ ] F2-AC1 Given Tomo reports the current value of a tracker, When the Suggestions Editor shows the proposal, Then it shows current and new value as `current → new` [052 F2-AC1]
  - [ ] F2-AC2 Given Tomo reports the current value as unknown, When the Suggestions Editor shows the proposal, Then it says the current value is unknown [052 F2-AC4]
  - [ ] F2-AC3 Given a suggestions document from before the update, without current values, When the Suggestions Editor opens it, Then it shows the proposal as before, without an error
  - [ ] F2-AC4 Given the tracker value is unchanged, When the set is applied, Then the new value is written [052 F2-AC5]
  - [ ] F2-AC5 Given the value was changed after the proposal, When the set is applied, Then the user's value stays and the change is refused [052 F2-AC6]
  - [ ] F2-AC6 Given the field had no value at the proposal and has none at apply, When the set is applied, Then the value is written; a blank and an unticked box count as no value, `0` and `false` count as values [052 F2-AC7]
  - [ ] F2-AC7 Given a checkbox tracker, When the set is applied, Then it is ticked or unticked as before, without a check

#### Feature 3: Review blocks keep the user's edits

- **User Story:** As the applier, I want my edits inside a review block to survive a new `/review` run, so that I can work with the review.
- **Acceptance Criteria:**
  - [ ] F3-AC1 Given the block between its markers is unchanged, When the set is applied, Then the block is replaced and everything outside it stays [052 F3-AC1]
  - [ ] F3-AC2 Given the user edited the block, When the set is applied, Then the block stays and the change is refused, and the other blocks of the note are still replaced [052 F3-AC2]
  - [ ] F3-AC3 Given the note uses Windows line endings and the block is otherwise unchanged, When the set is applied, Then it counts as unchanged

#### Feature 4: Inbox sources are not deleted with new text in them

- **User Story:** As the applier, I want an inbox note I extended to be kept, so that the added text is not thrown away.
- **Acceptance Criteria:**
  - [ ] F4-AC1 Given the text of the source is unchanged, When the set is applied, Then the source is deleted as today [052 F4-AC1]
  - [ ] F4-AC2 Given the user added or changed text in the source, When the set is applied, Then the source is kept and the deletion is refused [052 F4-AC2]
  - [ ] F4-AC3 Given only the frontmatter changed, When the set is applied, Then the source is deleted [052 F4-AC3]
  - [ ] F4-AC4 Given only trailing spaces, Windows line endings or blank lines at the start or end changed, When the set is applied, Then the source is deleted [052 F4-AC4]
  - [ ] F4-AC5 Given the source is not a Markdown note, such as an audio file, When the set is applied, Then it is deleted as today, without a check
  - [ ] F4-AC6 Given the opt-in "clean up after full apply" setting and a set whose every change is handled, When the clean-up runs, Then a source named by a deletion that was refused, dropped or withheld stays; the other sources are removed as before (a source no deletion names, such as the suggestions doc, still goes)

#### Feature 5: Only the colliding change is refused

- **User Story:** As the applier, I want one collision to cost only that one change, so that the rest of my approval still counts.
- **Acceptance Criteria:**
  - [ ] F5-AC1 Given three changes to one note and one collides, When the set is applied, Then the other two are applied and only the third is refused [052 F5-AC1]
  - [ ] F5-AC2 Given the change a source deletion depends on was refused or failed, When the set is applied, Then the source is kept and the deletion is reported as skipped because of that change [052 F5-AC2]
  - [ ] F5-AC3 Given a note could not be moved or a new MOC could not be created, When the set is applied, Then no link to it is entered in any MOC and nothing is written into the note that occupies its place [052 F5-AC3]
  - [ ] F5-AC4 Given three notes go under a new heading of a MOC and one cannot be moved, When the set is applied, Then the heading and the other two entries are written, the heading once [052 F5-AC4]
  - [ ] F5-AC5 Given none of the notes for a new heading could be moved, When the set is applied, Then the heading is not written [052 F5-AC5]
  - [ ] F5-AC6 Given a MOC already has the heading, in any capitalisation and at any level, When entries for it are applied, Then they go into that section and no second heading is written
  - [ ] F5-AC7 Given an earlier change of the same set altered a line, value, block or source, When a later change of that set concerns it, Then this does not count as the user's edit [052 F5-AC6]
  - [ ] F5-AC8 Given a note was renamed by the set and Obsidian rewrote links in a guarded line or text, When a later change concerns it, Then it does not count as the user's edit, provided only link targets differ
  - [ ] F5-AC9 Given the user edited a guarded place outside the set, also when the set renamed a note, When a later change concerns it, Then it still counts as the user's edit and that change is refused

#### Feature 6: The user decides about a refused change in Hashi

- **User Story:** As the applier, I want to see my current text beside Tomo's proposal and decide, so that I need no new Tomo run.
- **Acceptance Criteria:**
  - [ ] F6-AC1 Given a refused change, When the run ends, Then the summary, the completion notice and the run log name the note and kind, say that it changed since Tomo read it, and point to the Instruction Fixer [052 F6-AC1]
  - [ ] F6-AC2 Given the user opens a refused change in the Instruction Fixer, When Hashi shows it, Then the current text and Tomo's proposal stand side by side; for a source deletion, the current text is the source's text [052 F6-AC2]
  - [ ] F6-AC3 Given the user chooses "Apply anyway" and confirms, When Hashi runs it, Then only this change is made, against the text the user was just shown, and changes that depend on it wait for the next run of the set [052 F6-AC3]
  - [ ] F6-AC4 Given the text changed again after it was shown, When the user confirms "Apply anyway", Then nothing is written and the new current text is shown [052 F6-AC4]
  - [ ] F6-AC5 Given the user drops a refused change, When the set is applied again, Then it is not attempted again, and changes that depend on it are skipped [052 F6-AC5]
  - [ ] F6-AC6 Given a set is applied again, When some changes were done before, Then they are not made twice, and undecided refusals are checked anew [052 F6-AC6]
  - [ ] F6-AC7 Given any refusal, including one of a frontmatter edit, When it is reported or logged, Then the message names note, kind and field, and contains no value and no note text [052 F6-AC7]
  - [ ] F6-AC8 Given a change failed for another reason, such as its line or heading not found, or was refused because the marker it would add already has a line, When the user opens it in the Instruction Fixer, Then "Apply anyway" is not offered for it (for that refusal "Drop" still is)
  - [ ] F6-AC9 Given every change of a set is applied, already done, dropped, or withheld because of a dropped change, When the run ends, Then the set counts as fully handled

#### Feature 7: A safe change-over

- **User Story:** As the applier, I want waiting sets to stay safe when I update, so that no approval is lost and nothing is applied unchecked.
- **Acceptance Criteria:**
  - [ ] F7-AC1 Given a set in the current format from before the update that contains a relationship, non-checkbox tracker, review block or Markdown source deletion, When it is applied with the new Hashi, Then the whole set is refused with a message to have Tomo build it again [052 F7-AC2]
  - [ ] F7-AC2 Given a set built by the new Tomo, When Hashi 0.35.x or older reads it, Then nothing is applied [052 F7-AC3]
  - [ ] F7-AC3 Given a waiting set in an older format (version 3 or 4), When it is applied, Then it behaves as before, without the new checks [052 F7-AC4]
  - [ ] F7-AC4 Given the release notes, When the user reads them, Then they say: apply waiting sets, update Hashi, then Tomo, and how to have a refused set rebuilt [052 F7-AC5]
  - [ ] F7-AC5 Given the format text Tomo needs for its own check, When Hashi is released, Then Tomo has received that text before the release, and the released Hashi accepts exactly that text

### Should Have Features

#### Feature 8: Documentation

- **User Story:** As the applier, I want to read what is protected and what is not, so that I can rely on it.
- **Acceptance Criteria:**
  - [ ] F8-AC1 Given Hashi's user documentation, When a user reads the pages on the executor, the run log, the Instruction Fixer, hooks, action reference and troubleshooting, Then they say what is protected, what a refusal looks like and how to decide it
  - [ ] F8-AC2 Given Hashi's user documentation, When a user reads about deletions, Then it says that audio files and attachments are not checked

### Could Have Features

- Showing in Hashi's preview, before anything is applied, which changes will collide.
- Deciding several refusals at once.

### Won't Have (This Phase)

- Merging the user's edit with Tomo's proposal automatically.
- Checks for audio files and attachments.
- A check on checkbox trackers.
- Checks for changes that only insert text, other than F1-AC3.
- A new version of the instruction or suggestions format.
- Building sets, reading current values and the review-block question: those are Tomo's (spec 052).
- The three Hashi faults from Tomo's research and the CRLF callout fault. They are fixed separately (PRs #234, #235, #236).

## Detailed Feature Specifications

### Feature: Only the colliding change is refused (Feature 5)

**Description:** A set is a list of single changes, carried out in Hashi's fixed order of kinds. Each guarded change is checked at the moment it is written, against what the approval was based on. A collision stops that change and whatever depends on it, and nothing else.

**User Flow:**
1. User applies a set.
2. Hashi takes the changes one by one. For each, it checks whether the place still looks as it did for the approval.
3. Hashi applies it, notes that it is already done, or refuses it.
4. Hashi skips a change whose precondition was refused, failed or dropped.
5. Hashi shows the summary: applied, already done, refused, skipped.
6. User decides each refusal in the Instruction Fixer, or leaves it for later.

**Business Rules:**
- Rule 1: The comparison is with the state the approval was based on, as recorded in the set.
- Rule 2: A place that already looks as proposed counts as done, not as a collision. This is checked before the comparison.
- Rule 3: A change depends on another only when it would be wrong without it: deleting a source on carrying over its content; a MOC entry, or a change inside a moved note, on that note being in place.
- Rule 4: What an earlier change of the same set did is not a user edit. An edit that lands on the same note while Hashi is carrying out a change is taken for the set's own (accepted residual, recorded in Kokoro ADR-038).
- Rule 5: A refusal writes nothing to the place concerned, not even in part.
- Rule 6: When in doubt, Hashi refuses. A needless question costs less than a lost edit.
- Rule 7: A dropped change is never attempted again and never satisfies a dependency.
- Rule 8: A place that does not exist when the run starts, and that the set itself creates, is first checked right after the change that creates it.

**Edge Cases:**
- The user reverts their edit before applying → Expected: applied, as unchanged.
- The user entered exactly the proposed value → Expected: counted as done.
- The line, block, tracker or heading anchor is gone → Expected: failed as today, nothing written elsewhere, no "Apply anyway".
- Obsidian rewrote a link in a line because another note was renamed outside the set → Expected: refused; the user sees both versions and decides.
- Obsidian's link update writes `[[folder/New|Old]]` where `[[Old]]` stood, because of a rename by the set → Expected: not a collision.
- A formatting plugin changed a review block → Expected: refused. For a source, trailing spaces and blank lines at the ends do not count.
- A heading with non-ASCII letters, such as "Straße", in another capitalisation → Expected: matched as the same heading.
- A hook script edits a guarded note during the run → Expected: counted as the user's edit.
- A set's change depends on a change that runs later in Hashi's order → Expected: refused as an invalid set, not applied unchecked.

## Success Metrics

### Key Performance Indicators

- **Adoption:** Every guarded change of a version 5 set is checked (100 %, by test). There is nothing to switch on.
- **Engagement:** Every refusal in the live walk is decided in the Instruction Fixer without a new Tomo run.
- **Quality:**
  - 0 user edits overwritten or deleted across the tests for the four guarded kinds and the live walk.
  - 0 needless refusals in the live walk when no note was edited.
  - 0 values or note text in messages and logs, by test.
  - All shared test vectors from Tomo pass in Hashi's suite.
- **Business Impact:** After the release, none of Hashi's sixteen kinds of change overwrites or deletes a user's edit unnoticed.

### Tracking Requirements

MiYo has no telemetry (constitution L1). Every metric comes from tests, or from Hashi's run log and the session transcript of a live walk.

| Event | Properties | Purpose |
|-------|------------|---------|
| Change applied, already done, refused or skipped | kind, note, field | Quality: edits kept, no needless refusals; tests and run log |
| Refusal decided | applied anyway or dropped | Engagement: decided without a Tomo run; live walk |
| Set refused as a whole | reason | Change-over works; tests |
| Shared vector run | pass count per file | Quality: both sides compute alike; test suite |

---

## Constraints and Assumptions

### Constraints

- Hashi makes every change; Tomo only writes to the inbox.
- Version 5 of the instruction format and version 4 of the suggestions format are extended in place, a one-off decided by the owner on 2026-12-27 and recorded in Kokoro ADR-038.
- Release order: Hashi sends the format text to Tomo first, then releases; Tomo merges after the release. Between the two updates, new sets with guarded changes are refused by an old Hashi.
- Constitution L2: messages and logs carry metadata only. The existing frontmatter check puts values into its message today; that is removed.
- Obsidian offers no single step that reads and deletes a file, so a source can change between Hashi's check and the deletion. The gap is kept as short as possible and documented.
- The work builds on PR #234 (exact tracker lines, Windows line endings), which must be merged first.
- Hashi is desktop-only.

### Assumptions

- Tomo records in the set what the user's approval was based on, as spec 052 defines.
- Obsidian finishes rewriting links before a rename completes (measured by Tomo on Obsidian 1.15.0).
- The owner applies waiting sets before updating.

## Risks and Mitigations

| Risk | Impact | Likelihood | Mitigation |
|------|--------|------------|------------|
| Needless refusals make the user ignore them | Medium | Medium | F1-AC5, F3-AC3, F4-AC3, F4-AC4, F5-AC7, F5-AC8; 0 needless refusals as a KPI |
| Tomo and Hashi read a line, value or text differently, so every check fails | High | Medium | Shared test vectors run in Hashi's suite |
| A change made by the set itself is taken for a user edit | High | Medium | F5-AC7, F5-AC8; live walk with a rename |
| A user edit during a change is taken for the set's own | Medium | Low | Accepted residual, documented (Rule 4) |
| "Apply anyway" overwrites a newer edit | High | Low | F6-AC4 |
| The clean-up deletes a source whose deletion was refused | High | Medium | F4-AC6 |
| Waiting sets become unusable with the update | Medium | Low | F7-AC1, F7-AC4 |
| Values reach a log | High | Low | F6-AC7 with a privacy test |
| The decision UI grows beyond this spec | Medium | Medium | Exactly two decisions per refusal; bulk decisions stay a Could Have |

## Open Questions

- [x] Scope of this spec: everything Hashi does for 052, Instruction Fixer and Suggestions Editor included (owner, 2026-12-27).
- [x] Is a refusal a new outcome? No: it is a failed change with a fixed reason; "dropped" is the user's decision, written into the set (contract, 2026-12-27).
- [x] For Tomo, sent with the format text: does the "no such line yet" check (F1-AC3) look at the whole note, callouts and frontmatter included, the way the line itself is found? Yes (Tomo, 2026-12-28).
- [x] For Tomo: when Hashi records a new expectation (F5-AC7, F6-AC3), it replaces the one in the set. Is that acceptable for Tomo's tools? Yes (Tomo, 2026-12-28).
- [x] For Tomo: is the Markdown condition for source deletions case-sensitive (`.md` only)? No: it ignores case, `.MD` is a note too (Tomo, 2026-12-28; owner accepted).

None of these blocks the design; the SDD takes the stricter reading and the format text states it.

---

## Supporting Research

### Competitive Analysis

Tools that edit shared text solve this in two ways. Version control merges both edits and stops at a real conflict. Web forms check whether a record changed since it was opened and refuse to save. Tomo spec 052 takes the second way per change, and adds the side-by-side view for the user's decision; this spec carries it out in Hashi. Automatic merging is left out: a wrong merge in a note would go unnoticed.

### User Research

The owner's decisions of 2026-12-27 in Tomo spec 052 and this spec's README. Three read-only research reports of the same day: the settled contract, a map of Hashi's code, and Hashi's UI surfaces. Tomo's shared test vectors (`tests/fixtures/052-guard-vectors/`) define how both sides read lines, values and texts. No other users are known.

### Market Data

Not applicable: Tomo and Hashi are personal tools with one known user.
