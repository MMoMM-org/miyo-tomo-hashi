/**
 * refusalPanel.ts — what a refused action's card shows instead of repair
 * fields (spec 009 T5.3; SDD ADR-7, "User Interface & UX").
 *
 * Why this file exists: a guard refusal is not something the user repairs by
 * editing a target field. The note changed after Tomo read it, and the only
 * honest question is "your text or Tomo's?". This module answers the three
 * things that question needs, and nothing else:
 *
 *   - WHICH decision a card offers (`refusalDecisionFor`): Apply anyway and
 *     Drop for a refused expectation, Drop only for an
 *     `expected_absent_marker` refusal and for every other refusal (a
 *     frontmatter edit: PRD F6-AC5 holds for "any refusal"), nothing for a
 *     failure that is not a refusal (PRD F6-AC8). It reads the `refusal`
 *     marker, never the reason text.
 *   - WHAT is in the note right now (`readCurrent`), through the same
 *     expectation registry the handlers and the ledger use (ADR-3), so the
 *     panel shows exactly the text the guard would compare.
 *   - HOW the panel is drawn (`renderRefusalPanel`): a pure function of its
 *     context, like the rest of the Fixer's render layer.
 *
 * The decisions themselves — the awaits, the writes and their race guards —
 * are in `refusalDecisions.ts`.
 *
 * The panel shows note text; that is its purpose. Nothing read here goes to a
 * notice, the console or a log (PRD F6-AC7).
 */

import { expectationFor, type ExpectationSpec, type Observed } from "../../actions/guards/expectations.js";
import { locateMarkerLine } from "../../actions/guards/locators.js";
import { textAtTopOf } from "../../actions/guards/textAtTop.js";
import { lfView } from "../../actions/processResolved.js";
import type { ActionOutcome } from "../../executor/state.js";
import type { Action } from "../../schema/types.js";

import type { EditGateResult } from "./outcomeSource.js";

/** Card text of a dropped action (SDD, owner 2026-12-27). */
export const DROPPED_TEXT = "You dropped this change. It will not be attempted again.";
/** Panel message when the guarded text is not the text that was shown. */
export const CHANGED_AGAIN_TEXT = "The note changed again — review the new text.";
/** Panel message when Apply anyway met the action's own pending dependency. */
export const DEPENDENCY_TEXT = "Run its dependencies first by applying the set";
/** Why no decision can start while a run is active; also the start of the card's note. */
export const RUN_IN_PROGRESS_TEXT = "A run is in progress";
/** In place of the read line on a panel that shows no current text. */
export const NOT_SHOWN_TEXT = "The current value is not shown here";
/** The header tag of a card that waits for the user's decision. */
export const DECISION_TAG = "needs your decision";

/** What a refused card lets the user decide. */
export type RefusalDecision =
	/** A refused expectation: Apply anyway against the shown text, or Drop. */
	| { readonly kind: "expectation"; readonly spec: ExpectationSpec; readonly path: string }
	/**
	 * A `delete_source` whose note holds text between its first two `---`
	 * lines (#257): Apply anyway deletes it with that text, or Drop.
	 */
	| { readonly kind: "text-at-top"; readonly path: string }
	/** The marker the action would add already has a line: Drop only. */
	| { readonly kind: "absent-marker"; readonly path: string; readonly marker: string }
	/**
	 * A refusal the panel has no current text for — a frontmatter edit, or an
	 * action whose refused expectation is no longer on it: Drop only, and
	 * nothing is read. `path` and `field` are the refusal marker's own.
	 */
	| { readonly kind: "drop-only"; readonly path: string; readonly field: string };

/** The decisions Apply anyway can carry out. */
export type ApplicableDecision = Extract<RefusalDecision, { readonly kind: "expectation" | "text-at-top" }>;

export function offersApplyAnyway(decision: RefusalDecision): decision is ApplicableDecision {
	return decision.kind === "expectation" || decision.kind === "text-at-top";
}

