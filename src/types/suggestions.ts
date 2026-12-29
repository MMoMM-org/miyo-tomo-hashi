/**
 * Hand-aligned TypeScript types for the vendored suggestions wire schema
 * (src/schema/suggestions-wire.schema.json, ADR-026 / spec-004 SDD §5).
 *
 * Wire-vs-model naming decision (T1.1): these interfaces mirror the wire
 * JSON field-for-field, including its snake_case keys — they are NOT the
 * SDD §5 camelCase `EditModel`. This matches the existing precedent in
 * src/schema/types.ts (the executor's InstructionSet types), which also
 * stays wire-shaped rather than translating field names. Reasons:
 *   1. It lets the ajv version gate (src/schema/suggestions-validator.ts)
 *      validate raw parsed JSON directly against these types with no
 *      intermediate mapping step.
 *   2. It keeps a single wire<->model translation seam: the T1.2 adapter
 *      owns turning `SuggestionsWire` into the SDD §5 camelCase `EditModel`
 *      (and back), so this file never has to reconcile two naming
 *      conventions at once.
 * The top-level SDD interface groups schema/generated/run_id/... under a
 * nested `meta` object; the wire schema itself is flat at the root, so
 * `SuggestionsWire` is flat here too — `meta` is an adapter-side grouping,
 * not a wire concept.
 *
 * No json-schema-to-ts — hand-written, matching src/schema/types.ts's
 * convention (ADR-1 v2 precedent carried over from the instruction-set
 * schema).
 */

// ---------------------------------------------------------------------------
// Anchor — placement of a candidate MOC link (spec 022/023 shape, reused
// here verbatim per the wire schema's `candidate_mocs[].anchor`).
// ---------------------------------------------------------------------------

export interface AnchorWire {
	readonly type: "heading" | "callout" | "line";
	readonly value?: string | null;
	readonly placement: "before" | "after" | "inside";
	readonly new_section?: string | null;
	readonly alt_headings?: readonly string[];
	/** Read-only advisory — lives on the anchor per schema, not the candidate. */
	readonly fit_confidence?: number | null;
}

// ---------------------------------------------------------------------------
// Suggestion — one atomic-note suggestion (S## id).
// ---------------------------------------------------------------------------

export interface CandidateMocWire {
	/** Read-only key — vault-relative MOC path. */
	readonly path: string;
	/** Editable — true ⇒ link this MOC. */
	readonly selected: boolean;
	/** Read-only; defaults to "tomo" when absent. */
	readonly source?: "tomo" | "user";
	/** Editable via the anchor picker; null when no anchor was resolved. */
	readonly anchor?: AnchorWire | null;
}

export interface SuggestionWire {
	/** Read-only — stable S## id. */
	readonly id: string;
	/** Read-only — source note stem. */
	readonly stem: string;
	/**
	 * Read-only — vault-relative path of the source note, verbatim (Tomo
	 * spec 034). Unique across inbox subfolders where `stem` is not, so it
	 * is the key any same-stem disambiguation should join on. Required, as
	 * in Tomo's own schema: the two sides pin ONE wire, and a run without it
	 * is a Tomo older than this Hashi — which must fail loud, not half-open.
	 */
	readonly item_key: string;
	/**
	 * Read-only passthrough — vault-relative paths of files the source note
	 * embeds (Tomo spec 031). The editor never edits these; they only have
	 * to survive the save round-trip. Required since wire v3 (Tomo spec 038):
	 * it is the join that names the owning notes of an
	 * `attachment_conflicts[]` entry, so "absent" no longer has to be read as
	 * "none".
	 */
	readonly attachments: readonly string[];
	/** Editable — the note name; the filename derives from it. */
	readonly title: string;
	/**
	 * Read-only — one-sentence gist of the note's content (analyst-authored,
	 * display only). Lets the editor show what the note is about without
	 * opening it. Null/absent on legacy items (pre-summary runs).
	 */
	readonly summary?: string | null;
	/** Editable — template wikilink target. */
	readonly template: string;
	/** Editable — destination folder. */
	readonly location: string;
	/** Editable — tags to add. */
	readonly tags: readonly string[];
	/** Read-only — audio peer basename, when the source is an audio+transcript pair. */
	readonly audio_peer?: string | null;
	/** Editable — create the note (approve) or not (skip). */
	readonly decision: "approve" | "skip";
	/** Editable — when approved, keep the origin inbox note instead of deleting it. */
	readonly keep_source: boolean;
	/** Editable — explicitly delete the origin. */
	readonly delete_source: boolean;
	/** Editable — promote a suppressed (sub-worthy) atomic. */
	readonly force_atomic: boolean;
	/** Read-only render hint — kept in the inbox as a light block. */
	readonly suppressed: boolean;
	/** Read-only — atomic-note worthiness 0..1. */
	readonly worthiness?: number | null;
	readonly candidate_mocs: readonly CandidateMocWire[];
}

