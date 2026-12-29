/**
 * Planner — source resolution, canonical order, applied filter, dependency graph.
 *
 * Responsibilities:
 *   - resolveSingle: resolve the _instructions.json for a "single-file" invocation
 *   - resolveBatch: list all _instructions.json in the configured inbox folder
 *   - computeRemaining: produce the merged execution list (ActionRecord[]) + dependency graph
 *
 * No import 'obsidian' — pure TypeScript on VaultFS port + schema types.
 *
 * [ref: PRD/F1, F6; SDD/Runtime View; Primary Flow; Planner]
 */

import type {
	Action,
	ActionKind,
	AddRelationshipAction,
	CreateMocAction,
	LinkToMocAction,
} from "../schema/types.js";
import { compareId, KIND_ORDER } from "../schema/kindOrder.js";
import type { ActionOutcome, ActionRecord, ResolvedSource } from "./state.js";
import type { VaultFS } from "../vault/VaultFS.js";

// ---------------------------------------------------------------------------
// InboxNotFoundError
// ---------------------------------------------------------------------------

export class InboxNotFoundError extends Error {
	constructor(public readonly folder: string) {
		super(`Tomo inbox folder not found: ${folder}`);
		this.name = "InboxNotFoundError";
	}
}

// ---------------------------------------------------------------------------
// DependencyEdge
// ---------------------------------------------------------------------------

/**
 * One "B must not run unless A succeeded" edge.
 *
 * Both ends are `fileId::id` keys, not bare `I##`. A batch run resolves several
 * instruction sets at once and their id spaces are independent — two sets both
 * numbering from `I01` would otherwise share a graph, so a failure in one set
 * would withhold an unrelated action in another. Matches how
 * `InstructionExecutor` keys its action lookup.
 *
 * Edges come from two sources and are UNIONED, never overridden:
 *   - derived: `link_to_moc`/`add_relationship` → the `create_moc` that makes
 *     their target MOC (the F-43 collision-guard cascade);
 *   - declared: an action's own `depends_on` (wire v3).
 * Declaring an edge adds knowledge we could not derive; it is never evidence
 * that a derived edge is wrong. Our 2026-09-09 handoff to Tomo, Q4.
 */
export interface DependencyEdge {
	readonly dependent: string; // `fileId::id` of the action that waits
	readonly dependsOn: string; // `fileId::id` of the action it waits for
}

// ---------------------------------------------------------------------------
// RemainingPlan
// ---------------------------------------------------------------------------

export interface RemainingPlan {
	/** The actions to run, in execution order. */
	readonly records: readonly ActionRecord[];
	readonly dependencies: readonly DependencyEdge[];
	/** `fileId::id` of every `depends_on` entry naming an action absent from its set. */
	readonly danglingIds: readonly string[];
	/** `fileId::id` of the dropped actions. */
	readonly droppedKeys: readonly string[];
	/** `fileId::id` of the pending actions a single-action plan holds back; empty otherwise. */
	readonly deferredKeys: readonly string[];
}

// ---------------------------------------------------------------------------
// resolveSingle
// ---------------------------------------------------------------------------

/**
 * Resolve the single source for a "single-file" invocation from the active file path.
 * Returns the path to the _instructions.json, or null if the path is unrelated.
 *
 * Logic:
 *   1. If path ends with `.json` → check exists; return path or null.
 *   2. If path ends with `.md` → derive sibling: replace `.md` suffix with `.json`.
 *      The SDD documents `md_peer` with "fallback to same-stem .md", so the canonical
 *      peer of `foo_instructions.json` is `foo_instructions.md`.
 *      Check that sibling exists; return it or null.
 *   3. Otherwise → null.
 *
 * Deviation note: both `.json` extension check and `.md` → `.json` swap are documented
 * here. No separate `_instructions.json.md` form is supported (not documented in
 * PRD/SDD). Logged under 2026-04-29 (T4.1) in plan/README.md.
 */
