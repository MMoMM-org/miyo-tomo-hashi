/**
 * JsonAppliedWriter — atomic, monotonic applied-flag writer.
 *
 * Writes `applied: true` for a single action in a _instructions.json file.
 * Spec 009 adds the ledger's replaced expectations to the batched flush and
 * markActionDropped, the persistent `dropped: true` flag.
 * Also home to markActionFields (spec 006, T1.2) — the Instruction Fixer's
 * generic whitelisted-field patch writer, kept as a sibling so it reuses
 * the same atomic write path rather than racing this module's applied flush.
 * Uses vault.processJSON to ensure:
 *   - Atomic read-transform-write (concurrent calls serialize via per-path queue)
 *   - 2-space indent + trailing newline on output
 *   - Monotonic: the transform only sets `true`, never unsets it
 *   - `applied` and `dropped` never meet: whichever flag is in the file
 *     first stays alone (the schema gate refuses a set that has both)
 *
 * No import 'obsidian' — pure TypeScript on VaultFS port + schema types.
 *
 * [ref: PRD/F5; SDD/Atomic JSON Applied-Flag Write]
 */

import type { Action, InstructionSet } from "../schema/types.js";
import type { VaultFS } from "../vault/VaultFS.js";

/**
 * Set `applied: true` on the action identified by `actionId` in the
 * instruction set at `sourcePath`. The write is atomic and monotonic —
 * other actions are untouched and the flag is never set back to `false`.
 * An action that is dropped in the file as read is left as it is.
 */
export async function markActionApplied(
	vault: VaultFS,
	sourcePath: string,
	actionId: string,
): Promise<void> {
	await vault.processJSON<InstructionSet>(sourcePath, (set) => ({
		...set,
		actions: set.actions.map((a) =>
			a.id === actionId && a.dropped !== true ? { ...a, applied: true } : a,
		),
	}));
}

/**
 * Batched variant: set `applied: true` on every action whose id is in
 * `actionIds`, all in a single atomic processJSON cycle (review H5).
 *
 * Per-action invocation of markActionApplied serializes through Obsidian's
 * per-path queue — N applied actions = N read+parse+serialize+write cycles.
 * The InstructionExecutor accumulates ids during the run and flushes them
 * here once per source after the action loop.
 *
 * `patches` (spec 009) carries the expectations the ledger replaced during
 * the run, keyed by action id. They are written in the same processJSON as
 * the flags, so a second run never sees a flag without its expectation or
 * the reverse. An action that is already applied in the file as read is
 * never patched; an action newly applied by this call is. A patch cannot
 * change `id`, `applied` or `dropped`.
 *
 * An action that carries `dropped: true` in the file as read never gets
 * `applied: true`, whatever `actionIds` says: the user dropped it while the
 * run was working, and the schema gate refuses a set with both flags. The
 * rest of the write goes through unchanged.
 *
 * No-op when there are neither ids nor patches; a file with patches but no
 * newly applied ids is written.
 *
 * Returns the ids from `actionIds` that carry `applied: true` in the file
 * after the write, in file order: those this call flagged and those that
 * were flagged before. An id that is dropped on disk, or that the file does
 * not have, is left out. The caller mirrors exactly these ids into the peer
 * .md, so the checkbox never says "applied" where the JSON says "dropped".
 * An id that was applied already is included on purpose: its checkbox
 * belongs ticked, and tickPeerCheckbox is a no-op where it already is.
 *
 * [ref: spec 009 SDD/Internal API Changes; ADR-4]
 */
export async function markActionsApplied(
	vault: VaultFS,
	sourcePath: string,
	actionIds: ReadonlyArray<string>,
	patches?: ReadonlyMap<string, Partial<Action>>,
): Promise<string[]> {
	if (actionIds.length === 0 && (patches === undefined || patches.size === 0)) {
		return [];
	}
	const ids = new Set(actionIds);
	let appliedOnDisk: string[] = [];
	await vault.processJSON<InstructionSet>(sourcePath, (set) => {
		// Collected per transform call, so a repeated call starts clean.
		const flagged: string[] = [];
		const actions = set.actions.map((a) => {
			const patch = a.applied === true ? undefined : patches?.get(a.id);
			const patched = patch === undefined ? a : withExpectations(a, patch);
			if (!ids.has(a.id) || a.dropped === true) return patched;
			flagged.push(a.id);
			return { ...patched, applied: true };
		});
		appliedOnDisk = flagged;
		return { ...set, actions };
	});
	return appliedOnDisk;
}

