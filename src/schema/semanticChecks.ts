/**
 * Set-level checks the schema gate runs beside Ajv (spec 009, SDD ADR-1).
 *
 * Two reasons this is not left to the JSON Schema alone:
 *   - A v5 set built before the guard update lacks an expected_* field. Ajv
 *     reports that as `oneOf` noise; the user needs the cause and the remedy
 *     ("have Tomo rebuild it").
 *   - A `depends_on` naming an action that runs later cannot be expressed in
 *     JSON Schema: it needs Hashi's run order (KIND_ORDER).
 *
 * The required-field table below therefore exists twice, here and as the
 * schema's `if/then`. A test diffs the two.
 *
 * Every function takes the raw parsed JSON, because the rebuild message is
 * needed exactly when Ajv has refused the set. Messages carry positions,
 * kinds, field names and ids only, never note text or values.
 */

import { compareId, KIND_ORDER } from "./kindOrder.js";
import type { ActionKind } from "./types.js";

/** The schema_version from which the expected_* fields are required. */
const GUARDED_SCHEMA_VERSION = "5";

/**
 * One field a v5 action must carry. `unless` and `onlyWhen` mirror the
 * condition in the schema's `if`: a property that is absent never excludes
 * the action under `unless`, and never includes it under `onlyWhen`.
 */
export interface V5RequiredField {
	readonly kind: ActionKind;
	readonly field: string;
	/** Not required when this property has exactly this value. */
	readonly unless?: { readonly property: string; readonly equals: string };
	/** Required only when this property is present and matches the pattern. */
	readonly onlyWhen?: { readonly property: string; readonly pattern: string };
}

export const V5_REQUIRED_FIELDS: readonly V5RequiredField[] = [
	{ kind: "replace_section", field: "expected_section_sha256" },
	{ kind: "add_relationship", field: "expected_line" },
	{
		kind: "update_tracker",
		field: "expected_value",
		// A checkbox tracker has no value to compare.
		unless: { property: "syntax", equals: "checkbox" },
	},
	{ kind: "replace_between_markers", field: "expected_block_sha256" },
	{
		kind: "delete_source",
		field: "expected_body_sha256",
		// Only a note has a body to fingerprint; the extension is matched
		// case-insensitively, as the schema and isMarkdown do.
		onlyWhen: { property: "source_path", pattern: "\\.[mM][dD]$" },
	},
];

type RawAction = Record<string, unknown>;

function rawActions(raw: unknown): readonly unknown[] {
	if (raw === null || typeof raw !== "object") return [];
	const actions = (raw as { actions?: unknown }).actions;
	return Array.isArray(actions) ? (actions as unknown[]) : [];
}

function asAction(entry: unknown): RawAction | null {
	if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return null;
	return entry as RawAction;
}

function has(action: RawAction, property: string): boolean {
	return Object.prototype.hasOwnProperty.call(action, property);
}

function applies(requirement: V5RequiredField, action: RawAction): boolean {
	if (action["action"] !== requirement.kind) return false;
	const { unless, onlyWhen } = requirement;
	if (unless !== undefined && action[unless.property] === unless.equals) return false;
	if (onlyWhen !== undefined) {
		if (!has(action, onlyWhen.property)) return false;
		const value = action[onlyWhen.property];
		// JSON Schema `pattern` constrains strings only; any other type passes it.
		if (typeof value === "string" && !new RegExp(onlyWhen.pattern).test(value)) return false;
	}
	return true;
}

/**
 * The earliest v5 action that lacks a field the guard update made required,
 * as the rebuild message; null for a v3/v4 set or a complete v5 set.
 */
export function findMissingV5Field(raw: unknown): string | null {
	if ((raw as { schema_version?: unknown } | null)?.schema_version !== GUARDED_SCHEMA_VERSION) {
		return null;
	}
	const actions = rawActions(raw);
	for (let i = 0; i < actions.length; i++) {
		const action = asAction(actions[i]);
		if (action === null) continue;
		for (const requirement of V5_REQUIRED_FIELDS) {
			if (applies(requirement, action) && !has(action, requirement.field)) {
				return `/actions/${i}: ${requirement.kind} lacks ${requirement.field}. This set predates the guard update — have Tomo rebuild it`;
			}
		}
	}
	return null;
}

/**
 * The earliest action marked both dropped and applied, in any schema_version.
 * The two flags state opposite outcomes, so neither can be trusted.
 */
export function findDroppedAndApplied(raw: unknown): string | null {
	const actions = rawActions(raw);
	for (let i = 0; i < actions.length; i++) {
		const action = asAction(actions[i]);
		if (action !== null && action["dropped"] === true && action["applied"] === true) {
			return `/actions/${i}: ${label(action)} is marked both dropped and applied`;
		}
	}
	return null;
}

function label(action: RawAction): string {
	const id = action["id"];
	return typeof id === "string" ? id : "the action";
}

interface Slot {
	readonly kindIndex: number;
	readonly id: string;
}

/** Where the planner puts an action: by kind, then by id within the kind. */
function slotOf(action: RawAction): Slot | null {
	const id = action["id"];
	const kindIndex = KIND_ORDER.indexOf(action["action"] as ActionKind);
	if (typeof id !== "string" || kindIndex < 0) return null;
	return { kindIndex, id };
}

function runsLater(candidate: Slot, than: Slot): boolean {
	if (candidate.kindIndex !== than.kindIndex) return candidate.kindIndex > than.kindIndex;
	return compareId(candidate.id, than.id) > 0;
}

/**
 * The earliest `depends_on` entry naming an action of the same set that runs
 * later than its dependent. Such a dependency is never satisfied when the
 * dependent's turn comes, so the set is refused rather than run unchecked.
 *
 * An id that names no action of the set (dangling) is not this check's
 * business: the planner seeds it as unsatisfied, as before.
 */
export function findForwardDependency(raw: unknown): string | null {
	const actions = rawActions(raw);
	const slots = new Map<string, Slot>();
	for (const entry of actions) {
		const action = asAction(entry);
		const slot = action === null ? null : slotOf(action);
		if (slot !== null && !slots.has(slot.id)) slots.set(slot.id, slot);
	}

	for (let i = 0; i < actions.length; i++) {
		const action = asAction(actions[i]);
		const own = action === null ? null : slotOf(action);
		const declared = action?.["depends_on"];
		if (own === null || !Array.isArray(declared)) continue;
		for (const dependsOn of declared as unknown[]) {
			const target = typeof dependsOn === "string" ? slots.get(dependsOn) : undefined;
			if (target !== undefined && runsLater(target, own)) {
				return `/actions/${i}: ${own.id} depends on ${target.id}, which runs later`;
			}
		}
	}
	return null;
}

/**
 * Checks that give a readable cause when Ajv has refused the set, and that
 * must still hold when Ajv accepted it.
 */
export function findReadableSchemaCause(raw: unknown): string | null {
	return findMissingV5Field(raw) ?? findDroppedAndApplied(raw);
}

/** Every semantic check, for a set Ajv accepted. Null when the set is sound. */
export function findSemanticError(raw: unknown): string | null {
	return findReadableSchemaCause(raw) ?? findForwardDependency(raw);
}
