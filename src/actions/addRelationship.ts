/**
 * addRelationship handler — replace a Dataview-marker line in a target MOC
 * with a verbatim `line` value.
 *
 * Locator (guards/locators.ts, shared with the stale-write guard): scan the
 * target MOC top-down for the first line whose stripped content (after an
 * optional `> ` callout prefix, an optional list-item bullet
 * `- `/`* `/`+ `/`1. `, and surrounding whitespace) starts with `marker`.
 * Replace that whole line, preserving any callout prefix AND the
 * list-item bullet — so a `> - up::` Dataview-in-callout list item stays a
 * list item after rewrite.
 *
 * No anchor/section context — the marker IS the locator. Multi-link
 * aggregation (e.g., `related:: [[A]], [[B]], [[C]]`) is done Tomo-side
 * before emission; Hashi only writes `line` verbatim.
 *
 * Idempotency: if the located line already equals the would-be result
 * (callout prefix included when relevant) → skipped-already.
 *
 * The marker line is located on the content vault.process hands over, so
 * lines added to the MOC after an earlier read cannot shift the rewrite onto
 * the wrong line (#183).
 *
 * Stale-write guard (spec 009, schema_version 5): an action that carries
 * `expected_line` replaces the line only while it still reads as Tomo read
 * it, trailing whitespace aside. Order: locate, already done, compare, write.
 *
 * Failure cases:
 *   - target MOC missing       → "Relationship target missing"
 *   - marker line not present  → "Marker not found: <marker>"
 *   - line changed since Tomo read it → refusal on `expected_line`, nothing written
 *
 * [ref: PRD/F4 add_relationship; Tomo docs/instructions-json.md § add_relationship;
 *  resolve-inside-process miyo-tomo-hashi#183; spec 009 PRD/F1-AC1, AC2, AC4, AC5]
 */

import type { AddRelationshipAction } from "../schema/types.js";
import type { HandlerContext } from "./types.js";
import { EXPECTATIONS, expectationFor, guard } from "./guards/expectations.js";
import { locateMarkerLine } from "./guards/locators.js";
import { processResolved, type EditOutcome, type ResolvedEdit } from "./processResolved.js";

export async function addRelationship(
	action: AddRelationshipAction,
	ctx: HandlerContext,
): Promise<EditOutcome> {
	const { vault } = ctx;
	const { target_moc_path } = action;

	if (!(await vault.exists(target_moc_path))) {
		return { kind: "failed", reason: "Relationship target missing" };
	}

	return processResolved(vault, target_moc_path, (current) => rewriteMarkerLine(current, action));
}

/** `content` with the marker line rewritten, or the outcome to report without writing. */
function rewriteMarkerLine(content: string, action: AddRelationshipAction): ResolvedEdit {
	const { marker, line } = action;
	const loc = locateMarkerLine(content, marker);
	if (loc === null) {
		return { kind: "failed", reason: `Marker not found: ${marker}` };
	}

	// Reconstruct the structural prefix, normalizing whitespace to canonical
	// form: callout prefix → "> " (single space), list bullet → token + single
	// space. Whitespace variation in the source line is treated as cosmetic;
	// the bullet token itself (`-`/`*`/`+`/`1.`) is preserved so list items
	// stay list items.
	// Compared and written without the `\r` a CRLF line carries after the
	// split on `\n`; the `\r` is put back so a CRLF note stays CRLF.
	const lines = content.split("\n");
	const current = lines[loc.index] ?? "";
	const cr = current.endsWith("\r") ? "\r" : "";
	const newLine = `${loc.inCallout ? "> " : ""}${loc.bullet}${line}`;
	if (current === `${newLine}${cr}`) {
		return { kind: "skipped-already" };
	}

	// Stale-write guard (spec 009), after "already done" and before the write.
	// Observed through the registry, so handler, ledger and Fixer see the same
	// line (ADR-3).
	if (expectationFor(action) !== null) {
		// A guarded line that already reads as proposed is done, whatever
		// spacing its prefix has: nothing of the user's is left to overwrite.
		if (loc.stripped === line.trimEnd()) {
			return { kind: "skipped-already" };
		}
		const observed = EXPECTATIONS.add_relationship.observe(content, action);
		// Unreachable while the handler and the registry share the locator.
		if (observed === null) {
			return { kind: "failed", reason: `Marker not found: ${marker}` };
		}
		const refusal = guard(action, observed);
		if (refusal !== null) {
			return refusal;
		}
	}

	lines[loc.index] = `${newLine}${cr}`;
	return lines.join("\n");
}
