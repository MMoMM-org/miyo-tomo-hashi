/**
 * Hand-aligned TypeScript types for the vendored Tomo instruction-set schema.
 *
 * Source of truth: src/schema/instructions.schema.json (ADR-2)
 * Deviation note: schema_version is typed as "2" (string literal), not 2 (number).
 *   The schema declares {"const": "2"} — a string. SDD code excerpt was incorrect.
 *   Bumped "1" → "2" for spec 027 ADR-3 hard cutover (move_note.origin_inbox_item
 *   → source_inbox_item rename); a v1 instruction set now fails closed.
 * Deviation note: Action discriminant field is `action` (matching schema $defs),
 *   not `kind`. Plan task wording "narrows on `kind`" was loose phrasing.
 *
 * No json-schema-to-ts — hand-written per ADR-1 v2. (ADR-1 revised 2026-04-25)
 */

// ---------------------------------------------------------------------------
// Action variant interfaces — all discriminated by field `action`
// ---------------------------------------------------------------------------

interface ActionBase {
	readonly id: string;
	readonly applied?: boolean;
	/**
	 * Written by Hashi only, when the user drops a change Hashi refused
	 * (spec 009): never attempted again, dependents withheld. Only `true` is
	 * ever stored, and never together with `applied: true` (schema rule).
	 */
	readonly dropped?: true;
}

export interface CreateMocAction extends ActionBase {
	readonly action: "create_moc";
	readonly source: string;
	readonly destination: string;
	readonly title: string;
	readonly rendered_file?: string;
	readonly parent_moc?: string | null;
	readonly template?: string | null;
	readonly tags?: string[];
	readonly supporting_items?: string | string[] | null;
}

/**
 * move_asset — relocate an attachment (image, PDF, audio, …) inside the vault.
 *
 * Deliberately the minimal field set. `move_note`'s note-shaped extras
 * (`title`, `parent_mocs`, `tags`, `source_inbox_item`) carry no meaning for a
 * binary, and `source_inbox_item` is never read by Hashi on any kind — the
 * paired `delete_source` is the operational cleanup signal. Embeds follow the
 * move on their own: the adapter's `rename` goes through
 * `fileManager.renameFile`, which rewrites references.
 *
 * Strict partition with `move_note`: this kind rejects note paths
 * (`.md`, `.canvas`, `.base`) exactly as `move_note` rejects attachments, so a
 * producer routing a file to the wrong kind fails loudly in either direction.
 */
export interface MoveAssetAction extends ActionBase {
	readonly action: "move_asset";
	readonly source: string;
	readonly destination: string;
}

export interface MoveNoteAction extends ActionBase {
	readonly action: "move_note";
	readonly source: string;
	readonly destination: string;
	readonly title: string;
	readonly rendered_file?: string;
	readonly source_inbox_item?: string | null;
	readonly parent_mocs?: string[];
	readonly tags?: string[];
}

/**
 * Anchor — where in a target MOC to find the insertion point for a
 * `link_to_moc`. Four types:
 *   - `callout`: match the callout opening line (e.g., `[!blocks] Key Concepts`).
 *   - `heading`: match heading text without `#` prefix (any heading level).
 *   - `line`: match a body line by literal content (substring/exact).
 *   - `block`: match N consecutive lines (the `value`'s `\n`-joined lines),
 *     each exact after trimming trailing whitespace. Unique multi-row markers
 *     (e.g. a table's header + separator rows together) that a single-line
 *     `line` anchor cannot express; resolves above (`before`) / below (`after`)
 *     the matched block. `inside` is unsupported for `block`.
 *
 * `value` is `null` only at emission time when the renderer cannot resolve
 * a concrete value yet — Hashi receiving null is a runtime fail.
 */
export interface Anchor {
	readonly type: "callout" | "heading" | "line" | "block";
	readonly value: string | null;
}

export interface LinkToMocAction extends ActionBase {
	readonly action: "link_to_moc";
	readonly target_moc: string;
	/**
	 * Text to insert. MAY contain embedded `\n` — every line is written as a
	 * block (blank lines preserved). Verbatim for `before`/`after`; each line
	 * gets a `> ` prefix for `inside` (callout body).
	 */
	readonly line_to_add: string;
	readonly anchor: Anchor;
	/**
	 * Where to write relative to the anchor:
	 *   - `inside` (callout-only): as the last line(s) of the callout body.
	 *   - `before`: immediately before the anchor's first line.
	 *   - `after`:  immediately after the anchor's terminal line.
	 */
	readonly placement: "inside" | "before" | "after";
	readonly target_moc_path?: string | null;
	readonly source_note_title?: string | null;
	/** Heading (text without `#`) to create or extend with this entry (spec 009). */
	readonly new_section?: string;
	/** Action ids this action must not outlive (spec 009); AND semantics. */
	readonly depends_on?: readonly string[];
}

