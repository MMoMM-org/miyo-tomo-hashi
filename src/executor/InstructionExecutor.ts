/**
 * InstructionExecutor — orchestrator that drives the full run lifecycle.
 *
 * Wires every Phase 1–4 collaborator: Planner, JsonAppliedWriter,
 * PeerCheckboxSync, RunLogWriter, HookRunner, HANDLERS dispatch, and
 * executionStore state transitions.
 *
 * Algorithm (SDD §Complex Logic):
 *   1. Acquire single-run lock atomically — reject if already held.
 *   2. Resolve sources via Planner.
 *   3. Validate each source. Build per-file failure map.
 *   4. Compute remaining records (canonical order, applied filter).
 *   5. Set store: preparing → previewing/running.
 *   6. If mode == confirm: await proceed() (or cancel → summary-all-skipped).
 *   7. Create empty run log file.
 *   8. For each record: cancel-check → dependency-check → before-hook →
 *      handler → after-hook → mark applied → tick peer → append log.
 *   9. Finalize run log per retention policy.
 *  10. Set store → summary.
 *  11. Fire run-end Notice.
 *  12. Release lock.
 *  13. Return counts.
 *
 * No import 'obsidian' — notify is injected.
 *
 * [ref: PRD/F1, F3, F4, F5, F6, F7, F8; SDD/InstructionExecutor Service Surface]
 */

import type { VaultFS } from "../vault/VaultFS.js";
import type { Action } from "../schema/types.js";
import type {
	ActionKind,
	ActionOutcome,
	ActionRecord,
	Clock,
	ExecutionMode,
	RunCounts,
	RunState,
	ValidationOutcome,
} from "./state.js";
import type { PluginSettings } from "../types/index.js";
import type { HookOutcome } from "../hooks/HookRunner.js";
import { Store } from "../util/store.js";
import { executionStore } from "./executionStore.js";
import {
	resolveSingle,
	resolveBatch,
	computeRemaining,
	droppedRecords,
	actionKey,
	outcomeWithoutRun,
	refOfKey,
	type DependencyEdge,
} from "./planner.js";
import { markActionsApplied } from "./jsonAppliedWriter.js";
import { tickPeerCheckbox } from "./peerCheckboxSync.js";
import { RunLogWriter } from "./runLog.js";
import { runEndNotice } from "./runEndNotice.js";
import {
	maybeWarnPermanentDelete,
	type PermanentDeleteWarningDeps,
} from "./permanentDeleteWarning.js";
import { cleanupFullyAppliedSet, withheldDeletionSources } from "./fullApplyCleanup.js";
import { findUnsafeActionPath } from "./pathPreflight.js";
import { isHandled, isWithheldByDrop, unsatisfiedDependencies } from "./handled.js";
import { ExpectationLedger } from "./expectationLedger.js";
import { HANDLERS, type Handler } from "../actions/index.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type Invocation =
	| { kind: "single-file"; sourcePath: string }
	| { kind: "batch" }
	// One action of one set (spec 009 ADR-6, "Apply anyway"); see executeAction.
	| { kind: "single-action"; sourcePath: string; actionId: string; acceptedTextAtTop?: string };

/** How the Fixer's Apply anyway runs its one action. */
export interface ExecuteActionOptions {
	/**
	 * The text between the first two `---` lines of a refused `delete_source`
	 * that the user saw and chose to delete with the note. Only exactly that
	 * text is accepted, only for this action; every other guard still applies
	 * (#257).
	 */
	readonly acceptedTextAtTop?: string;
}

/** What a run hands back: the counts, and the action's outcome for a single-action run. */
interface RunResult {
	readonly counts: RunCounts;
	readonly outcome?: ActionOutcome;
}

export interface NotifyOptions {
	readonly sticky?: boolean;
}

export interface InstructionExecutorDeps {
	readonly vault: VaultFS;
	readonly validator: { validate(raw: unknown): ValidationOutcome };
	readonly hookRunner: {
		run(phase: "before" | "after", action: Action): Promise<HookOutcome>;
		preApprove(actionKinds: readonly ActionKind[]): Promise<void>;
	};
	/**
	 * Plugin settings — either a snapshot or a getter function.
	 *
	 * Pass a getter when the consumer reassigns its settings object on
	 * persist (this is what main.ts does). With a snapshot, the executor
	 * holds a frozen reference and silently uses stale values across
	 * in-session changes (review M4).
	 */
	readonly settings: PluginSettings | (() => PluginSettings);
	readonly clock: Clock;
	readonly store?: Store<RunState>;
	/**
	 * Shows a notice. `sticky` asks for one that stays until dismissed: the
	 * run-end notice of a silent run with refusals (spec 009 F6-AC1).
	 */
	readonly notify?: (msg: string, options?: NotifyOptions) => void;
	/**
	 * One-shot permanent-delete warning collaborator (Spec 002 F4 amendment,
	 * Kokoro decision 2026-06-12). Optional: when omitted, the warning is never
	 * surfaced (the FakeVaultFS/test wiring leaves it unset; main.ts supplies it
	 * with the live Obsidian trash preference + persisted flag).
	 */
	readonly permanentDeleteWarning?: PermanentDeleteWarningDeps;
	/**
	 * The vault's config folder (`Vault#configDir`). Actions may not touch it;
	 * the fixed deny list only knows its default name. Optional for test
	 * wiring; main.ts passes the live value.
	 */
	readonly configDir?: string;
}

