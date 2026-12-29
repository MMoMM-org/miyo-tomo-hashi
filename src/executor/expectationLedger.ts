/**
 * ExpectationLedger — keeps a set's pending expectations true to the set's
 * own changes during a run.
 *
 * Why this file exists: an expectation says what Tomo read. An earlier action
 * of the same set may change that place on purpose (an edit in the same note,
 * a rename that makes Obsidian rewrite links), and the later guarded action
 * would then refuse the set's own work as if the user had edited the note.
 * The ledger looks at every pending expectation an action can reach, directly
 * before and directly after the handler. One that held before and not after
 * is replaced by what is there now: in the action the later handler gets, and
 * as a patch that is saved with the `applied` flags, so a second run knows it.
 *
 * The limits (Tomo SDD 052 §3):
 *   - only expectations of the same set;
 *   - only directly around the handler, so what a hook or the user changes
 *     stays a conflict;
 *   - after a rename (`move_note`, `move_asset`, `create_moc`) only when
 *     before and after differ in link targets alone;
 *   - only schema_version 5 sets; v3/v4 sets get no entries and cost no read;
 *   - never `expected_absent_marker` or the `edit_frontmatter` expectations:
 *     they are not in the registry, so they are never registered.
 *
 * Observation goes through the `EXPECTATIONS` registry on the LF view of the
 * note, the same view a handler gets inside `processResolved` (ADR-3).
 *
 * Cost: two reads per reachable guarded note per action; none for a note
 * without a pending expectation, none for a set without guarded actions.
 *
 * The ledger is a convenience around the handler, never a reason to stop a
 * run: `snapshot` and `reconcile` do not reject. When something inside them
 * throws, nothing is replaced and the later action's own guard decides.
 *
 * [ref: spec 009 SDD/Complex Logic, ExpectationLedger.reconcile; ADR-3,
 *  ADR-4; PRD F5-AC7, F5-AC8, F5-AC9, F7-AC3]
 */

import { expectationFor, type ExpectationSpec, type Observed } from "../actions/guards/expectations.js";
import { normalizeLinkTargets } from "../actions/guards/canonical.js";
import { lfView } from "../actions/processResolved.js";
import type { Action, ActionKind, InstructionSet } from "../schema/types.js";
import type { VaultFS } from "../vault/VaultFS.js";
import { actionKey } from "./planner.js";
import type { ActionOutcome } from "./state.js";

/** The schema_version from which a set carries expectations (F7-AC3). */
const GUARDED_SCHEMA_VERSION = "5";

/**
 * Kinds that rename a file. Obsidian rewrites the links to it in any note, so
 * every ledger path is reachable, and only a link-target difference is theirs.
 */
const RENAME_KINDS: ReadonlySet<ActionKind> = new Set(["move_note", "move_asset", "create_moc"]);

/** Identifies one planned action: the set file and the action id. */
export interface LedgerRef {
	readonly fileId: string;
	readonly id: string;
}

export interface LedgerSource {
	readonly fileId: string;
	readonly instructionSet: Pick<InstructionSet, "schema_version" | "actions">;
}

/** The entries that held before an action, by entry key (`fileId::actionId`). */
export type LedgerSnapshot = ReadonlyMap<string, Observed>;

interface LedgerEntry {
	readonly key: string;
	readonly fileId: string;
	readonly actionId: string;
	readonly spec: ExpectationSpec;
	readonly path: string;
	/** The action with its current expectation; replaced on reconcile. */
	action: Action;
}

const EMPTY_SNAPSHOT: LedgerSnapshot = new Map();

export class ExpectationLedger {
	private readonly entries = new Map<string, LedgerEntry>();
	private readonly patches = new Map<string, Map<string, Partial<Action>>>();

	private constructor(private readonly vault: Pick<VaultFS, "read">) {}

	/**
	 * One entry per pending guarded action of a schema_version 5 set.
	 * `pending` are the planned records: applied and dropped actions are not
	 * among them and so have no entry.
	 */
	static build(
		vault: Pick<VaultFS, "read">,
		sources: readonly LedgerSource[],
		pending: readonly LedgerRef[],
	): ExpectationLedger {
		const ledger = new ExpectationLedger(vault);
		const pendingKeys = new Set(pending.map(keyOf));

		for (const source of sources) {
			if (source.instructionSet.schema_version !== GUARDED_SCHEMA_VERSION) continue;
			for (const action of source.instructionSet.actions) {
				const key = keyOf({ fileId: source.fileId, id: action.id });
				const spec = expectationFor(action);
				if (spec === null || !pendingKeys.has(key)) continue;
				ledger.entries.set(key, {
					key,
					fileId: source.fileId,
					actionId: action.id,
					spec,
					path: spec.path(action),
					action,
				});
			}
		}
		return ledger;
	}

	/**
	 * The action as the handler must get it: with the expectation the ledger
	 * replaced. `undefined` when the action has no entry; the caller then uses
	 * the action from the set.
	 */
	current(ref: LedgerRef): Action | undefined {
		return this.entries.get(keyOf(ref))?.action;
	}

	/**
	 * Which of the entries `action` can reach hold right now. Call after the
	 * before-hook, directly before the handler. An entry whose note is missing
	 * or whose place cannot be located is not in the result. Never rejects: a
	 * failure gives the empty snapshot, so nothing is replaced afterwards.
	 */
	async snapshot(ref: LedgerRef, action: Action): Promise<LedgerSnapshot> {
		try {
			return await this.heldEntries(ref, action);
		} catch {
			warnLedgerFailure("snapshot");
			return EMPTY_SNAPSHOT;
		}
	}