// ---------------------------------------------------------------------------
// ProposedMoc — a new MOC proposal (M## id).
// ---------------------------------------------------------------------------

export interface ProposedMocWire {
	/** Read-only — stable M## id. */
	readonly id: string;
	/** Read-only. */
	readonly topic: string;
	/** Editable — rename here. */
	readonly name: string;
	/** Editable — reparent here (fuzzy). */
	readonly parent: string;
	/** Editable — merge/move member notes by S## id. */
	readonly member_ids: readonly string[];
	/** Editable. */
	readonly tags?: readonly string[];
	/** Read-only. */
	readonly reason?: string;
	/** Editable — create the MOC (approve) or not (skip); default skip. */
	readonly decision: "approve" | "skip";
}

// ---------------------------------------------------------------------------
// TagGroup — a tag-handler group approval toggle.
// ---------------------------------------------------------------------------

export interface TagGroupWire {
	readonly group_id: string;
	/** Editable — include this group's capture. */
	readonly approved: boolean;
	/** Editable — leave the captured inbox notes in place. */
	readonly keep_source: boolean;
	/** Read-only display — the tag-handler that claimed the items. */
	readonly handler?: string;
	/** Read-only display — the note the capture is written to. */
	readonly target_path?: string | null;
	/** Read-only display — the anchor/marker in the target note. */
	readonly marker?: string;
	/** Read-only display — the inbox notes captured into this group. */
	readonly source_paths?: readonly string[];
	/** Read-only display — the composed block that will be inserted. */
	readonly preview?: string;
}

// ---------------------------------------------------------------------------
// Daily updates — full ADR-026 mirror (SDD §6), schema-pinned (not opaque).
// ---------------------------------------------------------------------------

export interface DailyTrackerWire {
	readonly field: string;
	readonly value: string;
	/**
	 * Read-only — the tracker's value in the daily note when Tomo proposed
	 * the update (spec 009). `""` = no value, `null` = unknown, absent = a
	 * document from before the field existed.
	 */
	readonly current_value?: string | null;
	readonly reason: string;
	readonly source_stem: string;
	/**
	 * Read-only — vault-relative path of the source note this entry came from
	 * (Tomo spec 035 F9). Required on all three daily buckets: `source_stem`
	 * is display text and collides across inbox subfolders, so this is the
	 * only unambiguous join back to the originating note.
	 */
	readonly source_item_key: string;
	/** Editable — accept toggle. */
	readonly accepted: boolean;
}

export interface DailyLogEntryWire {
	/** Editable — HH:MM, only meaningful when position == "at_time"; null otherwise. */
	readonly time: string | null;
	/** Editable — placement in the daily log. */
	readonly position: "at_time" | "after_last_line" | "before_first_line";
	/** Editable — the log-entry text. */
	readonly content: string;
	readonly reason: string;
	readonly source_stem: string;
	/**
	 * Read-only — vault-relative path of the source note this entry came from
	 * (Tomo spec 035 F9). Required on all three daily buckets: `source_stem`
	 * is display text and collides across inbox subfolders, so this is the
	 * only unambiguous join back to the originating note.
	 */
	readonly source_item_key: string;
	/** Editable — accept toggle. */
	readonly accepted: boolean;
	/** Editable — kept in sync per source-stem with suggestions[].force_atomic. */
	readonly force_atomic_note: boolean;
}