// ---------------------------------------------------------------------------
// InstructionExecutor
// ---------------------------------------------------------------------------

export class InstructionExecutor {
	private readonly vault: VaultFS;
	private readonly validator: { validate(raw: unknown): ValidationOutcome };
	private readonly hookRunner: {
		run(phase: "before" | "after", action: Action): Promise<HookOutcome>;
		preApprove(actionKinds: readonly ActionKind[]): Promise<void>;
	};
	private readonly settingsRef: () => PluginSettings;
	private readonly clock: Clock;
	readonly state: Store<RunState>;
	private readonly notify: (msg: string, options?: NotifyOptions) => void;
	private readonly configDir: string;
	private readonly permanentDeleteWarning: PermanentDeleteWarningDeps | null;

	private running = false;
	private cancelled = false;
	private proceedResolve: (() => void) | null = null;

	constructor(deps: InstructionExecutorDeps) {
		this.vault = deps.vault;
		this.validator = deps.validator;
		this.hookRunner = deps.hookRunner;
		this.settingsRef =
			typeof deps.settings === "function"
				? deps.settings
				: () => deps.settings as PluginSettings;
		this.clock = deps.clock;
		this.state = deps.store ?? executionStore;
		this.notify = deps.notify ?? (() => { /* no-op in prod when not injected */ });
		this.configDir = deps.configDir ?? "";
		this.permanentDeleteWarning = deps.permanentDeleteWarning ?? null;
	}

	// Reads through the registered accessor so consumers passing a getter
	// see live changes (review M4). Safe to call at any time during run().
	private get settings(): PluginSettings {
		return this.settingsRef();
	}

	// Debug-gated execution trace. The run log (.md) is the persistent record;
	// this is the live console view for diagnosing a run in progress — most
	// importantly which action failed and why. Off unless the user enables the
	// `debugLogging` setting, so a 100+ action run stays quiet by default.
	private debug(msg: string): void {
		if (this.settings.debugLogging) console.debug(`[hashi:exec] ${msg}`);
	}

	// Emit one line per action outcome. A `failed` outcome is an operational
	// signal, not debug chatter — it goes to console.warn UNCONDITIONALLY (so
	// it's visible without debugLogging and stands out, in colour, from the
	// debug-level lines around it). Successes/skips are verbose and stay
	// debug-gated. Throws are louder still: console.error ("run aborted").
	private debugOutcome(record: ActionRecord): void {
		const o = record.outcome;
		const loc = `${record.fileId}::${record.id} [${record.kind}]`;
		if (o !== null && o.kind === "failed") {
			console.warn(`[hashi:exec] ${loc} → failed: ${o.reason}`);
			return;
		}
		if (!this.settings.debugLogging) return;
		const detail =
			o === null
				? "pending"
				: o.kind === "skipped-dependency"
					? `skipped-dependency (needs ${o.dependsOn})`
					: o.kind;
		this.debug(`${loc} → ${detail}`);
	}

	cancel(): void {
		this.cancelled = true;
		// If waiting at the proceed gate, also cancel through it
		if (this.proceedResolve) {
			this.proceedResolve();
			this.proceedResolve = null;
		}
	}

	proceed(): void {
		if (this.proceedResolve) {
			this.proceedResolve();
			this.proceedResolve = null;
		}
	}

	async execute(invocation: Invocation): Promise<RunCounts> {
		return (await this.locked(invocation)).counts;
	}

	/**
	 * Run one action of a set and return its outcome (spec 009 ADR-6, "Apply
	 * anyway"; F6-AC3). Always silent, whatever the execution mode setting
	 * says. Every other pending action of the set is held back: a dependent
	 * waits for the next run of the set, and a pending dependency withholds
	 * the action itself (`skipped-dependency`). Hooks, the expectation ledger,
	 * the run log and the clean-up gate work as in any run.
	 *
	 * Answered without a run, and without touching the vault:
	 *   - a run is active → `failed`, "Execution already in progress";
	 *   - the set cannot be read or fails validation → `failed` with that message;
	 *   - unknown id → `failed`; dropped → `failed`; applied → `skipped-already`.
	 */
	async executeAction(
		sourcePath: string,
		actionId: string,
		options: ExecuteActionOptions = {},
	): Promise<ActionOutcome> {
		const result = await this.locked({
			kind: "single-action",
			sourcePath,
			actionId,
			...(options.acceptedTextAtTop !== undefined ? { acceptedTextAtTop: options.acceptedTextAtTop } : {}),
		});
		// Every path of a single-action run sets an outcome; this names the gap
		// if one ever does not, rather than reporting the action as unknown.
		return result.outcome ?? { kind: "failed", reason: `Action ${actionId} produced no outcome` };
	}

