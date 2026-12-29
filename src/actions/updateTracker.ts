/**
 * updateTracker handler — set a tracker field in a daily note.
 *
 * Three sub-modes determined by `action.syntax`:
 *   - inline_field: Dataview inline field anywhere in file. Matches three positions:
 *       (1) line-anchored `<field>:: <value>` — with optional bullet/whitespace prefix
 *       (2) inline-bracketed `[<field>:: <value>]` mid-prose
 *       (3) inline-parenthesized `(<field>:: <value>)` mid-prose
 *     Match priority: line-anchored > bracketed > parenthesized; first occurrence wins
 *     within a position class. The matched form is preserved byte-for-byte on
 *     overwrite — only the value portion is rewritten. Insertion of a new field is
 *     line-anchored only (Hashi never writes new bracketed/parenthesized forms).
 *   - callout_body: `> <field>:: <value>` (double-colon only) inside a named callout
 *     section. Single-colon `> field:` is not a supported variant.
 *   - checkbox:     `- [x] field` / `- [ ] field` — truthy value → checked; falsy → unchecked
 *
 * Multi-word field names (`For Me`, `Learned Words`) are matched literally.
 *
 * Semantics (PRD F4 — revised 2026-04-29 per Tomo format-spec contract):
 *   - Field already at target value → skipped-already (no mutation)
 *   - Field at a different value → applied (overwritten — Tomo's intent wins;
 *     the upstream review step is the approval gate, not Hashi)
 *   - ... unless the action carries `expected_value` (schema v5) and the field
 *     no longer holds it → failed with a refusal, nothing written. A checkbox
 *     is never checked: its own state makes it idempotent.
 *   - Field not found → failed "Tracker field not found: <field>"
 *   - Daily note missing → failed "Daily note missing: <path>"
 *
 * Every mode matches a line without its trailing `\r` and rewrites only that
 * one line, keeping the `\r`, so a CRLF note behaves like an LF note and stays
 * CRLF (Tomo handoff 2026-12-27).
 *
 * The field is located by guards/locators.ts, which the stale-write guard
 * shares (spec 009, ADR-3), on the content vault.process hands over, so lines
 * added to the note after an earlier read cannot shift the rewrite onto the
 * wrong line (#183).
 *
 * [ref: PRD/F4; resolve-inside-process miyo-tomo-hashi#183;
 *  spec 009 PRD/F2-AC4 to F2-AC7]
 */

import type { UpdateTrackerAction } from "../schema/types.js";
import { type HandlerContext } from "./types.js";
import { EXPECTATIONS, expectationFor, guard } from "./guards/expectations.js";
import { keepCr, locateTracker } from "./guards/locators.js";
import { processResolved, type EditOutcome, type ResolvedEdit } from "./processResolved.js";

export async function updateTracker(
	action: UpdateTrackerAction,
	ctx: HandlerContext,
): Promise<EditOutcome> {
	const { vault } = ctx;
	const { daily_note_path } = action;

	if (!(await vault.exists(daily_note_path))) {
		return { kind: "failed", reason: `Daily note missing: ${daily_note_path}` };
	}

	return processResolved(vault, daily_note_path, (current) => setField(current, action));
}

/** `content` with the tracker field set, or the outcome to report without writing. */
function setField(content: string, action: UpdateTrackerAction): ResolvedEdit {
	const { field, value, syntax, section } = action;

	const loc = locateTracker(content, field, syntax, section);
	if (!loc.found) {
		const reason =
			loc.absent === "section"
				? `Section not found: ${section ?? field}`
				: `Tracker field not found: ${field}`;
		return { kind: "failed", reason };
	}

	const lines = content.split("\n");

	if (loc.syntax === "checkbox") {
		// Truthy value → ticked; falsy → unticked.
		const targetChecked = Boolean(value);
		if ((loc.checked.length > 0) === targetChecked) {
			return { kind: "skipped-already" };
		}

		// Ticking needs one line; unticking clears every ticked duplicate, so the
		// note reads as unticked afterwards under the ticked-wins rule.
		const rewrite = targetChecked ? loc.unchecked.slice(0, 1) : loc.checked;
		const replacement = `- [${targetChecked ? "x" : " "}] ${field}`;
		for (const i of rewrite) lines[i] = keepCr(lines[i] ?? "", replacement);
		return lines.join("\n");
	}

	const targetStr = String(value);
	if (loc.value === targetStr) {
		return { kind: "skipped-already" };
	}

	// After "already at the target", before the write (contract order).
	// Observed through the registry, so handler, ledger and Fixer see the same
	// value (ADR-3).
	if (expectationFor(action) !== null) {
		const observed = EXPECTATIONS.update_tracker.observe(content, action);
		// Unreachable while the handler and the registry share the locator.
		if (observed === null) {
			return { kind: "failed", reason: `Tracker field not found: ${field}` };
		}
		const refusal = guard(action, observed);
		if (refusal) return refusal;
	}

	// Overwrite — Tomo's intent wins (PRD F4 revised 2026-04-29). An inline
	// field keeps its matched form; only the value portion is rewritten.
	const line = lines[loc.index] ?? "";
	lines[loc.index] =
		loc.syntax === "inline_field"
			? loc.rewrite(line, targetStr)
			: keepCr(line, `${loc.prefix} ${targetStr}`);
	return lines.join("\n");
}