/**
 * InsertUnderMarkerAction — insert a multi-line block beneath a marker in an
 * ARBITRARY vault note. Generalises `link_to_moc`'s insert primitive: the only
 * deltas are `target_path` (any note, not a MOC stem) and `content` (multi-line,
 * not a single bullet). Reuses the same `Anchor` + `placement` semantics.
 *
 * Placement × marker type (see anchorResolver / sectionLocator):
 *   - `inside` + callout → appended to callout body (`> ` per line).
 *   - `inside` + heading → appended at the end of the heading's section
 *     (above the next heading of same-or-higher level, or EOF), verbatim.
 *   - `inside` + line   → unsupported (handler fails gracefully).
 *   - `before`/`after`  → verbatim, relative to the marker, any marker type.
 */
export interface InsertUnderMarkerAction extends ActionBase {
	readonly action: "insert_under_marker";
	readonly target_path: string;
	readonly anchor: Anchor;
	readonly placement: "inside" | "before" | "after";
	readonly content: string;
	/** A marker line that must not exist anywhere in the note (spec 009). Never empty (schema). */
	readonly expected_absent_marker?: string;
	/** Action ids this action must not outlive (spec 009); AND semantics. */
	readonly depends_on?: readonly string[];
}

/**
 * ReplaceSectionAction — OVERWRITE the body of a heading section in an arbitrary
 * vault note. Symmetric with `insert_under_marker`, but it writes over the
 * section instead of appending to it: it intentionally breaks the "append, never
 * replace" invariant, which is why it is its own opt-in action kind rather than a
 * mode on an insert.
 *
 * Heading-scoped for v1: the `anchor` must be a `heading`. The replaced range is
 * the section body — the line after the heading down to the next heading of
 * same-or-higher level, or EOF (the same range `insert_under_marker`'s
 * `inside`-on-heading computes). The heading line itself is preserved.
 *
 * Modify-only, never create. Missing target / null value / non-heading anchor /
 * anchor-not-found → graceful failure, never a blind write. [ref: Tomo handoff
 * 2026-06-25 block-anchor-and-replace-section; #68 race discipline]
 */
export interface ReplaceSectionAction extends ActionBase {
	readonly action: "replace_section";
	readonly target_path: string;
	readonly anchor: Anchor;
	readonly content: string;
	/**
	 * SHA-256 (lowercase hex) of the section body Tomo read. Required from
	 * schema_version 5 (Tomo spec 051); absent on v3/v4 sets. When present the
	 * handler refuses to replace a section that changed since.
	 */
	readonly expected_section_sha256?: string;
}

/**
 * ReplaceBetweenMarkersAction — replace ONLY the lines strictly between a
 * start-marker line and its end-marker line in an existing note. The marker
 * lines and every line outside them stay byte-identical, which is what lets
 * Tomo's `/review` re-run refresh its own block inside a section the user also
 * writes in (`replace_section` would discard the user's text).
 *
 * Marker lines are whole, unfenced, column-0 lines (`trimEnd() === marker`).
 * The optional `scope` only ever turns an apply into a failure. Markers are
 * resolved inside `vault.process` on the current content. Modify-only.
 * [ref: Tomo handoff 2026-11-14 replace-between-markers; #179]
 */
export interface ReplaceBetweenMarkersAction extends ActionBase {
	readonly action: "replace_between_markers";
	readonly target_path: string;
	readonly start_marker: string;
	readonly end_marker: string;
	readonly scope?: { readonly heading: string; readonly level: number };
	readonly content: string;
	/**
	 * SHA-256 (lowercase hex) of the canonical block Tomo read between the
	 * markers. Required from schema_version 5 (Tomo spec 052); absent on v4.
	 */
	readonly expected_block_sha256?: string;
}

export interface AddRelationshipAction extends ActionBase {
	readonly action: "add_relationship";
	readonly target_moc_path: string;
	/** What the line to replace starts with, e.g. `up::`. Never empty (schema). */
	readonly marker: string;
	readonly line: string;
	readonly target_moc?: string | null;
	readonly source_note_title?: string | null;
	/**
	 * The marker line Tomo read: without callout prefix and bullet,
	 * right-trimmed, marker included. Required from schema_version 5 (Tomo
	 * spec 052); absent on v3/v4 sets.
	 */
	readonly expected_line?: string;
	/** Action ids this action must not outlive (spec 009); AND semantics. */
	readonly depends_on?: readonly string[];
}