	/**
	 * Whether a run holds the single-run lock right now. For a caller that
	 * must not write to a set file while a run is at work on it and cannot
	 * afford to find out from `executeAction`'s answer (the Fixer writes the
	 * new expectation before it runs the action). Asking starts nothing and
	 * shows no notice.
	 */
	get busy(): boolean {
		return this.running;
	}

	private async locked(invocation: Invocation): Promise<RunResult> {
		// Step 1: acquire single-run lock atomically
		if (this.running) {
			const reason = "Execution already in progress";
			this.notify(reason);
			return { counts: buildCounts({}, 0), outcome: { kind: "failed", reason } };
		}
		this.running = true;
		this.cancelled = false;

		const startedAt = this.clock.now();
		const mode: ExecutionMode =
			invocation.kind === "single-action" ? "silent" : this.settings.executionMode;

		try {
			return await this.run(invocation, startedAt, mode);
		} finally {
			this.running = false;
		}
	}

	private async run(
		invocation: Invocation,
		startedAt: Date,
		mode: ExecutionMode,
	): Promise<RunResult> {
		// `vault` is a stable construction-time reference. `settings` is read
		// through `this.settings` on every site below — destructuring it would
		// snapshot the object and defeat the live-getter introduced by M4
		// (review round 2 / M1).
		const { vault } = this;

		// Step 2: resolve sources
		const sourcePaths = await this.resolveSources(invocation);
		this.debug(`run start — mode=${mode}, sources=${sourcePaths.length} [${sourcePaths.join(", ")}]`);

		// Step 3: validate each source (M17: extracted from run()'s body
		// for readability — single-purpose helper, no behavior change).
		const { validSources, perFileFailures } = await this.validateAllSources(
			sourcePaths,
		);
		for (const [fileId, message] of perFileFailures) {
			this.debug(`validation failed — ${fileId}: ${message}`);
		}

		// All files failed validation
		if (sourcePaths.length > 0 && validSources.length === 0) {
			this.state.set({
				kind: "preparing",
				mode,
				sources: [],
			});
			this.state.set({
				kind: "validation-failed",
				mode,
				perFileFailures,
			});
			// Silent mode has no modal to drive close → return to idle for next run.
			// Confirm/auto-run keep the validation-failed state until the modal's
			// Close handler signals idle (otherwise the modal blanks).
			const [message] = perFileFailures.values();
			if (mode === "silent") {
				this.state.set({ kind: "idle" });
				// Silent mode has no modal, so without a notice a refused set
				// would just not run. Sticky: the user has to act on it. A single
				// action is run from the Instruction Fixer, which shows the
				// returned reason itself.
				if (invocation.kind !== "single-action") {
					this.notify(silentValidationNotice(perFileFailures), { sticky: true });
				}
			}
			return {
				counts: buildCounts({}, 0),
				outcome: { kind: "failed", reason: message ?? "Instruction set not valid" },
			};
		}

		// Build ResolvedSource array
		const resolvedSources = validSources.map((s) => ({
			fileId: s.fileId,
			sourcePath: s.sourcePath,
			instructionSet: s.set as import("../schema/types.js").InstructionSet,
		}));

		// Build action lookup map: (fileId, actionId) → Action
		const actionLookup = buildActionLookup(resolvedSources);

		// Step 4: compute remaining records + dependency graph
		// Cast to mutable array — ActionRecord.outcome is intentionally mutable per state.ts
		// A single-action run plans that action alone; the rest of the set's
		// pending records come back as `deferredKeys` (spec 009 ADR-6).
		const only =
			invocation.kind === "single-action"
				? actionKey(resolvedSources[0]?.fileId ?? invocation.sourcePath, invocation.actionId)
				: undefined;
		const { records: readonlyRecords, dependencies, danglingIds, droppedKeys, deferredKeys } =
			computeRemaining(resolvedSources, { only });
		const records = readonlyRecords as ActionRecord[];
		// The one action is not pending (unknown, applied, dropped): answer
		// before anything starts — no state change, no hook, no log, no clean-up.
		if (only !== undefined && records.length === 0) {
			return {
				counts: buildCounts({}, 0),
				outcome: outcomeWithoutRun(actionLookup.get(only), refOfKey(only).id),
			};
		}
		// M6: index dependencies once (O(E)) so the dependency check does
		// O(d_record) lookup per record instead of O(E) scan. Pre-fix was
		// O(N*E); now O(N+E).
		const depMap = buildDepMap(dependencies);

		// Step 5: set store → preparing → previewing/running
		this.state.set({
			kind: "preparing",
			mode,
			sources: resolvedSources,
		});

		if (mode === "confirm" || mode === "auto-run") {
			this.state.set({
				kind: "previewing",
				mode,
				records,
				remaining: records.length,
				total: records.length,
				dropped: droppedRecords(resolvedSources),
			});
		}

		// Step 6: if confirm mode, await proceed() or cancel
		if (mode === "confirm") {
			await this.awaitProceed();

			if (this.cancelled) {
				// User cancelled at preview — mark all skipped-cancelled
				for (const record of records) {
					record.outcome = { kind: "skipped-cancelled" };
				}
				const endedAt = this.clock.now();
				const counts = tallyCounts(records, startedAt, endedAt);
				this.state.set({
					kind: "summary",
					mode,
					records,
					counts,
					logFilePath: null,
				});
				// Cancel-during-preview can only happen in confirm mode (modal open),
				// so the summary view stays visible until the modal's Close handler
				// drives idle. No auto-idle here.
				return { counts };
			}
		}

		// Step 6.4: one-shot permanent-delete warning (Spec 002 F4 amendment,
		// Kokoro decision 2026-06-12). Reached only when the run is committed to
		// executing (a confirm-mode cancel returned above), so the warning maps
		// to deletions about to actually happen. Fires at most once per install.
		// Opt-in cleanup (#146) trashes files through the same trashFile path,
		// so it triggers the same one-shot warning.
		if (this.permanentDeleteWarning !== null) {
			const willTrash =
				records.some((r) => r.kind === "delete_source") ||
				this.settings.cleanupAfterFullApply;
			await maybeWarnPermanentDelete(willTrash, this.permanentDeleteWarning);
		}

		// Step 6.5: pre-approve hooks — collect all ask-mode decisions before
		// the action loop starts, so disclosure modals don't interrupt execution.
		const uniqueKinds = [...new Set(records.map((r) => r.kind))];
		await this.hookRunner.preApprove(uniqueKinds);

		this.state.set({
			kind: "running",
			mode,
			records,
			currentIndex: 0,
		});

		// Step 7: create run log
		const logWriter = new RunLogWriter(vault);
		const logPath = await logWriter.start({
			inboxFolder: this.settings.tomoInboxFolder,
			startedAt,
			mode,
			sources: resolvedSources.map((s) => s.sourcePath),
			// One row only: the Fixer must not read this log as the set's last run.
			...(invocation.kind === "single-action" ? { singleAction: invocation.actionId } : {}),
		});

		// Append validation failures to log
		for (const [fileId, message] of perFileFailures) {
			logWriter.appendValidationFailure({ fileId, message });
		}

		// Step 8: execute each record
		//
		// `unsatisfiedIds` holds `fileId::id` keys whose end-state is NOT present,
		// which is a wider set than "failed" — hence the name. A dependent is
		// withheld when a dependency is in here.
		//
		// It is seeded with the planner's DANGLING ids (a `depends_on` naming an
		// action absent from its own set) so the dependent skips rather than
		// executes — our 2026-09-09 commitment to Tomo, Q5. Because the key is
		// already the shape `unsatisfiedDependencies` looks up, a dangling id needs
		// no special outcome kind: the run log reports it through the normal
		// `skipped-dependency (needs I99)` path.
		//
		// Ids that were `applied: true` in the source file never become records,
		// so they never enter this set and their dependents proceed — intended
		// behaviour for a partial re-run (Q3).
		//
		// DROPPED ids are seeded too (spec 009 F6-AC5, contract §4): a dropped
		// action is never a record and is not dangling, so nothing else would
		// withhold its dependents — in this and every later run.
		//
		// DEFERRED keys are seeded for a single-action run (ADR-6): the other
		// pending actions of the set do not run, so their end-state is absent.
		// The one action's own pending dependency then withholds it. They are
		// not dropped-rooted, so the set does not count as handled.
		const unsatisfiedIds = new Set<string>([...danglingIds, ...droppedKeys, ...deferredKeys]);
		// Keys of dropped actions and of the actions withheld by them alone.
		// These count as handled for the clean-up gate (F6-AC9).
		const droppedRooted = new Set<string>(droppedKeys);
		// H5: accumulate completed ids per source so we can flush all writes
		// in one processJSON call after the loop, instead of N per source.
		// "Completed" = applied OR skipped-already: both mean the action's
		// end-state is present, so both must graduate (get applied:true) and
		// be filtered out of future runs. (Pre-fix only `applied` graduated, so
		// already-correct notes returned skipped-already every run forever.)
		const completedByFile = new Map<string, string[]>();
		// Spec 009 ADR-4: the pending expectations of the v5 sets, kept true
		// to the set's own changes around each handler. Empty (and free of
		// reads) for v3/v4 sets and for sets without guarded actions.
		// A single-action run keeps the deferred actions in it: what the one
		// action changes must not make them refuse in the next run.
		const ledger = ExpectationLedger.build(vault, resolvedSources, [
			...records,
			...deferredKeys.map(refOfKey),
		]);
		let cleanupIncomplete = 0;

		// The action loop and post-loop flush perform vault mutations and hook
		// callbacks that can throw (an unguarded vault op on partial state, a
		// rejected hook callback, a markActionsApplied write failure).
		// finalize() MUST still run afterward — otherwise the run log is left
		// as the bare placeholder start() wrote (`totals: {}`, empty body),
		// which is exactly the silent, diagnostic-free abort users hit. On a
		// throw: record it as a row in the log, finalize, then re-throw so
		// upstream error handling is unchanged. Best-effort finalize — a
		// finalize failure is logged but must not mask the original error.
		const finalizeLog = async (endedAt: Date): Promise<void> => {
			try {
				await logWriter.finalize(endedAt, this.settings.runLogRetention);
			} catch (finalizeErr) {
				console.error("[hashi] run log finalize failed:", finalizeErr);
			}
		};

		try {
			for (let i = 0; i < records.length; i++) {
				const record = records[i] as ActionRecord;

				// Update running index
				this.state.set({
					kind: "running",
					mode,
					records,
					currentIndex: i,
				});

				// Step 8a: cancellation check
				if (this.cancelled) {
					this.debug(`cancelled — ${records.length - i} remaining action(s) marked skipped-cancelled`);
					for (let j = i; j < records.length; j++) {
						const remaining = records[j] as ActionRecord;
						remaining.outcome = { kind: "skipped-cancelled" };
						// Same reasoning as the skipped-dependency cascade: these
						// did not run, so anything waiting on them is unsatisfied.
						// KIND_ORDER puts delete_source second-to-last, so today a
						// cancel reaches the deletes too — but that is ordering
						// luck, not a guarantee, and this does not rely on it.
						unsatisfiedIds.add(recordKey(remaining));
						logWriter.appendRecord(remaining);
					}
					break;
				}

				// Step 8b: dependency check
				const blockers = unsatisfiedDependencies(recordKey(record), depMap, unsatisfiedIds);
				const firstBlocker = blockers[0];
				if (firstBlocker !== undefined) {
					record.outcome = { kind: "skipped-dependency", dependsOn: refOfKey(firstBlocker).id };
					if (isWithheldByDrop(blockers, droppedRooted)) droppedRooted.add(recordKey(record));
					// A skipped action's end-state is absent too, so it must
					// propagate. Pre-fix only outright FAILURES entered the set,
					// which broke the chain one link in:
					//   I01 create_moc     → failed
					//   I02 link_to_moc    → skipped-dependency (not recorded)
					//   I05 delete_source depends_on ["I02"] → EXECUTED
					// — a delete outliving the action that justified it, which is
					// the exact thing `depends_on` exists to prevent. Tomo's rule
					// is "withheld unless every id is APPLIED", not "unless failed".
					unsatisfiedIds.add(recordKey(record));
					logWriter.appendRecord(record);
					this.debugOutcome(record);
					continue;
				}

				// Look up the actual Action object for handler dispatch + hooks.
				// The ledger's copy wins: it carries an expectation that an
				// earlier action of this set replaced.
				const action = ledger.current(record) ?? actionLookup.get(recordKey(record));
				if (action === undefined) {
					record.outcome = { kind: "failed", reason: `Action ${record.id} not found in source` };
					unsatisfiedIds.add(recordKey(record));
					logWriter.appendRecord(record);
					this.debugOutcome(record);
					continue;
				}

				// Step 8c: before-hook
				const beforeOutcome = await this.hookRunner.run("before", action);
				if (beforeOutcome.kind === "failed") {
					record.outcome = { kind: "failed", reason: beforeOutcome.reason };
					unsatisfiedIds.add(recordKey(record));
					logWriter.appendRecord(record);
					this.debugOutcome(record);
					continue;
				}
				// L11: collect any "messages" outcomes from before-hook so the
				// run log surfaces info/warnings (pre-fix only console).
				const beforeNote =
					beforeOutcome.kind === "messages"
						? formatHookMessages("before", beforeOutcome)
						: undefined;

				// Step 8d: dispatch handler. All handlers share the same broad
				// outcome union (review L4), so the registry indexing widens
				// cleanly to a single Action input — no narrowing cast needed.
				//
				// Per-action throw backstop: a handler that throws (e.g. an
				// Obsidian vault op rejecting on an illegal filename char) must
				// fail ONLY that action — not abort the whole run with an
				// uncaught rejection (callers fire-and-forget execute()). Record
				// it as a `failed` row, mark the id so dependents cascade-skip,
				// log it, and continue — mirroring the action-not-found and
				// before-hook-failed branches above. The outer try/catch stays
				// the backstop for truly-unexpected (non-handler) failures.
				const handler = HANDLERS[record.kind] as Handler<Action>;
				// After the before-hook, so a hook's edit counts as the user's.
				const heldBefore = await ledger.snapshot(record, action);
				let handlerOutcome: ActionOutcome;
				try {
					// Only the one action of an Apply anyway may skip a check.
					const acceptedTextAtTop =
						invocation.kind === "single-action" && recordKey(record) === only
							? invocation.acceptedTextAtTop
							: undefined;
					handlerOutcome = await handler(action, {
						vault,
						clock: this.clock,
						...(acceptedTextAtTop !== undefined ? { acceptedTextAtTop } : {}),
					});
				} catch (err) {
					const reason = err instanceof Error ? err.message : String(err);
					record.outcome = { kind: "failed", reason: `handler threw: ${reason}` };
					unsatisfiedIds.add(recordKey(record));
					logWriter.appendRecord(record);
					this.debugOutcome(record);
					continue;
				}
				record.outcome = handlerOutcome;
				// Before the after-hook, for the same reason.
				await ledger.reconcile(record, action, handlerOutcome, heldBefore);

				if (handlerOutcome.kind === "failed") {
					unsatisfiedIds.add(recordKey(record));
				}

				// Step 8e: after-hook — ONLY when the handler did not fail.
				//
				// `docs/hooks.md` has always published this as the contract
				// ("runs after the action's handler succeeds"), and the name
				// carries the same implication: an author reading
				// `after-move_note` assumes the move happened. The code used to
				// invoke it regardless, which made a hook written against our own
				// documentation write into a file the action never touched —
				// Tomo's 2026-09-21 report: a failed `move_note` (destination
				// occupied) fired `after-move_note`, which stamped an alias for
				// the un-moved note onto the uninvolved occupant.
				//
				// It was also inconsistent with itself: a handler that THREW
				// `continue`d above and never reached here, while one that
				// RETURNED `{kind:"failed"}` fell through and fired the hook. Two
				// ways to fail, two behaviours — control flow, not a decision.
				//
				// Gated on the same condition that graduates the action to
				// `applied:true` below, so "the hook ran" and "the end-state is
				// present" cannot disagree. `skipped-dependency` /
				// `skipped-cancelled` never reach this line at all — they
				// `continue` before the handler dispatches.
				const afterOutcome: HookOutcome =
					handlerOutcome.kind === "failed"
						? { kind: "ok" }
						: await this.hookRunner.run("after", action);

				if (handlerOutcome.kind !== "failed") {
					// Step 8f: queue applied:true write (flushed in one batch
					// after the loop — review H5). Peer-checkbox sync also
					// deferred to post-loop (review round 2 / M3): pre-fix
					// peer .md was ticked here, BEFORE the source JSON's
					// applied flag was written. A crash between the tick and
					// the post-loop flush left peer .md showing `[x] Applied`
					// while source JSON still had `applied: false` — the
					// next run re-enqueued the action while the user saw it
					// as done. Now: source JSON wins; peer ticks fire only
					// after their corresponding markActionsApplied succeeds.
					//
					// Both `applied` and `skipped-already` graduate: the action's
					// desired end-state is present either way (just written, or
					// already correct on disk). Writing applied:true for
					// skipped-already stops already-correct notes from nagging in
					// every subsequent run. The other non-failed outcomes
					// (skipped-dependency, skipped-cancelled) are genuinely
					// unfinished and must NOT graduate.
					if (
						handlerOutcome.kind === "applied" ||
						handlerOutcome.kind === "skipped-already"
					) {
						const list = completedByFile.get(record.fileId) ?? [];
						list.push(record.id);
						completedByFile.set(record.fileId, list);
					}
				}

				// Step 8e (continued): after-hook failure does NOT change action
				// outcome — the vault commit already happened. The failure is
				// attached to the same row's error column (review M18) instead
				// of being synthesized as a `${id}-after-hook` pseudo-record.
				const afterNote =
					afterOutcome.kind === "messages"
						? formatHookMessages("after", afterOutcome)
						: undefined;
				const combinedNote = [beforeNote, afterNote]
					.filter((n): n is string => n !== undefined)
					.join("; ");
				const opts: {
					afterHookFailure?: { reason: string };
					hookNote?: string;
				} = {};
				if (afterOutcome.kind === "failed") {
					opts.afterHookFailure = { reason: afterOutcome.reason };
				}
				if (combinedNote !== "") {
					opts.hookNote = combinedNote;
				}
				logWriter.appendRecord(record, opts);
				this.debugOutcome(record);
				if (afterOutcome.kind === "failed") {
					// After-hook failure doesn't flip the action outcome (the vault
					// commit already happened), but it's still a warning worth
					// surfacing unconditionally.
					console.warn(`[hashi:exec] ${record.fileId}::${record.id} after-hook failed: ${afterOutcome.reason}`);
				}
			}

			// Step 8.5 (H5 + M3): flush batched applied-flag writes — one
			// processJSON call per source, regardless of how many actions in
			// that source were applied. Peer .md checkboxes are ticked AFTER
			// the JSON write succeeds, preserving the "source JSON is the
			// truth, peer .md mirrors it" invariant. If markActionsApplied
			// throws, peer ticks for that file are skipped (the throw
			// propagates to the catch below); peer .md being slightly stale
			// is recoverable, peer .md being ahead of truth is not.
			// For the same reason only the ids the writer reports as applied
			// on disk are ticked: an action the user dropped while the run
			// was working gets no flag (spec 009), so it gets no tick either.
			//
			// The ledger's replaced expectations go into the same write
			// (spec 009 ADR-4), also for a set that completed nothing.
			const patchesByFile = ledger.patchesByFile();
			for (const fileId of new Set([...completedByFile.keys(), ...patchesByFile.keys()])) {
				const ids = completedByFile.get(fileId) ?? [];
				const appliedOnDisk = await markActionsApplied(vault, fileId, ids, patchesByFile.get(fileId));
				for (const id of appliedOnDisk) {
					await tickPeerCheckbox(vault, fileId, id);
				}
			}

			// Step 8.6: opt-in cleanup after a full apply (#146, ADR-018 §4).
			// Runs after the applied flush so "fully handled" is judged against
			// the persisted truth, and before finalize so the log records it.
			// The gate is "every action handled" (spec 009 F6-AC9), which a
			// literal full apply satisfies as before.
			if (this.settings.cleanupAfterFullApply) {
				for (const source of resolvedSources) {
					const completedIds = completedByFile.get(source.fileId);
					if (!isHandled(source, completedIds, droppedRooted)) {
						continue;
					}
					const report = await cleanupFullyAppliedSet(
						vault,
						source.sourcePath,
						this.clock,
						this.settings.hooksDir,
						this.settings.tomoInboxFolder,
						// Spec 009 F4-AC6: the source of a deletion that is not applied stays.
						withheldDeletionSources(source.instructionSet.actions, completedIds),
						this.configDir,
					);
					this.debug(
						`cleanup ${source.sourcePath} — trashed=${report.trashed.length}, warnings=${report.warnings.length}`,
					);
					for (const warning of report.warnings) {
						console.warn(`[hashi:exec] cleanup ${source.sourcePath}: ${warning}`);
					}
					// #212: a cleanup that stopped short is otherwise only visible
					// in the console — the run-end Notice names it. A set that
					// was removed with a source kept or already gone only warns.
					if (report.stopped) cleanupIncomplete++;
					logWriter.appendCleanup(report);
				}
			}
		} catch (err) {
			// Surface the aborting error with a greppable prefix so it stands
			// out from hook/Obsidian console noise (issue #52).
			console.error("[hashi] run aborted before finalize:", err);
			const reason = err instanceof Error ? err.message : String(err);
			logWriter.appendValidationFailure({
				fileId: "(run error)",
				message: `run aborted: ${reason}`,
			});
			// Write the log (with the failure recorded), then re-throw so the
			// caller's error handling behaves exactly as before this guard.
			await finalizeLog(this.clock.now());
			throw err;
		}

		// Step 9: finalize run log per retention policy (success path).
		const endedAt = this.clock.now();
		await finalizeLog(endedAt);

		// Determine final log path (may have been trashed)
		const finalLogPath = this.settings.runLogRetention === "always" ? logPath : null;
		const counts = tallyCounts(records, startedAt, endedAt);
		this.debug(
			`run complete — applied=${counts.applied}, failed=${counts.failed}, ` +
				`skipped-already=${counts["skipped-already"]}, ` +
				`skipped-dependency=${counts["skipped-dependency"]}, ` +
				`skipped-cancelled=${counts["skipped-cancelled"]} ` +
				`(log: ${finalLogPath ?? "not retained"})`,
		);

		// Step 10: set store → summary
		this.state.set({
			kind: "summary",
			mode,
			records,
			counts,
			logFilePath: finalLogPath,
		});
		// Confirm/auto-run keep summary visible until modal close drives idle
		// (otherwise the subscribed modal re-renders blank — the empty-modal
		// regression of 2026-04-30). Silent mode has no modal — auto-idle.
		if (mode === "silent") {
			this.state.set({ kind: "idle" });
		}

		// Step 11: fire run-end Notice
		const notice = runEndNotice({
			counts,
			records,
			cleanupSkipped: cleanupIncomplete,
			notRun: perFileFailures.size,
		});
		// A silent run has no modal: its refusals, and sets of a batch that
		// failed validation, must not go by with a timed notice. A single
		// action is run from the Instruction Fixer, which shows the refusal
		// itself.
		const needsAttention = notice.refused > 0 || notice.notRun > 0;
		const sticky = mode === "silent" && invocation.kind !== "single-action" && needsAttention;
		if (sticky) this.notify(notice.text, { sticky: true });
		else this.notify(notice.text);

		// Steps 12 & 13 handled by locked()'s finally block
		return invocation.kind === "single-action"
			? { counts, outcome: records[0]?.outcome ?? undefined }
			: { counts };
	}

