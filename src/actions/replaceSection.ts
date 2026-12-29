/**
 * replaceSection handler — OVERWRITE the body of a heading section in an
 * arbitrary vault note. The deliberate counterpart to `insert_under_marker`:
 * where insert appends and never replaces, `replace_section` writes over the
 * section body. Breaking the "append, never replace" invariant is the whole
 * point of the action, so it is explicit and opt-in (its own action kind)
 * rather than a mode on an insert. (Tomo handoff 2026-06-25.)
 *
 * Heading-scoped for v1: the `anchor` must be `heading`. The replaced range is
 * the section body — the line after the heading down to the next heading of
 * same-or-higher level, or EOF — exactly the range `insert_under_marker`'s
 * `inside`-on-heading computes (reuses sectionLocator). The heading line itself
 * is preserved.
 *
 * The heading must be unambiguous: when its text occurs more than once
 * (outside code fences and frontmatter) the action fails without a write
 * (Tomo handoff 2026-12-21, Ask 2.4). Replacement lines take the note's line
 * endings (CRLF stays CRLF).
 *
 * Section fingerprint (schema_version 5, Tomo spec 051): when the action
 * carries `expected_section_sha256`, the body span is hashed on the content
 * `vault.process` hands over and compared. A mismatch means the user edited
 * the section after Tomo read it, so the action is refused and nothing is
 * written (ADR-029 §4: no component overwrites data). The handler checks
 * whenever the field is present; the schema makes it required for v5 sets.
 *
 * Order (Tomo spec 052 contract §1, spec 009 ADR-3): locate the section, then
 * "body already equals content" (skipped-already), then the fingerprint, then
 * the write. So a second run of an applied set is skipped, not refused. Where
 * the section is and what is hashed come from the expectation registry
 * (guards/expectations.ts), the same lookup the ledger and the Fixer use.
 *
 * Behaviour guarantees:
 *   - Modify-only, never create — missing `target_path` fails gracefully.
 *   - Null value / non-heading anchor / anchor-not-found → fail gracefully,
 *     never a blind write.
 *   - Body already byte-identical to `content` → skipped-already (no rewrite).
 *
 * Anchor resolution reads file content, NOT the async metadataCache — same
 * race discipline as link_to_moc. [miyo-tomo-hashi#68] The section resolves
 * INSIDE the `vault.process` callback on the content it hands over
 * (processResolved), so a range from an earlier read never overwrites lines of
 * a note that changed since; a heading that no longer resolves fails without a
 * write. [#180]
 *
 * [ref: Tomo handoff 2026-06-25 block-anchor-and-replace-section; Tomo spec
 *  024-tag-handler-framework]
 */

import type { ReplaceSectionAction } from "../schema/types.js";
import { type HandlerContext } from "./types.js";
import { processResolved, type EditOutcome, type ResolvedEdit } from "./processResolved.js";
import { matchLineEndings, replaceLines } from "./blockInsert.js";
import { EXPECTATIONS, guard } from "./guards/expectations.js";
import { locateSectionBody } from "./guards/locators.js";

type ReplaceOutcome = EditOutcome;

export async function replaceSection(
	action: ReplaceSectionAction,
	ctx: HandlerContext,
): Promise<ReplaceOutcome> {
	const { vault } = ctx;
	const path = action.target_path;

	if (!(await vault.exists(path))) {
		return { kind: "failed", reason: "target note missing" };
	}

	const value = action.anchor.value;
	if (value === null) {
		return { kind: "failed", reason: "anchor not found (null value)" };
	}

	if (action.anchor.type !== "heading") {
		return { kind: "failed", reason: "replace_section v1 supports heading anchors only" };
	}

	return processResolved(vault, path, (current) => replaceBody(current, action, value));
}

/** `content` with the section body replaced, or the outcome to report without writing. */
function replaceBody(
	content: string,
	action: ReplaceSectionAction,
	value: string,
): ResolvedEdit {
	const section = locateSectionBody(content, value);
	if (!section.found) return { kind: "failed", reason: section.reason };

	// Byte-identical body → no-op, before the fingerprint: a section that
	// already holds the new text is done, whatever it hashed to when Tomo read it.
	const newLines = matchLineEndings(content, action.content.split("\n"));
	const existing = section.lines;
	if (existing.length === newLines.length && existing.every((l, i) => l === newLines[i])) {
		return { kind: "skipped-already" };
	}

	// The registry finds the section through `locateSectionBody` as well, so it
	// observes the lines located above; `null` is unreachable while the handler
	// and the registry share the locator.
	const observed = EXPECTATIONS.replace_section.observe(content, action);
	if (observed === null) return { kind: "failed", reason: `anchor not found: ${value}` };
	const refusal = guard(action, observed);
	if (refusal) return refusal;

	return replaceLines(content, section.startLine, section.endLine, newLines);
}