/** The decisions whose panel shows the note's current text. */
export type ReadableDecision = Exclude<RefusalDecision, { readonly kind: "drop-only" }>;

/**
 * The decision `action`'s card offers, or `null` when it offers none: the
 * action is not open for repair, or its outcome is not a refusal.
 *
 * Every refusal offers at least Drop (PRD F6-AC5: "the user drops a refused
 * change", of any kind). The last return is therefore not tied to a kind: it
 * takes whatever refusal the two variants above it did not, so a guard added
 * later is never left without a way out of the set.
 */
export function refusalDecisionFor(
	action: Action,
	outcome: ActionOutcome | null,
	gate: EditGateResult,
): RefusalDecision | null {
	if (gate !== "editable") return null;
	if (outcome === null || outcome.kind !== "failed" || outcome.refusal === undefined) return null;
	const { field } = outcome.refusal;

	if (action.action === "delete_source" && field === "text_at_top") {
		return { kind: "text-at-top", path: action.source_path };
	}

	if (action.action === "insert_under_marker" && field === "expected_absent_marker") {
		const marker = action.expected_absent_marker;
		if (marker !== undefined) return { kind: "absent-marker", path: action.target_path, marker };
	}

	const spec = expectationFor(action);
	if (spec !== null && spec.field === field) {
		return { kind: "expectation", spec, path: spec.path(action) };
	}
	return { kind: "drop-only", path: outcome.refusal.path, field };
}

/** What the panel knows about the guarded place right now. */
export type RefusalReading =
	| { readonly status: "loading" }
	/** `readAt` is epoch milliseconds. */
	| { readonly status: "ready"; readonly observed: Observed; readonly readAt: number }
	/** The note is there, the guarded place is not. */
	| { readonly status: "not-found" }
	| { readonly status: "unreadable" };

/**
 * Read the guarded place of `action`'s note. Never rejects: a note that
 * cannot be read is an answer the panel shows.
 *
 * The content goes to the registry as the handler hands it over: the LF view
 * of a CRLF note for the kinds that edit inside `processResolved`, the raw
 * note for `delete_source`.
 */
export async function readCurrent(
	readNote: (path: string) => Promise<string>,
	action: Action,
	decision: ReadableDecision,
): Promise<RefusalReading> {
	let content: string;
	try {
		content = await readNote(decision.path);
	} catch {
		return { status: "unreadable" };
	}

	const observed = observe(content, action, decision);
	return observed === null
		? { status: "not-found" }
		: { status: "ready", observed, readAt: Date.now() };
}

function observe(content: string, action: Action, decision: ReadableDecision): Observed | null {
	if (decision.kind === "absent-marker") {
		const line = locateMarkerLine(lfView(content), decision.marker);
		return line === null ? null : { text: line.stripped, value: line.stripped };
	}
	if (decision.kind === "text-at-top") {
		const text = textAtTopOf(content);
		return { text, value: text };
	}
	const raw = decision.spec.kind === "delete_source";
	return decision.spec.observe(raw ? content : lfView(content), action);
}

/** What Tomo proposes to put in the guarded place. */
export function proposalText(action: Action): string {
	switch (action.action) {
		case "add_relationship":
			return action.line;
		case "update_tracker":
			return String(action.value);
		case "replace_between_markers":
		case "replace_section":
		case "insert_under_marker":
			return action.content;
		case "delete_source":
			return "(delete this note)";
		case "edit_frontmatter":
			return action.operation === "remove"
				? "(remove this property)"
				: `${action.property}: ${valueText(action.value)}`;
		default:
			return "";
	}
}

/** A frontmatter value as one line: text as it is, anything else as JSON. */
function valueText(value: unknown): string {
	if (typeof value === "string") return value;
	return JSON.stringify(value) ?? "";
}