/**
 * EditNoteTextAction — literal find-and-replace inside a note's BODY (never
 * frontmatter). Introduced by Tomo spec 030 (garden-audit) / ADR-3 to repoint
 * or remove dead `[[wikilinks]]` and strip broken inline `up::` lines.
 *
 * `match` is a literal substring (not regex/glob); `replace: ""` deletes it
 * (whole-line matches collapse the empty line). `occurrence` defaults to
 * "first". Match-not-found is a no-op success, not a failure.
 * [ref: Tomo handoff 2026-07-21 garden-audit-edit-note-text]
 */
export interface EditNoteTextAction extends ActionBase {
	readonly action: "edit_note_text";
	readonly path: string;
	readonly match: string;
	readonly replace: string;
	readonly occurrence?: "first" | "all";
}

/**
 * RemoveUpLinkAction — remove ONE link from a note's `up::` line, preserving
 * the field itself. Introduced by garden-audit's `broken_up` cleanup
 * (user decision 2026-07-23): the earlier whole-line `edit_note_text`
 * construction silently no-oped on multi-link `up::` lines, since it could
 * only match/replace the WHOLE line verbatim.
 *
 * Hashi locates the `up::` line with the same marker/callout/bullet locator
 * `add_relationship` uses, then removes the `[[link]]` occurrence on that
 * line including a dangling separator (whitespace-tolerant around commas).
 * When the removed link was the only one, the line becomes an empty
 * `up::` — the field is NEVER deleted (it is a required structural field;
 * an emptied `up::` correctly resurfaces the note as unparented next scan).
 *
 * [ref: Tomo hashi-instructions.schema.json (feat/garden-audit-brainstorm);
 * tomo-to-hashi handoff 2026-07-23 remove_up_link]
 */
/**
 * edit_frontmatter — set or remove a YAML property on a note.
 *
 * The only kind that touches frontmatter. It works on the PARSED value via
 * `VaultFS.processFrontMatter`, never on YAML text: literal string surgery on a
 * parsed format is how documents get corrupted, which is exactly why
 * `edit_note_text` freezes the block instead of trying.
 *
 * `operation: "set"` covers both editing and adding — writing an absent key
 * creates it; the two differ only in what `expected` says.
 *
 * The expectation is REQUIRED and compared deep-equal against the current
 * value. A mismatch fails the action and writes nothing, so a vault that moved
 * between report and apply is never silently clobbered — optimistic locking,
 * and the repair path is the Instruction Fixer.
 *
 * It is stated one of two ways, exactly one of which must be present:
 *   - `expected: <value>` — the property must hold this, deep-equal. A literal
 *     `null` is a real value here and means "the property holds a YAML null".
 *   - `expected_absent: true` — the property must not exist. This is how an add
 *     is expressed.
 *
 * The pair replaced an earlier `expected: null` overload that conflated "absent"
 * with "holds null" (Tomo, 2026-09-01: "the ambiguity is the kind that gets
 * discovered at apply time"). Supplying both is a schema error rather than a
 * precedence rule — two different statements about one key have no honest
 * winner.
 */
export interface EditFrontmatterAction extends ActionBase {
	readonly action: "edit_frontmatter";
	readonly path: string;
	readonly property: string;
	readonly operation: "set" | "remove";
	/** Required when operation === "set" (enforced by the schema's allOf). */
	readonly value?: unknown;
	/** Present unless `expected_absent` is — the schema enforces exactly one. */
	readonly expected?: unknown;
	/** `true` = the property must not exist. Never `false`; omit it instead. */
	readonly expected_absent?: true;
	/** Action ids this action must not outlive (spec 009); AND semantics. */
	readonly depends_on?: readonly string[];
}

export interface RemoveUpLinkAction extends ActionBase {
	readonly action: "remove_up_link";
	readonly path: string;
	readonly link: string;
}

/**
 * ResolveDeadLinkAction — resolve a dead wikilink in a note BODY, alias-aware
 * (unlink or repoint). Supersedes `edit_note_text` for dead_link fixes: that
 * literal construction silently no-oped on ALIASED links, since it could
 * only match/replace the whole `[[…]]` text verbatim. Tomo cannot build
 * these edits as literal strings itself — it never sees the note body or
 * its display text — so the resolution is delegated to Hashi, which locates
 * every occurrence of `target` across all wikilink forms (bare, aliased,
 * embed) and unlinks (`replace: ""`, keeping display text) or repoints
 * (`replace: "[[New]]"`, preserving display) every one.
 *
 * [ref: Tomo commit 4251618; src/actions/resolveDeadLink.ts]
 */
export interface ResolveDeadLinkAction extends ActionBase {
	readonly action: "resolve_dead_link";
	readonly path: string;
	readonly target: string;
	readonly replace: string;
}

