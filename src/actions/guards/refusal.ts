/**
 * The refusal reason text and its way back to a typed marker.
 *
 * Why it exists: a guard refusal stays a `failed` outcome (spec 009 ADR-2), so
 * the run log and the wire carry it only as its reason. The builder and the
 * parser live together here so the text cannot drift from the predicate the
 * Instruction Fixer uses to offer "Apply anyway" (F6-AC8). The text names the
 * kind, the field and the note path and nothing else: no value, no note text
 * (F6-AC7).
 */

import type { Refusal } from "../../executor/state.js";
import type { ActionKind } from "../../schema/types.js";

/** Every guard field a kind can be refused on. */
const GUARDED_FIELDS = {
	add_relationship: ["expected_line"],
	update_tracker: ["expected_value"],
	replace_between_markers: ["expected_block_sha256"],
	replace_section: ["expected_section_sha256"],
	delete_source: ["expected_body_sha256"],
	insert_under_marker: ["expected_absent_marker"],
	edit_frontmatter: ["expected", "expected_absent"],
} as const satisfies Partial<Record<ActionKind, readonly string[]>>;

export type GuardedKind = keyof typeof GUARDED_FIELDS;
export type GuardField<K extends GuardedKind = GuardedKind> = (typeof GUARDED_FIELDS)[K][number];

const SUFFIX = " changed since Tomo read it — decide in the Instruction Fixer";

// Kind and field are single tokens, and the suffix is anchored at the end, so
// the path is whatever lies between, even when it repeats the fixed words.
const REFUSAL = new RegExp(`^([a-z_]+) refused: ([a-z0-9_]+) in ([^\\n]+)${SUFFIX}$`);

export function refusalReason<K extends GuardedKind>(kind: K, field: GuardField<K>, path: string): string {
	return `${kind} refused: ${field} in ${path}${SUFFIX}`;
}

/** The marker of a refusal reason, or `null` for any other failure text. */
export function parseRefusalReason(reason: string): Refusal | null {
	const match = REFUSAL.exec(reason);
	if (match === null) return null;
	const [, kind, field, path] = match;
	if (kind === undefined || field === undefined || path === undefined) return null;
	if (!Object.prototype.hasOwnProperty.call(GUARDED_FIELDS, kind)) return null;
	const fields: readonly string[] = GUARDED_FIELDS[kind as GuardedKind];
	return fields.includes(field) ? { field, path } : null;
}
