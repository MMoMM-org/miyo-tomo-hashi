/**
 * The order Hashi runs action kinds in, and the id order within one kind.
 *
 * It lives beside the schema rather than in the planner because two callers
 * must agree on it exactly: the planner, which runs actions in this order, and
 * the schema gate, which refuses a `depends_on` that names an action running
 * later (spec 009, SDD ADR-1). A second copy would let the gate accept a set
 * the planner then runs in the wrong order.
 */

import type { ActionKind } from "./types.js";

// Canonical action order (PRD F4). add_relationship runs after link_to_moc
// since both modify the same MOC and relationships are typically navigation
// links on the just-linked MOC. insert_under_marker sits beside link_to_moc as
// the second insert primitive (arbitrary-note inserts; no dependency on
// create_moc). replace_section follows insert_under_marker as the
// section-overwrite sibling.
// Garden-audit link-edit actions (edit_note_text, remove_up_link,
// resolve_dead_link) run before add_relationship, allowing structured link
// updates before navigation.
// move_asset sits beside move_note: both are pure relocations with no
// dependents, and grouping them keeps the run log readable.
// Update kinds and source cleanup follow.
export const KIND_ORDER: readonly ActionKind[] = [
	"create_moc",
	"move_note",
	"move_asset",
	"link_to_moc",
	"insert_under_marker",
	"replace_section",
	"replace_between_markers",
	"edit_note_text",
	"edit_frontmatter",
	"remove_up_link",
	"resolve_dead_link",
	"add_relationship",
	"update_tracker",
	"update_log_entry",
	"update_log_link",
	"delete_source",
	"skip",
];

/** Compare two I## identifiers numerically (I01 < I02 < I10). */
export function compareId(a: string, b: string): number {
	const numA = parseInt(a.replace(/^I/, ""), 10);
	const numB = parseInt(b.replace(/^I/, ""), 10);
	if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
	return a.localeCompare(b);
}
