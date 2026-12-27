/**
 * removeUpLink handler — remove ONE link from a note's `up::` line while
 * preserving the field itself.
 *
 * Locator: reuses addRelationship's marker/callout/bullet locator (same
 * `CALLOUT_PREFIX_RE`/`LIST_BULLET_RE` shapes) with the literal marker
 * `up::` — not parameterized, since remove_up_link is up:: specific.
 *
 * Removal: the first link on the located line whose target is the stem —
 * `[[X]]` or the aliased `[[X|name]]` — is cut out together with ONE
 * separator (the comma before it, else the comma after it). Everything else
 * on the line stays as written: plain text, spacing, prefix, the `\r` of a
 * CRLF note (Tomo handoff 2026-12-27; the line used to be rebuilt from its
 * links alone, dropping text such as "see also"):
 *   - "up:: [[A]], [[X]]" → "up:: [[A]]"       (drop trailing X)
 *   - "up:: [[X]], [[A]]" → "up:: [[A]]"       (drop leading X)
 *   - "up:: [[A]], [[X]], [[B]]" → "up:: [[A]], [[B]]" (drop middle X)
 *   - "up:: see also [[A]], [[X]]" → "up:: see also [[A]]"
 *
 * Field preservation: when the removed link was the only one, the
 * reconstructed line is `up:: ` (marker + canonical single space + empty
 * value) — the line is NEVER deleted. `up::` is a required structural
 * field; an emptied `up::` correctly resurfaces the note as unparented on
 * the next garden-audit scan, whereas deleting the line would drop the
 * note from the structure model entirely.
 *
 * Outcome convention (documented per the Tomo contract 2026-07-23): unlike
 * `addRelationship`, which treats "marker not found" as a `failed` outcome
 * (a target MOC is expected to already carry a navigable line for that
 * action), this handler treats BOTH "no up:: line" and "link not present
 * on the up:: line" as `skipped-already` — mirroring `editNoteText`'s
 * "match not found is a no-op success" convention. remove_up_link is about
 * reaching an end state (link gone from up::); if that state already
 * holds — including the idempotent re-run case — re-running the action
 * must not fail the batch. Only a missing target note is `failed`.
 *
 * The up:: line is located on the content vault.process hands over, so lines
 * added to the note after an earlier read cannot shift the rewrite onto the
 * wrong line (#183).
 *
 * [ref: tomo-to-hashi handoff 2026-07-23 remove_up_link;
 * src/actions/addRelationship.ts locator; src/actions/editNoteText.ts
 * skipped-already convention; resolve-inside-process miyo-tomo-hashi#183]
 */

import type { RemoveUpLinkAction } from "../schema/types.js";
import type { HandlerContext } from "./types.js";
import { processResolved, type EditOutcome, type ResolvedEdit } from "./processResolved.js";

const UP_MARKER = "up::";
const CALLOUT_PREFIX_RE = /^>\s*/;
const LIST_BULLET_RE = /^([-*+]|\d+\.)\s+/;
/** A wikilink; group 1 is its target, without an `|alias`. */
const LINK_RE = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;
const SEPARATOR_BEFORE_RE = /\s*,\s*$/;
const SEPARATOR_AFTER_RE = /^\s*,\s*/;

interface UpLineLocation {
	readonly matchIdx: number;
	readonly head: string; // the raw line up to and including the "up::" marker
	readonly valuePart: string; // the raw line after the marker, without a trailing \r
	readonly cr: string; // "\r" in a CRLF note, else ""
}

export async function removeUpLink(
	action: RemoveUpLinkAction,
	ctx: HandlerContext,
): Promise<EditOutcome> {
	const { vault } = ctx;
	const { path, link } = action;

	if (!(await vault.exists(path))) {
		return { kind: "failed", reason: "target note missing" };
	}

	return processResolved(vault, path, (current) => dropLink(current, link));
}

/** `content` with `link` removed from its up:: line, or the outcome to report without writing. */
function dropLink(content: string, link: string): ResolvedEdit {
	const located = locateUpLine(content);
	if (located === null) {
		// No up:: line at all — nothing to do.
		return { kind: "skipped-already" };
	}

	const value = withoutLink(located.valuePart, link);
	if (value === null) {
		// Link already absent (idempotent re-run, or simply never present).
		return { kind: "skipped-already" };
	}

	const lines = content.split("\n");
	lines[located.matchIdx] = `${located.head}${value}${located.cr}`;
	return lines.join("\n");
}

/**
 * `valuePart` without its first link to `link` and one adjoining separator,
 * or null when no link on the line targets `link`. An emptied value becomes
 * a single space, so the field stays as `up:: `.
 */
function withoutLink(valuePart: string, link: string): string | null {
	LINK_RE.lastIndex = 0;
	let m: RegExpExecArray | null;
	while ((m = LINK_RE.exec(valuePart)) !== null) {
		if ((m[1] ?? "").trim() !== link) continue;

		let start = m.index;
		let end = m.index + m[0].length;
		const sepBefore = SEPARATOR_BEFORE_RE.exec(valuePart.slice(0, start));
		const sepAfter = SEPARATOR_AFTER_RE.exec(valuePart.slice(end));
		if (sepBefore !== null) start -= sepBefore[0].length;
		else if (sepAfter !== null) end += sepAfter[0].length;

		const rest = valuePart.slice(end);
		const before = valuePart.slice(0, start);
		const value = rest.trim() === "" ? before.trimEnd() : before + rest;
		return value.trim() === "" ? " " : value;
	}
	return null;
}

/**
 * Scan the note top-down for the first line whose stripped content (after
 * an optional `> ` callout prefix and an optional list-item bullet) starts
 * with the literal `up::` marker. Same locator shape as addRelationship.
 */
function locateUpLine(content: string): UpLineLocation | null {
	const lines = content.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		const cr = line.endsWith("\r") ? "\r" : "";
		const raw = cr === "" ? line : line.slice(0, -1);
		const calloutMatch = CALLOUT_PREFIX_RE.exec(raw);
		const afterCallout = (calloutMatch !== null ? raw.slice(calloutMatch[0].length) : raw).trimStart();
		const bulletMatch = LIST_BULLET_RE.exec(afterCallout);
		const stripped = bulletMatch !== null ? afterCallout.slice(bulletMatch[0].length) : afterCallout;
		if (stripped.startsWith(UP_MARKER)) {
			const markerEnd = raw.length - stripped.length + UP_MARKER.length;
			return {
				matchIdx: i,
				head: raw.slice(0, markerEnd),
				valuePart: raw.slice(markerEnd),
				cr,
			};
		}
	}
	return null;
}