export interface DailyLogLinkWire {
	/** Read-only — the atomic note the log links to. */
	readonly target_stem: string;
	readonly time: string | null;
	readonly position: "at_time" | "after_last_line" | "before_first_line";
	readonly reason: string;
	/**
	 * Read-only — vault-relative path of the source note this link came from
	 * (Tomo spec 035 F9). `target_stem` names the atomic the link points TO;
	 * before this field the wire carried NO way to reach the note it came
	 * FROM — not ambiguously, but not at all.
	 */
	readonly source_item_key: string;
	/** Editable — accept toggle. */
	readonly accepted: boolean;
}

export interface DailyUpdateWire {
	/** Read-only — daily-note date stem (e.g. 2026-07-06). */
	readonly date: string;
	readonly trackers: readonly DailyTrackerWire[];
	readonly log_entries: readonly DailyLogEntryWire[];
	readonly log_links: readonly DailyLogLinkWire[];
}

// ---------------------------------------------------------------------------
// AttachmentConflictWire — an occupied asset destination (Tomo spec 037/038).
// ---------------------------------------------------------------------------

export type AttachmentConflictRemedy = "rename" | "keep_in_inbox" | "ignore";

/**
 * One entry per colliding attachment, however many notes embed it — keyed by
 * `source`, not `item_key`. The owning notes are not carried here; they are
 * the suggestions whose `attachments` list contains `source`.
 */
export interface AttachmentConflictWire {
	/** Read-only — the colliding attachment's source path; the join key. */
	readonly source: string;
	/** Read-only — the vault destination already occupied. */
	readonly destination: string;
	/**
	 * Read-only — whether source and destination are byte-identical. Null
	 * when Tomo could not compare: not evidence either way.
	 */
	readonly same_file: boolean | null;
	/** Editable — how to resolve the conflict. */
	readonly remedy: AttachmentConflictRemedy;
	/**
	 * Editable — the rename target's basename. Null when Pass 1 found no
	 * free name.
	 */
	readonly proposed_name: string | null;
	/**
	 * Editable — the vault-relative folder the renamed attachment moves to, no
	 * leading or trailing slash. Null means Tomo's configured asset folder (and
	 * is what we write when the owner picks that folder back). Read only when
	 * `remedy` is `rename`; kept when the owner switches away from it.
	 */
	readonly proposed_dir: string | null;
}

// ---------------------------------------------------------------------------
// SuggestionsWire — top-level schema shape (flat; see file header re: `meta`).
// ---------------------------------------------------------------------------

export interface SuggestionsWire {
	readonly schema_version: "4";
	readonly generated: string;
	readonly run_id: string;
	readonly profile: string;
	readonly source_items: number;
	/** `^sha256:[a-f0-9]{64}$` — canonical digest over the editable payload. */
	readonly emit_digest: string;
	readonly suggestions: readonly SuggestionWire[];
	readonly proposed_mocs: readonly ProposedMocWire[];
	readonly daily_updates: readonly DailyUpdateWire[];
	readonly tag_handler_groups: readonly TagGroupWire[];
	/**
	 * Edited on the suggestion cards' Attachments section (#141) through
	 * `transforms/attachmentConflict.ts`; read-only fields ride through verbatim.
	 */
	readonly attachment_conflicts: readonly AttachmentConflictWire[];
}

// ---------------------------------------------------------------------------
// SuggestionsValidationOutcome — returned by the schema validator (T1.1)
// ---------------------------------------------------------------------------

export type SuggestionsValidationOutcome =
	| { readonly ok: true; readonly data: SuggestionsWire }
	| { readonly ok: false; readonly message: string };

// ---------------------------------------------------------------------------
// EditModel — in-memory edit model the Suggestions Editor operates on.
// ---------------------------------------------------------------------------

/**
 * In-memory edit model. Wraps the whole wire document plus Hashi's own
 * `dirty` flag (SDD §4: dirty is UI state, NEVER serialized to the wire).
 * Wrapping the wire doc verbatim (rather than remapping to a camelCase
 * shape) is what makes ADR-S4 "own the whole document" free: the adapter
 * parses JSON straight into `doc` and writes `doc` straight back, so no
 * field can be dropped by a lossy remap. Supersedes SDD §5's illustrative
 * camelCase `EditModel`/nested-`meta` sketch (impl-wins-over-lagging-SDD).
 */
export interface EditModel {
	doc: SuggestionsWire; // the whole wire object, incl. read-only + passthrough fields
	dirty: boolean; // in-memory only; every mutating transform sets this true
}