/**
 * Merge a ledger patch into `action`, leaving the identity and state keys
 * (`id`, `applied`, `dropped`) as they are in the file.
 */
function withExpectations(action: Action, patch: Partial<Action>): Action {
	const { id: _id, applied: _applied, dropped: _dropped, ...fields } = patch;
	// Same-variant cast as in markActionFields: the ledger builds each patch
	// from the action's own expectation spec.
	return { ...action, ...fields } as Action;
}

/** Thrown inside a transform to leave the file unwritten. */
class WriteRefused extends Error {}

/**
 * Set `dropped: true` on the action identified by `actionId` (spec 009,
 * the "Drop" answer to a refused action). Returns `true` when the flag is
 * in the file afterwards.
 *
 * Returns `false` and writes nothing when the action is applied (`dropped`
 * and `applied` never go together), when no action has that id, or when the
 * file no longer has the shape of an instruction set. The check runs inside
 * the atomic transform, so an applied flush that lands first wins.
 *
 * Vault failures (missing file, unparsable JSON) reject, as in the sibling
 * writers.
 *
 * [ref: spec 009 SDD/Internal API Changes; ADR-5]
 */
export async function markActionDropped(
	vault: VaultFS,
	sourcePath: string,
	actionId: string,
): Promise<boolean> {
	try {
		await vault.processJSON<InstructionSet>(sourcePath, (set) => {
			const actions = actionsOf(set);
			const target = actions?.find((a) => a.id === actionId);
			if (actions === undefined || target === undefined || target.applied === true) {
				throw new WriteRefused();
			}
			return {
				...set,
				actions: actions.map((a) =>
					a === target ? { ...a, dropped: true } : a,
				),
			};
		});
		return true;
	} catch (error) {
		if (error instanceof WriteRefused) return false;
		throw error;
	}
}

/**
 * The set's actions, or `undefined` when the parsed file is not shaped like
 * an instruction set (the file is user-editable between read and write).
 */
function actionsOf(set: unknown): Action[] | undefined {
	if (typeof set !== "object" || set === null) return undefined;
	const actions = (set as { actions?: unknown }).actions;
	if (!Array.isArray(actions)) return undefined;
	const allObjects = actions.every((a) => typeof a === "object" && a !== null);
	return allObjects ? (actions as Action[]) : undefined;
}

/**
 * Sibling atomic writer for the Instruction Fixer (spec 006, T1.2): patch
 * arbitrary whitelisted fields on the action identified by `actionId`,
 * reusing this module's single processJSON transform + serialization so the
 * fixer never races the executor's own applied-flag flush (ADR-9).
 *
 * Monotonic like markActionApplied/markActionsApplied: if the target action
 * already has `applied: true`, the patch is not allowed to move it off
 * `true` — not to `false`, and not to `undefined` (which drops the key
 * entirely on serialization; exactOptionalPropertyTypes is off in this
 * repo, so `{ applied: undefined }` is a legal Partial<Action> value with
 * the key present). Other patched fields in the same call still apply.
 *
 * Other actions in the set, and non-action fields on the instruction set,
 * are left untouched.
 *
 * Rejects — rather than silently no-op-ing — when `actionId` matches no
 * action in the set. This is the Instruction Fixer's targeted repair path:
 * a stale or typo'd id (e.g. the UI's model drifted from the on-disk set)
 * must surface as a failed save, not as a save that reports success while
 * writing nothing. Reject before writing so the file is never rewritten on
 * a no-match call.
 */
export async function markActionFields(
	vault: VaultFS,
	sourcePath: string,
	actionId: string,
	patch: Partial<Action>,
): Promise<void> {
	await vault.processJSON<InstructionSet>(sourcePath, (set) => {
		let matched = false;
		const actions = set.actions.map((a): Action => {
			if (a.id !== actionId) return a;
			matched = true;
			// `patch` only carries the fields the caller intends to change
			// (id/applied always shared across variants; other keys are
			// only valid when they belong to `a`'s own variant) — the cast
			// documents that this stays within the same Action variant.
			const patched = { ...a, ...patch } as Action;
			if (a.applied === true && patched.applied !== true) {
				return { ...patched, applied: true };
			}
			return patched;
		});
		if (!matched) {
			throw new Error(
				`markActionFields: no action with id "${actionId}" in ${sourcePath}`,
			);
		}
		return { ...set, actions };
	});
}