export interface UpdateTrackerAction extends ActionBase {
	readonly action: "update_tracker";
	readonly daily_note_path: string;
	readonly date: string;
	readonly field: string;
	readonly value: string | number | boolean;
	readonly syntax: "inline_field" | "callout_body" | "checkbox";
	readonly section?: string | null;
	readonly source_stem?: string | null;
	readonly reason?: string | null;
	/**
	 * The trimmed value Tomo read, `""` = none. Required from schema_version 5
	 * unless `syntax` is `checkbox` (Tomo spec 052); absent on v3/v4 sets.
	 */
	readonly expected_value?: string;
}

export interface UpdateLogEntryAction extends ActionBase {
	readonly action: "update_log_entry";
	readonly daily_note_path: string;
	readonly date: string;
	readonly section: string;
	readonly position: "after_last_line" | "before_first_line" | "at_time";
	readonly content: string;
	readonly heading_level?: number;
	readonly time?: string | null;
	readonly source_stem?: string | null;
	readonly reason?: string | null;
}

export interface UpdateLogLinkAction extends ActionBase {
	readonly action: "update_log_link";
	readonly daily_note_path: string;
	readonly date: string;
	readonly section: string;
	readonly position: "after_last_line" | "before_first_line" | "at_time";
	readonly target_stem: string;
	readonly heading_level?: number;
	readonly time?: string | null;
	readonly reason?: string | null;
}

export interface DeleteSourceAction extends ActionBase {
	readonly action: "delete_source";
	readonly source_path: string;
	readonly reason: string;
	/**
	 * Action ids this delete must not outlive (wire v3, Tomo spec 036 F5).
	 * AND semantics: the delete is withheld unless every id here is satisfied.
	 *
	 * The ids are NOT always moves — they name whichever actions captured this
	 * source's content: `move_note` for a filed atomic,
	 * `update_tracker`/`update_log_entry`/`update_log_link` for a daily-only
	 * origin, `insert_under_marker` for a tag-handler consolidation. An
	 * implementation that assumes "every id is a move" mishandles the
	 * daily-only case — which is exactly the case where the note's content
	 * exists in no other file yet.
	 *
	 * Required, and `[]` is a positive assertion ("perform this delete, it has
	 * no partner") rather than a gap — an ABSENT field is rejected by the
	 * schema. Our 2026-09-09 handoff to Tomo, Q1.
	 */
	readonly depends_on: readonly string[];
	/**
	 * SHA-256 (lowercase hex) of the canonical body Tomo read. Required from
	 * schema_version 5 when `source_path` ends in `.md` in any case (Tomo
	 * spec 052); absent on v3/v4 sets and on other sources.
	 */
	readonly expected_body_sha256?: string;
}

export interface SkipAction extends ActionBase {
	readonly action: "skip";
	readonly source_path: string | null;
	readonly reason?: string | null;
}

// ---------------------------------------------------------------------------
// Action — discriminated union over `action` field
// ---------------------------------------------------------------------------

export type Action =
	| CreateMocAction
	| MoveNoteAction
	| MoveAssetAction
	| LinkToMocAction
	| InsertUnderMarkerAction
	| ReplaceSectionAction
	| ReplaceBetweenMarkersAction
	| AddRelationshipAction
	| EditNoteTextAction
	| EditFrontmatterAction
	| RemoveUpLinkAction
	| ResolveDeadLinkAction
	| UpdateTrackerAction
	| UpdateLogEntryAction
	| UpdateLogLinkAction
	| DeleteSourceAction
	| SkipAction;

// ---------------------------------------------------------------------------
// ActionKind — derived from Action["action"] so it cannot drift out of sync
// when a variant is added or removed.
// ---------------------------------------------------------------------------

export type ActionKind = Action["action"];

// ---------------------------------------------------------------------------
// Tomo provenance block — lifecycle/coverage metadata mirroring the .md
// frontmatter. Tomo-owned; Hashi ignores it for execution (it only runs
// `actions`). Permissive by contract so Tomo can evolve it without a
// coordinated round-trip (tomo-to-hashi handoff 2026-06-20, miyo-tomo#74).
// ---------------------------------------------------------------------------

export interface TomoSource {
	readonly path?: string;
	readonly checksum?: string;
	readonly [key: string]: unknown;
}

export interface TomoBlock {
	readonly doc_type?: string;
	readonly state?: string;
	readonly run_id?: string | null;
	readonly updated_at?: string;
	readonly sources?: readonly TomoSource[];
	readonly [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// InstructionSet — top-level schema shape
// ---------------------------------------------------------------------------

export interface InstructionSet {
	readonly schema_version: "3" | "4" | "5";
	readonly type: "tomo-instructions";
	readonly generated: string;
	readonly profile: string | null;
	readonly source_suggestions?: string | null;
	readonly tomo_version?: string | null;
	readonly action_count?: number;
	readonly md_peer?: string;
	readonly tomo?: TomoBlock;
	readonly actions: readonly Action[];
}
