/**
 * refusalDecisions.ts — carries out the two answers to a refused action,
 * "Apply anyway" and "Drop" (spec 009 T5.3; SDD ADR-6, ADR-7).
 *
 * Why this file exists: both answers are sequences of awaits over a document
 * the leaf can swap at any time (`setState` retargets an open leaf, Revert
 * reloads it). `InstructionFixerView` keeps its save and re-run guards in one
 * file so that no capture-before-await / compare-after-await pair spans a
 * module boundary; the decision flows follow the same rule from the other
 * side — every pair of theirs is in THIS file, and the view is reached only
 * through `DecisionHost`. `session` (the view's store, compared by reference)
 * is what each flow captures before an await and compares after it.
 *
 * Apply anyway, in the order ADR-6 fixes:
 *   1. confirm (`ConfirmModal`);
 *   2. re-read the note. A text that is no longer the one shown ends the flow
 *      here, with nothing written (PRD F6-AC4) — an early answer only. So does
 *      a run that started meanwhile from anywhere else (the dialog was open,
 *      the read was awaited): step 4 would answer "already in progress" only
 *      after step 3 had made the shown text the expectation of a set the
 *      other run is working on;
 *   3. write the text that was SHOWN as the action's new expectation. Never
 *      the text of step 2: the user confirmed what they saw, and an
 *      expectation taken from a later read would approve a text nobody read;
 *   4. run that one action. The handler's own guard is the authority: a change
 *      after step 2 is refused there, exactly like any other refusal.
 * A `text_at_top` refusal (#257) has no expectation to write: step 3 writes
 * nothing, and step 4 hands the SHOWN text to the run, which deletes the note
 * only while that very text is at its top. The hash check still runs.
 *
 * Drop writes `dropped: true`, without confirmation and without undo (owner,
 * 2026-12-27) — and not while a run is active anywhere: a run that goes on to
 * apply the action would leave `applied` beside `dropped`, which the schema
 * gate refuses for the whole set.
 *
 * Every flow ends by reloading the document from disk: both answers write the
 * set file behind the adapter's back, so its save baseline is stale afterwards
 * (the same reason a re-run reloads — view Decision 5).
 */

import type { ExecuteActionOptions } from "../../executor/InstructionExecutor.js";
import { isRefusal, type ActionOutcome } from "../../executor/state.js";
import type { Action } from "../../schema/types.js";
import type { InstructionFixerModel } from "../../vault/InstructionSetDoc.js";

import { NO_TRUSTED_SIGNAL, type OutcomeResolution } from "./outcomeSource.js";
import {
	CHANGED_AGAIN_TEXT,
	DEPENDENCY_TEXT,
	offersApplyAnyway,
	readCurrent,
	refusalDecisionFor,
	RUN_IN_PROGRESS_TEXT,
	type ApplicableDecision,
	type ReadableDecision,
	type RefusalDecision,
	type RefusalReading,
} from "./refusalPanel.js";
import { gateFor, outcomeFor } from "./sections.js";

/**
 * The collaborators a decision needs, bound in `main.ts`. Each takes the set's
 * path because the leaf can be retargeted: only the view knows which document
 * is on screen when a button is pressed.
 */
export interface FixerDecisionDeps {
	/** The note's content from disk. Rejects when it cannot be read. */
	readNote(path: string): Promise<string>;
	/** `markActionFields`: rejects on an unknown id or a malformed set file. */
	patchAction(docPath: string, actionId: string, patch: Partial<Action>): Promise<void>;
	/** `InstructionExecutor.executeAction`: silent, one action, never rejects. */
	executeAction(docPath: string, actionId: string, options?: ExecuteActionOptions): Promise<ActionOutcome>;
	/** `markActionDropped`: false when nothing was written. */
	dropAction(docPath: string, actionId: string): Promise<boolean>;
	/** Whether the set file is still there (the clean-up may trash it). */
	docExists(docPath: string): Promise<boolean>;
	/**
	 * `InstructionExecutor.busy`: whether any run is active, started from this
	 * leaf or not. The view's own `running` knows only the runs it started.
	 */
	runActive(): boolean;
}