	/**
	 * Read each sourcePath, JSON-parse it, run schema validation, and
	 * partition into valid sources vs per-file failures (review M17 +
	 * H3). Single-purpose helper extracted from run() to keep the
	 * orchestrator method below the file-size ceiling.
	 */
	private async validateAllSources(
		sourcePaths: readonly string[],
	): Promise<{
		validSources: Array<{ fileId: string; sourcePath: string; set: unknown }>;
		perFileFailures: Map<string, string>;
	}> {
		const validSources: Array<{
			fileId: string;
			sourcePath: string;
			set: unknown;
		}> = [];
		const perFileFailures = new Map<string, string>();

		for (const sourcePath of sourcePaths) {
			let raw: unknown;
			try {
				raw = await this.vault.readJSON(sourcePath);
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				perFileFailures.set(sourcePath, `read failed: ${message}`);
				continue;
			}
			const outcome = this.validator.validate(raw);
			// The contain and denyList steps of the path pipeline (paths.ts):
			// one unsafe path refuses the whole set before anything runs.
			const unsafePath = outcome.ok ? findUnsafeActionPath(outcome.data, this.settings.hooksDir, this.configDir) : null;
			if (unsafePath !== null) {
				perFileFailures.set(sourcePath, unsafePath);
			} else if (outcome.ok) {
				validSources.push({
					fileId: sourcePath,
					sourcePath,
					set: outcome.data,
				});
			} else {
				perFileFailures.set(sourcePath, outcome.message);
			}
		}

		return { validSources, perFileFailures };
	}

