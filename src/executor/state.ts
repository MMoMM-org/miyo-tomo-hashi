/**
 * Executor runtime state types.
 *
 * RunState models the executor state machine (idle → preparing → previewing →
 * running → summary | validation-failed). All variants are discriminated by
 * `kind` for exhaustive handling.
 *
 * References: SDD "Application Data Models" section.
 */

import type { ActionKind, InstructionSet } from "../schema/types";

// Re-export for consumers that import from this module.
export type { ActionKind };

// ---------------------------------------------------------------------------
// ExecutionMode
// ---------------------------------------------------------------------------

export type ExecutionMode = "confirm" | "auto-run" | "silent";

// ---------------------------------------------------------------------------
// ActionOutcome — 5 variants, discriminated by `kind`
// ---------------------------------------------------------------------------

export type ActionOutcome =
	| { readonly kind: "applied" }
	| { readonly kind: "skipped-already" }
	| { readonly kind: "skipped-dependency"; readonly dependsOn: string }
	| { readonly kind: "skipped-cancelled" }
	| { readonly kind: "failed"; readonly reason: string; readonly refusal?: Refusal };

/**
 * Marks a `failed` outcome as a guard refusal: the guarded field that no
 * longer matches and the note it was checked in. Never carries a value. The
 * run log keeps only the reason; `parseRefusalReason` rebuilds the marker.
 */
export interface Refusal {
	readonly field: string;
	readonly path: string;
}

/** A `failed` outcome that is a guard refusal. */
export type RefusedOutcome = Extract<ActionOutcome, { kind: "failed" }> & { readonly refusal: Refusal };

/**
 * True for a guard refusal: `failed` with the `refusal` marker (spec 009
 * ADR-2). The marker decides, never the reason text. Lives beside the outcome
 * type so the executor and the UI ask the same question.
 */
export function isRefusal(outcome: ActionOutcome | null | undefined): outcome is RefusedOutcome {
	return outcome?.kind === "failed" && outcome.refusal !== undefined;
}

/**
 * What the refusals in `records` protect, for the one-line texts of the
 * progress banner and the summary hint: a `text_at_top` refusal keeps text
 * at the top of a note, every other refusal keeps a change made since Tomo
 * read the note (#257).
 */
export type RefusalCause = "text-at-top" | "changed" | "mixed";

export function refusalCause(records: readonly ActionRecord[]): RefusalCause {
	let textAtTop = 0;
	let other = 0;
	for (const record of records) {
		if (!isRefusal(record.outcome)) continue;
		if (record.outcome.refusal.field === "text_at_top") textAtTop++;
		else other++;
	}
	if (other === 0 && textAtTop > 0) return "text-at-top";
	return textAtTop === 0 ? "changed" : "mixed";
}

/** How many of `records` ended in a refusal. */
export function countRefusals(records: readonly ActionRecord[]): number {
	let refused = 0;
	for (const record of records) {
		if (isRefusal(record.outcome)) refused++;
	}
	return refused;
}

// ---------------------------------------------------------------------------
// ActionRecord — executor-internal row (wraps an Action from InstructionSet)
// ---------------------------------------------------------------------------

export interface ActionRecord {
	readonly fileId: string;
	readonly id: string;
	readonly kind: ActionKind;
	readonly summary: string;
	// Mutable: set by the executor as each action completes. Other fields are
	// frozen at record-construction time; outcome is the only post-construction
	// state that flows through the run.
	outcome: ActionOutcome | null;
}

// ---------------------------------------------------------------------------
// RunCounts — tallied per-outcome counts plus elapsed duration
// ---------------------------------------------------------------------------

export type RunCounts = Readonly<Record<ActionOutcome["kind"] | "pending", number>> & {
	readonly durationMs: number;
};

/**
 * A run's failures as the UI counts them (spec 009 ADR-2): `counts.failed`
 * holds every failure, refusals included (the run log's totals do the same),
 * so the refusals in `records` are taken out of it. Never negative, also for
 * counts and records that do not come from the same run.
 */
export function splitFailures(
	counts: Pick<RunCounts, "failed">,
	records: readonly ActionRecord[],
): { readonly failed: number; readonly refused: number } {
	const refused = countRefusals(records);
	return { failed: Math.max(0, counts.failed - refused), refused };
}

// ---------------------------------------------------------------------------
// ResolvedSource — a validated _instructions.json file ready for execution
// ---------------------------------------------------------------------------

export interface ResolvedSource {
	readonly fileId: string;
	readonly sourcePath: string;
	readonly instructionSet: InstructionSet;
}

// ---------------------------------------------------------------------------
// ValidationOutcome — returned by the schema validator (Phase 2)
// ---------------------------------------------------------------------------

export type ValidationOutcome =
	| { readonly ok: true; readonly data: InstructionSet }
	| { readonly ok: false; readonly message: string };

// ---------------------------------------------------------------------------
// RunState — 6-variant discriminated union
// ---------------------------------------------------------------------------

export type RunState =
	| { readonly kind: "idle" }
	| {
			readonly kind: "preparing";
			readonly mode: ExecutionMode;
			readonly sources: ResolvedSource[];
	  }
	| {
			readonly kind: "previewing";
			readonly mode: ExecutionMode;
			readonly records: readonly ActionRecord[];
			readonly remaining: number;
			readonly total: number;
			/**
			 * The actions the user dropped (spec 009 F6-AC5): shown in the
			 * preview, never run and not part of `records` or the counts.
			 */
			readonly dropped?: readonly ActionRecord[];
	  }
	| {
			readonly kind: "running";
			readonly mode: ExecutionMode;
			readonly records: readonly ActionRecord[];
			readonly currentIndex: number;
	  }
	| {
			readonly kind: "summary";
			readonly mode: ExecutionMode;
			readonly records: readonly ActionRecord[];
			readonly counts: RunCounts;
			readonly logFilePath: string | null;
	  }
	| {
			readonly kind: "validation-failed";
			readonly mode: ExecutionMode;
			readonly perFileFailures: ReadonlyMap<string, string>;
	  };

// ---------------------------------------------------------------------------
// Clock — injectable time source (for testability)
// ---------------------------------------------------------------------------

export interface Clock {
	now(): Date;
}

// ---------------------------------------------------------------------------
// Readable<T> — read-only Store<T> subset
// ---------------------------------------------------------------------------

export type Readable<T> = import("../util/store").Store<T>;