export async function resolveSingle(
	vault: VaultFS,
	activeFilePath: string,
): Promise<string | null> {
	if (activeFilePath.endsWith(".json")) {
		return (await vault.exists(activeFilePath)) ? activeFilePath : null;
	}

	if (activeFilePath.endsWith(".md")) {
		const sibling = activeFilePath.slice(0, -3) + ".json";
		return (await vault.exists(sibling)) ? sibling : null;
	}

	return null;
}

// ---------------------------------------------------------------------------
// resolveBatch
// ---------------------------------------------------------------------------

/**
 * Resolve all _instructions.json files in the inbox folder (alphabetical).
 * Throws InboxNotFoundError when the folder doesn't exist.
 *
 * Note: returns paths regardless of whether they are valid instruction sets —
 * schema validation is the orchestrator's responsibility (T4.5).
 */
export async function resolveBatch(
	vault: VaultFS,
	inboxFolder: string,
): Promise<string[]> {
	if (!(await vault.exists(inboxFolder))) {
		throw new InboxNotFoundError(inboxFolder);
	}

	const children = await vault.list(inboxFolder);
	const jsonFiles = children
		.filter((p) => p.endsWith("_instructions.json"))
		.slice()
		.sort();

	return jsonFiles;
}

// ---------------------------------------------------------------------------
// computeRemaining
// ---------------------------------------------------------------------------

/**
 * Take the validated ResolvedSource[] and produce the merged execution list
 * (ActionRecord[]) plus the dependency graph for halt-on-dependency.
 *
 * - Files processed in alphabetical order by fileId.
 * - Within each file: canonical order (KIND_ORDER), then monotonic I## within each kind.
 * - Actions with applied: true are filtered out of the execution list.
 * - Actions with dropped: true are filtered out too, in every schema_version:
 *   the user decided never to carry them out (spec 009 F6-AC5). Their keys are
 *   returned as `droppedKeys` so the executor can withhold their dependents;
 *   the edges that name them stay in `dependencies`.
 * - DependencyEdge built in-set only (same fileId); cross-set NOT supported in v0.1.
 * - `options.only` (a `fileId::id` key) restricts the plan to that one action
 *   (spec 009 ADR-6, "Apply anyway"). Every other pending record is returned
 *   as `deferredKeys` instead of being planned; the executor seeds them as
 *   unsatisfied, so no dependent runs and the action's own pending dependency
 *   withholds it. The graph, dangling ids and dropped keys stay those of the
 *   whole set. A key that names no pending action plans nothing.
 */
export function computeRemaining(
	sources: readonly ResolvedSource[],
	options: { readonly only?: string } = {},
): RemainingPlan {
	const sorted = [...sources].sort((a, b) => a.fileId.localeCompare(b.fileId));

	const pending: ActionRecord[] = [];
	const dependencies: DependencyEdge[] = [];
	const danglingIds: string[] = [];
	const droppedKeys: string[] = [];

	for (const source of sorted) {
		pending.push(...buildFileRecords(source));
		dependencies.push(...buildDependencies(source));
		danglingIds.push(...findDanglingDependencies(source));
		for (const action of source.instructionSet.actions) {
			if (action.dropped === true) droppedKeys.push(actionKey(source.fileId, action.id));
		}
	}

	const { only } = options;
	if (only === undefined) {
		return { records: pending, dependencies, danglingIds, droppedKeys, deferredKeys: [] };
	}
	const isTarget = (record: ActionRecord): boolean => actionKey(record.fileId, record.id) === only;
	return {
		records: pending.filter(isTarget),
		dependencies,
		danglingIds,
		droppedKeys,
		deferredKeys: pending.filter((r) => !isTarget(r)).map((r) => actionKey(r.fileId, r.id)),
	};
}

/**
 * The dropped actions of `sources` as records, in the order of the plan. They
 * are never run; the preview shows them so the user sees what a set leaves
 * out (spec 009 F6-AC5).
 */