	private async resolveSources(invocation: Invocation): Promise<string[]> {
		if (invocation.kind === "single-file" || invocation.kind === "single-action") {
			const resolved = await resolveSingle(this.vault, invocation.sourcePath);
			if (resolved === null) return [invocation.sourcePath];
			return [resolved];
		}
		return resolveBatch(this.vault, this.settings.tomoInboxFolder);
	}

	private awaitProceed(): Promise<void> {
		return new Promise<void>((resolve) => {
			this.proceedResolve = resolve;
		});
	}
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/**
 * The notice of a silent run in which no set passed validation: the first
 * reason, and how many sets were not run.
 */
function silentValidationNotice(perFileFailures: ReadonlyMap<string, string>): string {
	const [first] = perFileFailures.entries();
	if (first === undefined) return "Hashi: nothing was run";
	const [fileId, message] = first;
	const others = perFileFailures.size - 1;
	const more = others > 0 ? ` (and ${others} more set${others === 1 ? "" : "s"})` : "";
	return `Hashi: ${fileId} was not run${more}. ${message}`;
}

function formatHookMessages(
	phase: "before" | "after",
	outcome: { kind: "messages"; info: string[]; warnings: string[] },
): string {
	const parts: string[] = [];
	if (outcome.warnings.length > 0) {
		parts.push(`${phase}-warn: ${outcome.warnings.join(" | ")}`);
	}
	if (outcome.info.length > 0) {
		parts.push(`${phase}-info: ${outcome.info.join(" | ")}`);
	}
	return parts.join("; ");
}

function buildActionLookup(
	sources: readonly { fileId: string; instructionSet: { actions: readonly Action[] } }[],
): Map<string, Action> {
	const map = new Map<string, Action>();
	for (const source of sources) {
		for (const action of source.instructionSet.actions) {
			map.set(actionKey(source.fileId, action.id), action);
		}
	}
	return map;
}

function buildDepMap(
	dependencies: readonly DependencyEdge[],
): ReadonlyMap<string, ReadonlyArray<string>> {
	const map = new Map<string, string[]>();
	for (const edge of dependencies) {
		const list = map.get(edge.dependent) ?? [];
		list.push(edge.dependsOn);
		map.set(edge.dependent, list);
	}
	return map;
}

/** `fileId::id` — the key both the dependency graph and the action lookup use. */
function recordKey(record: ActionRecord): string {
	return actionKey(record.fileId, record.id);
}

function tallyCounts(
	records: readonly ActionRecord[],
	startedAt: Date,
	endedAt: Date,
): RunCounts {
	const tally: Record<string, number> = {
		applied: 0,
		"skipped-already": 0,
		"skipped-dependency": 0,
		"skipped-cancelled": 0,
		failed: 0,
		pending: 0,
	};

	for (const record of records) {
		if (record.outcome === null) {
			tally["pending"] = (tally["pending"] ?? 0) + 1;
		} else {
			tally[record.outcome.kind] = (tally[record.outcome.kind] ?? 0) + 1;
		}
	}

	return {
		applied: tally["applied"] ?? 0,
		"skipped-already": tally["skipped-already"] ?? 0,
		"skipped-dependency": tally["skipped-dependency"] ?? 0,
		"skipped-cancelled": tally["skipped-cancelled"] ?? 0,
		failed: tally["failed"] ?? 0,
		pending: tally["pending"] ?? 0,
		durationMs: endedAt.getTime() - startedAt.getTime(),
	};
}

function buildCounts(
	partial: Partial<RunCounts>,
	durationMs: number,
): RunCounts {
	return {
		applied: partial.applied ?? 0,
		"skipped-already": partial["skipped-already"] ?? 0,
		"skipped-dependency": partial["skipped-dependency"] ?? 0,
		"skipped-cancelled": partial["skipped-cancelled"] ?? 0,
		failed: partial.failed ?? 0,
		pending: partial.pending ?? 0,
		durationMs,
	};
}
