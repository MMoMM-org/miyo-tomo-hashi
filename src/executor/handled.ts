/**
 * handled — which actions of a set need no further run (spec 009, contract §4).
 *
 * The clean-up after a run used to wait for a literal full apply. A set the
 * user finished by dropping a refused change would then stay in the inbox for
 * ever. So an action counts as handled when it is applied (now or earlier),
 * already done, dropped, or withheld because a dependency was dropped — the
 * last one transitively: "rooted in a dropped action". An action withheld by
 * a refused, failed, cancelled or dangling dependency is NOT handled, because
 * a later run can still carry it out.
 *
 * The executor owns the run loop and only calls these; it keeps one
 * `droppedRooted` set of `fileId::id` keys, seeded with the planner's
 * `droppedKeys` and grown as dependents are withheld.
 */

import type { Action } from "../schema/types.js";
import { actionKey } from "./planner.js";

/**
 * The dependencies of `key` whose end-state is absent, in declared order.
 * Empty when the action may run.
 */
export function unsatisfiedDependencies(
	key: string,
	depMap: ReadonlyMap<string, ReadonlyArray<string>>,
	unsatisfiedIds: ReadonlySet<string>,
): readonly string[] {
	return (depMap.get(key) ?? []).filter((dependsOn) => unsatisfiedIds.has(dependsOn));
}

/**
 * True when an action is withheld by dropped actions alone. One blocker that
 * is refused, failed or dangling keeps it open: dropping settles only the
 * dropped branch.
 */
export function isWithheldByDrop(
	blockers: readonly string[],
	droppedRooted: ReadonlySet<string>,
): boolean {
	return blockers.length > 0 && blockers.every((blocker) => droppedRooted.has(blocker));
}

/**
 * True when every action of the set is handled.
 *
 * @param completedThisRun ids that graduated in this run (applied / skipped-already)
 * @param droppedRooted `fileId::id` keys of dropped actions and of the actions withheld by them
 */
export function isHandled(
	source: { readonly fileId: string; readonly instructionSet: { readonly actions: readonly Action[] } },
	completedThisRun: readonly string[] | undefined,
	droppedRooted: ReadonlySet<string>,
): boolean {
	const completed = new Set(completedThisRun ?? []);
	return source.instructionSet.actions.every(
		(action) =>
			action.applied === true ||
			completed.has(action.id) ||
			droppedRooted.has(actionKey(source.fileId, action.id)),
	);
}