/** The part of the note the refusal is about, in the user's words. */
function guardedPlace(action: Action): string {
	switch (action.action) {
		case "add_relationship":
			return action.marker;
		case "update_tracker":
			return action.field;
		case "replace_between_markers":
			return `${action.start_marker} … ${action.end_marker}`;
		case "replace_section":
			return action.anchor.value ?? "section";
		case "delete_source":
			return "note text";
		default:
			return "";
	}
}

function headline(action: Action, decision: RefusalDecision): string {
	if (decision.kind === "absent-marker") {
		return `The marker already has a line — ${decision.path} · ${decision.marker}`;
	}
	if (decision.kind === "text-at-top") {
		return `Text between the first two --- lines — ${decision.path}`;
	}
	if (decision.kind === "drop-only") {
		// Only a frontmatter edit names its place; any other refusal that ends
		// here is named by the field the guard refused on.
		const place = action.action === "edit_frontmatter" ? action.property : decision.field;
		return `Changed since Tomo read it — ${decision.path} · ${place}`;
	}
	return `Changed since Tomo read it — ${decision.path} · ${guardedPlace(action)}`;
}

/**
 * Why no decision can be taken right now, or `null`. One definition for the
 * buttons (disabled, with this text as their hint) and for the handlers
 * (which refuse on the same condition).
 */
export function decisionBlockReason(state: {
	readonly running: boolean;
	readonly saving: boolean;
	readonly dirty: boolean;
}): string | null {
	if (state.running) return RUN_IN_PROGRESS_TEXT;
	if (state.saving) return "Saving your repairs";
	// The run reads the set from disk, and the reload after a decision would
	// discard the pending repairs.
	if (state.dirty) return "Save your repairs first";
	return null;
}

/** Everything the panel of one card may see. */
export interface RefusalPanelContext {
	readonly decision: RefusalDecision;
	readonly reading: RefusalReading;
	/** `decisionBlockReason` for the set, or `null`. */
	readonly blocked: string | null;
	onRefresh(): void;
	onApplyAnyway(): void;
	onDrop(): void;
}

/** A hash-guarded region is a block of lines; the others are one line or value. */
function isBlock(decision: RefusalDecision): boolean {
	if (decision.kind === "text-at-top") return true;
	return decision.kind === "expectation" && decision.spec.field.endsWith("_sha256");
}

function currentText(reading: RefusalReading): { readonly text: string; readonly placeholder: boolean } {
	switch (reading.status) {
		case "loading":
			return { text: "Reading the note…", placeholder: true };
		case "not-found":
			return { text: "(no longer in the note)", placeholder: true };
		case "unreadable":
			return { text: "(the note could not be read)", placeholder: true };
		case "ready":
			return reading.observed.text === ""
				? { text: "(empty)", placeholder: true }
				: { text: reading.observed.text, placeholder: false };
	}
}

function renderPane(
	panels: HTMLElement,
	id: string,
	title: string,
	content: { readonly text: string; readonly placeholder: boolean },
	block: boolean,
): void {
	const pane = panels.createDiv({ cls: "hashi-if-refusal-pane" });
	const titleEl = pane.createDiv({ cls: "hashi-if-refusal-pane-title", text: title });
	titleEl.setAttr("id", id);

	const text = block
		? pane.createEl("pre", { cls: "hashi-if-refusal-text", text: content.text })
		: pane.createDiv({ cls: "hashi-if-refusal-text", text: content.text });
	if (block) {
		// A long block scrolls inside the pane; the keyboard has to reach it.
		text.setAttr("tabindex", "0");
		text.setAttr("role", "region");
	}
	text.setAttr("aria-labelledby", id);
	if (content.placeholder) text.addClass("hashi-if-refusal-text--placeholder");
}