export function droppedRecords(sources: readonly ResolvedSource[]): ActionRecord[] {
	return [...sources]
		.sort((a, b) => a.fileId.localeCompare(b.fileId))
		.flatMap((source) => buildFileRecords(source, (action) => action.dropped === true));
}

/** `fileId::id` — the key of one action across the sets of a run. */
export function actionKey(fileId: string, id: string): string {
	return `${fileId}::${id}`;
}

/** The inverse of `actionKey`. An id holds no `::`; a path may. */
export function refOfKey(key: string): { fileId: string; id: string } {
	const sep = key.lastIndexOf("::");
	return { fileId: key.slice(0, sep), id: key.slice(sep + 2) };
}

/**
 * The answer for a single action that the plan does not hold, so that it is
 * never run: unknown in its set, applied before, or dropped by the user.
 */
export function outcomeWithoutRun(action: Action | undefined, id: string): ActionOutcome {
	if (action === undefined) return { kind: "failed", reason: `Action ${id} not found in source` };
	if (action.applied === true) return { kind: "skipped-already" };
	if (action.dropped === true) return { kind: "failed", reason: `Action ${id} is dropped` };
	return { kind: "failed", reason: `Action ${id} was not planned` };
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/** Pending by default: neither applied nor dropped. */
function buildFileRecords(
	source: ResolvedSource,
	include: (action: Action) => boolean = (a) => a.applied !== true && a.dropped !== true,
): ActionRecord[] {
	const remaining = source.instructionSet.actions.filter(include);

	const byKind = new Map<ActionKind, Action[]>();
	for (const action of remaining) {
		const bucket = byKind.get(action.action) ?? [];
		bucket.push(action);
		byKind.set(action.action, bucket);
	}

	const ordered: ActionRecord[] = [];
	for (const kind of KIND_ORDER) {
		const bucket = byKind.get(kind);
		if (!bucket) continue;
		const sorted = bucket.slice().sort((a, b) => compareId(a.id, b.id));
		for (const action of sorted) {
			ordered.push({
				fileId: source.fileId,
				id: action.id,
				kind,
				summary: buildSummary(action),
				outcome: null,
			});
		}
	}

	return ordered;
}

function buildDependencies(source: ResolvedSource): DependencyEdge[] {
	const actions = source.instructionSet.actions;

	const createMocs = actions.filter(
		(a): a is CreateMocAction => a.action === "create_moc",
	);
	const linkToMocs = actions.filter(
		(a): a is LinkToMocAction => a.action === "link_to_moc",
	);
	const addRelationships = actions.filter(
		(a): a is AddRelationshipAction => a.action === "add_relationship",
	);

	const edges: DependencyEdge[] = [];
	const key = (id: string): string => actionKey(source.fileId, id);

	for (const link of linkToMocs) {
		const resolvedTarget = link.target_moc_path ?? link.target_moc;
		for (const create of createMocs) {
			if (create.destination === resolvedTarget) {
				edges.push({ dependent: key(link.id), dependsOn: key(create.id) });
			}
		}
	}

	// F-43 collision-guard cascade: an add_relationship targeting a MOC
	// whose create_moc fails must also fail (no phantom up::/related:: edges
	// pointing into a non-existent MOC). target_moc_path is the canonical
	// resolved field; target_moc is informational only.
	for (const rel of addRelationships) {
		for (const create of createMocs) {
			if (create.destination === rel.target_moc_path) {
				edges.push({ dependent: key(rel.id), dependsOn: key(create.id) });
			}
		}
	}

	// Declared edges (wire v3 `depends_on`), unioned with the derived ones
	// above. Read structurally from EVERY action rather than narrowed to
	// delete_source: we told Tomo we would honour the field wherever it
	// appears, so a future kind carrying it works without a Hashi change.
	for (const action of actions) {
		for (const dependsOn of declaredDependencies(action)) {
			edges.push({ dependent: key(action.id), dependsOn: key(dependsOn) });
		}
	}

	return edges;
}

/**
 * The `depends_on` entries an action declares, or empty when it carries none.
 *
 * Structural read (not a narrow on `action`) so the field is honoured on any
 * kind that grows it. A non-array value is ignored rather than trusted — the
 * schema already rejects it, and this helper must not be the thing that throws
 * if a malformed set ever reaches the planner.
 */
function declaredDependencies(action: Action): readonly string[] {
	const raw = (action as { depends_on?: unknown }).depends_on;
	if (!Array.isArray(raw)) return [];
	return raw.filter((id): id is string => typeof id === "string");
}

/**
 * `fileId::id` keys for every `depends_on` entry naming an action that is NOT
 * in the same set — a malformed producer output.
 *
 * Seeding these as unsatisfied makes the dependent skip rather than execute.
 * That asymmetry is deliberate and is the position we committed to Tomo
 * (2026-09-09 handoff, Q5): a dangling id means the set is malformed and we do
 * not know which way. The named action might have been dropped, renamed, or
 * never emitted — one of those means the justification for the delete is gone.
 * A guard that opens when it cannot read its own precondition is not a guard.
 *
 * Tomo holds the producer-side invariant and audits it; this is what happens on
 * the day that audit misses.
 */
function findDanglingDependencies(source: ResolvedSource): string[] {
	const actions = source.instructionSet.actions;
	const present = new Set(actions.map((a) => a.id));
	const dangling: string[] = [];
	for (const action of actions) {
		for (const dependsOn of declaredDependencies(action)) {
			if (!present.has(dependsOn)) {
				dangling.push(actionKey(source.fileId, dependsOn));
			}
		}
	}
	return dangling;
}

// `summary` is persisted verbatim into the run-log markdown table. Per
// Constitution L2 Privacy, audit traces must record metadata only — never
// the content of an inserted line, a tracker value, or other note bytes.
// Only path/structural fields belong here. (Review H1.)
function buildSummary(action: Action): string {
	switch (action.action) {
		case "create_moc":
			return `${action.source} → ${action.destination}`;
		case "move_note":
			return `${action.source} → ${action.destination}`;
		case "move_asset":
			return `${action.source} → ${action.destination}`;
		case "link_to_moc":
			return `${action.target_moc}`;
		case "insert_under_marker":
			return `${action.target_path}#${action.anchor.value ?? "—"} (${action.placement})`;
		case "replace_section":
			return `${action.target_path}#${action.anchor.value ?? "—"}`;
		case "replace_between_markers":
			// Metadata only — Tomo's marker ids are opaque and never come from
			// note text; the replaced lines are note content (Privacy L2).
			return `${action.target_path} :: ${action.start_marker}`;
		case "add_relationship":
			return `${action.target_moc_path} :: ${action.marker}`;
		case "edit_frontmatter":
			// Metadata only — path + key + operation. The VALUE is note content
			// and must never reach the run log (Privacy L2).
			return `${action.path} :: ${action.property} (${action.operation})`;
		case "edit_note_text":
			// Metadata only — path + occurrence. The `match`/`replace` link text
			// is note content and must not land in the run-log (Privacy L2).
			return `${action.path} (${action.occurrence ?? "first"})`;
		case "remove_up_link":
			// Metadata only — path + the bare link stem being removed (a
			// structural identifier, not note body content; Privacy L2).
			return `${action.path} :: -[[${action.link}]]`;
		case "resolve_dead_link":
			// Metadata only — path, the dead target stem, and the structural
			// replace value (empty = unlink, or a "[[New]]" pointer). Never
			// the note body's alias/display text (Privacy L2).
			return `${action.path} :: ${action.target} → ${action.replace || "(unlink)"}`;
		case "update_tracker":
			return `${action.daily_note_path} :: ${action.field}`;
		case "update_log_entry":
			return `${action.daily_note_path}#${action.section} (${action.position})`;
		case "update_log_link":
			return `${action.daily_note_path}#${action.section} ← [[${action.target_stem}]]`;
		case "delete_source":
			return `${action.source_path}`;
		case "skip":
			return action.source_path ?? "—";
	}
}