/** The document on screen, as one consistent reading of the view. */
export interface DecisionSnapshot {
	/** Identity of the loaded document: replaced by every load, compared by reference. */
	readonly session: object;
	readonly docPath: string;
	readonly model: InstructionFixerModel;
	readonly outcomes: OutcomeResolution;
}

/** What the decision flows may ask of the view. */
export interface DecisionHost {
	/** The document on screen, or `null` when none is loaded. */
	snapshot(): DecisionSnapshot | null;
	/** Why no decision can start right now (`decisionBlockReason`), or `null`. */
	blocked(): string | null;
	/** Freeze the document as for a run. False when it is already busy. */
	freeze(): boolean;
	/** Lift the freeze. Leaf state: called whatever document is on screen. */
	unfreeze(): void;
	render(): void;
	/** Ask before a destructive step; `onConfirm` runs only on confirmation. */
	confirm(title: string, message: string, onConfirm: () => Promise<void>): void;
	/**
	 * Reload the document from disk, keeping `outcomes` in place of a new
	 * resolution. Answers the installed session, or `null` when the load
	 * failed or was superseded.
	 */
	reload(outcomes: OutcomeResolution): Promise<object | null>;
	/** Replace the document with a closing message; the set is gone. */
	showEndState(message: string): void;
}

const CONFIRM_TITLE = "Apply anyway";
const CLEANED_UP_TEXT =
	"Applied. That was the last open change, so Hashi cleaned up this instruction set.";
const SET_CHANGED_TEXT =
	"The instruction set changed on disk — nothing was applied. This is its current state.";
const RUN_ACTIVE_TEXT = `${RUN_IN_PROGRESS_TEXT} — nothing was applied. Try again when it is done.`;
const RUN_ACTIVE_DROP_TEXT = `${RUN_IN_PROGRESS_TEXT} — nothing was dropped. Try again when it is done.`;
const OTHER_CHECK_TEXT = "Refused again by another check — review what it shows now.";
const NOT_DROPPED_TEXT = "This change could not be dropped. This is its current state.";