	private async heldEntries(ref: LedgerRef, action: Action): Promise<LedgerSnapshot> {
		const reachable = this.reachableEntries(ref, action);
		if (reachable.size === 0) return EMPTY_SNAPSHOT;

		const held = new Map<string, Observed>();
		for (const [path, entries] of reachable) {
			const content = await this.readNote(path);
			if (content === null) continue;
			for (const entry of entries) {
				const observed = entry.spec.observe(content, entry.action);
				if (observed !== null && entry.spec.holds(entry.action, observed)) {
					held.set(entry.key, observed);
				}
			}
		}
		return held;
	}

	/**
	 * Call with the handler's outcome, directly after the handler and before
	 * the after-hook. When `action` was applied, every entry of `snapshot`
	 * that no longer holds gets the value found now (see the file header for
	 * the rename rule). An action whose end-state is present (applied or
	 * already done) gives up its own entry: its expectation has served.
	 * Never rejects: the handler has already changed the vault, so a failure
	 * here must not cost the run its `applied` flag. What was not replaced
	 * before the failure stays as written.
	 */
	async reconcile(
		ref: LedgerRef,
		action: Action,
		outcome: ActionOutcome,
		snapshot: LedgerSnapshot,
	): Promise<void> {
		try {
			await this.replaceChanged(ref, action, outcome, snapshot);
		} catch {
			warnLedgerFailure("reconcile");
		}
	}

	private async replaceChanged(
		ref: LedgerRef,
		action: Action,
		outcome: ActionOutcome,
		snapshot: LedgerSnapshot,
	): Promise<void> {
		if (outcome.kind === "applied" || outcome.kind === "skipped-already") {
			this.entries.delete(keyOf(ref));
		}
		if (outcome.kind !== "applied" || snapshot.size === 0) return;

		const linkTargetsOnly = RENAME_KINDS.has(action.action);
		for (const [path, entries] of this.reachableEntries(ref, action)) {
			const heldBefore = entries.filter((entry) => snapshot.has(entry.key));
			if (heldBefore.length === 0) continue;

			const content = await this.readNote(path);
			if (content === null) continue;

			for (const entry of heldBefore) {
				const before = snapshot.get(entry.key);
				const after = entry.spec.observe(content, entry.action);
				if (before === undefined || after === null || entry.spec.holds(entry.action, after)) continue;
				if (linkTargetsOnly && normalizeLinkTargets(before.text) !== normalizeLinkTargets(after.text)) {
					continue; // more than link targets changed: a real edit
				}
				this.replace(entry, entry.spec.patch(after));
			}
		}
	}

	/** The replaced expectations of the run, per set file and action id, for the flush. */
	patchesByFile(): ReadonlyMap<string, ReadonlyMap<string, Partial<Action>>> {
		return this.patches;
	}

	private replace(entry: LedgerEntry, patch: Partial<Action>): void {
		// Same-variant cast as in the set writer: the patch comes from the
		// entry's own spec.
		entry.action = { ...entry.action, ...patch } as Action;

		const filePatches = this.patches.get(entry.fileId) ?? new Map<string, Partial<Action>>();
		// A spec patches one field, so a later replacement stands for the earlier one.
		filePatches.set(entry.actionId, patch);
		this.patches.set(entry.fileId, filePatches);
	}

	/**
	 * The entries `action` can change, by note path: those of its own set on a
	 * path it touches, without its own entry.
	 */
	private reachableEntries(ref: LedgerRef, action: Action): Map<string, LedgerEntry[]> {
		const byPath = new Map<string, LedgerEntry[]>();
		if (this.entries.size === 0) return byPath;

		const ownKey = keyOf(ref);
		const touched = touchedPaths(action);
		for (const entry of this.entries.values()) {
			if (entry.fileId !== ref.fileId || entry.key === ownKey) continue;
			if (touched !== "every" && !touched.includes(entry.path)) continue;
			const list = byPath.get(entry.path) ?? [];
			list.push(entry);
			byPath.set(entry.path, list);
		}
		return byPath;
	}

	/** The note as a handler sees it; `null` when it is missing or unreadable. */
	private async readNote(path: string): Promise<string | null> {
		try {
			return lfView(await this.vault.read(path));
		} catch {
			// Missing or unreadable: nothing is replaced, so a later guard decides.
			return null;
		}
	}
}

/**
 * Says which step failed and nothing else: an error from a vault read or an
 * observation can carry a path or note text (Constitution L2).
 */
function warnLedgerFailure(step: "snapshot" | "reconcile"): void {
	console.warn(`[hashi:exec] expectation ledger: ${step} failed, expectations stay as written`);
}

function keyOf(ref: LedgerRef): string {
	return actionKey(ref.fileId, ref.id);
}

/**
 * The notes whose text `action` can change, as the handlers address them;
 * `"every"` for a rename. A deletion and a skip change no text.
 */
function touchedPaths(action: Action): readonly string[] | "every" {
	switch (action.action) {
		case "create_moc":
		case "move_note":
		case "move_asset":
			return "every";
		case "link_to_moc":
			return [action.target_moc_path ?? action.target_moc];
		case "add_relationship":
			return [action.target_moc_path];
		case "insert_under_marker":
		case "replace_section":
		case "replace_between_markers":
			return [action.target_path];
		case "edit_note_text":
		case "edit_frontmatter":
		case "remove_up_link":
		case "resolve_dead_link":
			return [action.path];
		case "update_tracker":
		case "update_log_entry":
		case "update_log_link":
			return [action.daily_note_path];
		case "delete_source":
		case "skip":
			return [];
	}
}