function readLabel(reading: RefusalReading): string {
	if (reading.status === "loading") return "Reading…";
	if (reading.status !== "ready") return "Not read";
	if (Date.now() - reading.readAt < 60_000) return "Read just now";
	const at = new Date(reading.readAt);
	const two = (n: number): string => String(n).padStart(2, "0");
	return `Read at ${two(at.getHours())}:${two(at.getMinutes())}`;
}

function decisionButton(
	parent: HTMLElement,
	text: string,
	cls: readonly string[],
	options: { readonly disabled: boolean; readonly hintId: string | null; readonly onClick: () => void },
): void {
	const btn = parent.createEl("button", { cls: ["hashi-se-btn", ...cls], text });
	btn.setAttr("type", "button");
	btn.disabled = options.disabled;
	if (options.hintId !== null) btn.setAttr("aria-describedby", options.hintId);
	btn.addEventListener("click", options.onClick);
}

// Element ids are document-wide, an action id is not: two Fixer leaves can show
// sets that both hold an `I01`, or the same set twice. Each rendered panel
// therefore takes its own number, so `aria-labelledby` / `aria-describedby`
// always point into the panel they are in.
let panelSeq = 0;

/**
 * The panel: what changed and where, the current text beside Tomo's proposal
 * (current first, so it is on top when the panes stack), and the decisions.
 */
export function renderRefusalPanel(parent: HTMLElement, action: Action, ctx: RefusalPanelContext): void {
	const { decision, reading } = ctx;
	const panel = parent.createDiv({ cls: "hashi-if-refusal" });
	panel.createDiv({ cls: "hashi-if-refusal-head", text: headline(action, decision) });

	const block = isBlock(decision);
	const idBase = `hashi-if-refusal-${++panelSeq}-${action.id}`;
	// A Drop-only decision has read nothing: no current text, and so neither
	// a "Current in note" pane nor a Refresh.
	const reads = decision.kind !== "drop-only";
	const panels = panel.createDiv({ cls: "hashi-if-refusal-panels" });
	if (reads) renderPane(panels, `${idBase}-current`, "Current in note", currentText(reading), block);
	const proposal = proposalText(action);
	if (reads || proposal !== "") {
		renderPane(panels, `${idBase}-proposal`, "Tomo proposes", { text: proposal, placeholder: false }, block);
	}

	const hintId = ctx.blocked === null ? null : `${idBase}-hint`;
	const bar = panel.createDiv({ cls: "hashi-if-refusal-actions" });

	if (reads) {
		const read = bar.createDiv({ cls: "hashi-if-refusal-read" });
		read.createSpan({ text: `${readLabel(reading)} · ` });
		const refresh = read.createEl("button", { cls: "hashi-if-refusal-refresh", text: "Refresh" });
		refresh.setAttr("type", "button");
		refresh.disabled = reading.status === "loading";
		refresh.addEventListener("click", () => {
			ctx.onRefresh();
		});
	} else {
		// The same slot, so the buttons stay where they are on every panel.
		bar.createDiv({ cls: "hashi-if-refusal-read", text: NOT_SHOWN_TEXT });
	}

	const buttons = bar.createDiv({ cls: "hashi-if-refusal-buttons" });
	if (offersApplyAnyway(decision)) {
		// Overwrites (or deletes) the user's text: a warning border, never the primary button.
		decisionButton(buttons, "Apply anyway", ["hashi-if-refusal-apply"], {
			// Without a current text there is nothing to apply against.
			disabled: ctx.blocked !== null || reading.status !== "ready",
			hintId,
			onClick: () => {
				ctx.onApplyAnyway();
			},
		});
	}
	decisionButton(buttons, "Drop", ["hashi-se-subtle"], {
		disabled: ctx.blocked !== null,
		hintId,
		onClick: () => {
			ctx.onDrop();
		},
	});

	if (ctx.blocked !== null && hintId !== null) {
		const hint = panel.createDiv({ cls: "hashi-if-refusal-hint", text: ctx.blocked });
		hint.setAttr("id", hintId);
	}
}