function messageOf(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

/** What the card says after an Apply anyway that did not apply. */
function outcomeNote(outcome: ActionOutcome, decidedField: string): string | null {
	switch (outcome.kind) {
		case "applied":
		case "skipped-already":
			return null;
		case "skipped-dependency":
			return DEPENDENCY_TEXT;
		case "skipped-cancelled":
			return "The run was cancelled — nothing was changed.";
		case "failed":
			if (outcome.refusal === undefined) return outcome.reason;
			return outcome.refusal.field === decidedField ? CHANGED_AGAIN_TEXT : OTHER_CHECK_TEXT;
	}
}

/**
 * The outcomes the reload keeps, so the cards do not wait on a new
 * resolution. A resolution from the run logs comes to the same answer after
 * a reopen (`outcomeSource` lays the single-action log over the set's last
 * run) — where the logs are kept: with retention "only after failed" an
 * applied single action leaves no log, and this is the only place that knows.
 * An applied action changes its entry to applied, and a new refusal replaces
 * the old one: `delete_source` has two guards, so the run can refuse on the
 * other field, and the card has to offer the decision for that one (#257).
 * Any other answer leaves the refusal standing, with the card's note saying
 * what happened.
 */
function carriedOutcomes(
	base: OutcomeResolution,
	actionId: string,
	outcome: ActionOutcome | null,
): OutcomeResolution {
	if (base === NO_TRUSTED_SIGNAL || outcome === null) return base;
	if (isRefusal(outcome)) return new Map(base).set(actionId, outcome);
	if (outcome.kind !== "applied" && outcome.kind !== "skipped-already") return base;
	return new Map(base).set(actionId, { kind: "applied" });
}

export class RefusalDecisions {
	// The document the readings and notes below belong to. A different session
	// empties them (`adopt`), so nothing read or said about one document can
	// show on another.
	private session: object | null = null;
	private readings = new Map<string, RefusalReading>();
	private notes = new Map<string, string>();

	constructor(
		private readonly deps: FixerDecisionDeps,
		private readonly host: DecisionHost,
	) {}

	// -------------------------------------------------------------------------
	// What the render layer reads
	// -------------------------------------------------------------------------

	reading(actionId: string): RefusalReading {
		this.adopt(this.host.snapshot()?.session ?? null);
		return this.readings.get(actionId) ?? { status: "loading" };
	}

	note(actionId: string): string | null {
		this.adopt(this.host.snapshot()?.session ?? null);
		return this.notes.get(actionId) ?? null;
	}

	// -------------------------------------------------------------------------
	// Reading the notes
	// -------------------------------------------------------------------------

	/** Read the current text for every card that offers a decision. Called per load. */
	readAll(): void {
		const snap = this.host.snapshot();
		if (snap === null) return;
		this.adopt(snap.session);
		for (const action of snap.model.doc.actions) {
			const decision = decisionOf(snap, action);
			// A Drop-only decision shows no current text: nothing to read.
			if (decision !== null && decision.kind !== "drop-only") {
				void this.read(snap.session, action, decision);
			}
		}
	}

	/** Re-read one card's current text ("Refresh"). */
	refresh(actionId: string): void {
		const snap = this.host.snapshot();
		if (snap === null) return;
		const target = targetOf(snap, actionId);
		if (target === null || target.decision.kind === "drop-only") return;
		this.adopt(snap.session);
		this.readings.set(actionId, { status: "loading" });
		this.host.render();
		void this.read(snap.session, target.action, target.decision);
	}

	// One read per card at a time: a card that is "loading" offers neither
	// Refresh nor Apply anyway, so no second read can start under this one.
	private async read(session: object, action: Action, decision: ReadableDecision): Promise<void> {
		const reading = await readCurrent((path) => this.deps.readNote(path), action, decision);
		if (this.stale(session)) return;
		this.adopt(session);
		this.readings.set(action.id, reading);
		this.host.render();
	}

	// -------------------------------------------------------------------------
	// Apply anyway
	// -------------------------------------------------------------------------

	applyAnyway(actionId: string): void {
		const snap = this.host.snapshot();
		if (snap === null || this.host.blocked() !== null) return;
		const target = targetOf(snap, actionId);
		if (target === null || !offersApplyAnyway(target.decision)) return;
		const reading = this.reading(actionId);
		if (reading.status !== "ready") return;

		// What the user is looking at when they press the button: this, and
		// nothing read later, becomes the expectation.
		const shown = reading;
		const { session } = snap;
		this.host.confirm(
			CONFIRM_TITLE,
			target.decision.kind === "text-at-top"
				? `Delete ${target.decision.path} with the text between its first two --- lines? ` +
						"Only this note is deleted. Changes that depend on it wait for the next run."
				: `Overwrite the current text in ${target.decision.path} with Tomo's proposal? ` +
						"Only this change is made. Changes that depend on it wait for the next run.",
			() => this.confirmApply(session, actionId, shown),
		);
	}

	private async confirmApply(
		session: object,
		actionId: string,
		shown: Extract<RefusalReading, { status: "ready" }>,
	): Promise<void> {
		// The dialog was open in between: the leaf may show another document, a
		// run may have started, a repair may be pending.
		const snap = this.host.snapshot();
		if (snap === null || snap.session !== session || this.host.blocked() !== null) return;
		const target = targetOf(snap, actionId);
		if (target === null || !offersApplyAnyway(target.decision)) return;
		const { action, decision } = target;
		const { docPath, outcomes } = snap;
		if (!this.host.freeze()) return;

		let outcome: ActionOutcome | null = null;
		let note: string | null = null;
		let cleanedUp = false;
		try {
			// Step 2 — the early answer.
			const now = await readCurrent((path) => this.deps.readNote(path), action, decision);
			if (this.stale(session)) return;
			if (now.status !== "ready" || now.observed.value !== shown.observed.value) {
				this.adopt(session);
				this.readings.set(actionId, now);
				this.notes.set(actionId, CHANGED_AGAIN_TEXT);
				return;
			}

			// Step 3 — the SHOWN text, not `now`. Asked with no await before the
			// write: a run that started since the button was pressed keeps its
			// set file to itself.
			if (this.deps.runActive()) {
				note = RUN_ACTIVE_TEXT;
			} else if (decision.kind === "expectation") {
				try {
					await this.deps.patchAction(docPath, actionId, decision.spec.patch(shown.observed));
				} catch {
					note = SET_CHANGED_TEXT;
				}
				if (this.stale(session)) return;
			}

			// Step 4 — the guard inside the run has the last word.
			if (note === null) {
				try {
					outcome =
						decision.kind === "text-at-top"
							? await this.deps.executeAction(docPath, actionId, { acceptedTextAtTop: shown.observed.value })
							: await this.deps.executeAction(docPath, actionId);
				} catch (err) {
					note = `Apply anyway failed: ${messageOf(err)}`;
				}
				if (this.stale(session)) return;
				if (outcome !== null) note = outcomeNote(outcome, decidedField(decision));

				if (outcome?.kind === "applied" || outcome?.kind === "skipped-already") {
					// The last open action of a set lets the clean-up trash the set.
					cleanedUp = !(await this.deps.docExists(docPath).catch(() => true));
					if (this.stale(session)) return;
				}
			}
		} finally {
			// Unconditional, like the re-run's: the freeze is leaf state, so
			// whichever document is on screen has to see it lifted.
			this.host.unfreeze();
		}

		if (cleanedUp) {
			this.host.showEndState(CLEANED_UP_TEXT);
			return;
		}
		await this.reloadWith(carriedOutcomes(outcomes, actionId, outcome), actionId, note);
	}

	// -------------------------------------------------------------------------
	// Drop
	// -------------------------------------------------------------------------

	async drop(actionId: string): Promise<void> {
		const snap = this.host.snapshot();
		if (snap === null || this.host.blocked() !== null) return;
		if (targetOf(snap, actionId) === null) return;
		const { session, docPath, outcomes } = snap;
		if (!this.host.freeze()) return;

		let note: string | null = null;
		try {
			// Asked with no await before the write, as in Apply anyway: a run
			// started from anywhere else keeps its set file to itself.
			if (this.deps.runActive()) {
				note = RUN_ACTIVE_DROP_TEXT;
			} else {
				const dropped = await this.deps.dropAction(docPath, actionId);
				if (!dropped) note = NOT_DROPPED_TEXT;
			}
		} catch (err) {
			note = `Couldn't drop this change: ${messageOf(err)}`;
		} finally {
			this.host.unfreeze();
		}
		// Stale: the write is done and cannot be taken back, but the document on
		// screen is another one and none of this may show on it.
		if (this.stale(session)) return;

		await this.reloadWith(outcomes, actionId, note);
	}

	// -------------------------------------------------------------------------
	// Shared
	// -------------------------------------------------------------------------

	/**
	 * Reload, then attach `note` to the card — only when the session this very
	 * reload installed is still the one on screen.
	 */
	private async reloadWith(
		outcomes: OutcomeResolution,
		actionId: string,
		note: string | null,
	): Promise<void> {
		const installed = await this.host.reload(outcomes);
		if (installed === null || this.stale(installed)) return;
		if (note === null) return;
		this.adopt(installed);
		this.notes.set(actionId, note);
		this.host.render();
	}

	private stale(session: object): boolean {
		return this.host.snapshot()?.session !== session;
	}

	private adopt(session: object | null): void {
		if (session === this.session) return;
		this.session = session;
		this.readings = new Map();
		this.notes = new Map();
	}
}

function decisionOf(snap: DecisionSnapshot, action: Action): RefusalDecision | null {
	return refusalDecisionFor(
		action,
		outcomeFor(action, snap.outcomes),
		gateFor(action, snap.outcomes),
	);
}

/** The action `actionId` and the decision its card offers, or `null`. */
/** The guard field the card's Apply anyway answered. */
function decidedField(decision: ApplicableDecision): string {
	return decision.kind === "text-at-top" ? "text_at_top" : decision.spec.field;
}

function targetOf(
	snap: DecisionSnapshot,
	actionId: string,
): { readonly action: Action; readonly decision: RefusalDecision } | null {
	const action = snap.model.doc.actions.find((a) => a.id === actionId);
	if (action === undefined) return null;
	const decision = decisionOf(snap, action);
	return decision === null ? null : { action, decision };
}
