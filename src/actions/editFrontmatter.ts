/**
 * editFrontmatter handler — set or remove a YAML property on a note.
 *
 * The only action that edits frontmatter. It exists because nothing else could:
 * `edit_note_text` freezes the block by contract, so a link living in `up:` (or
 * any other key) was unrepairable — and worse, used to report success while
 * leaving the note wrong. See that handler's frontmatter guard.
 *
 * Structural, never textual. All work happens through
 * `VaultFS.processFrontMatter`, which hands over the PARSED object. Literal
 * string surgery on YAML is how documents get corrupted, and is precisely what
 * this kind exists to avoid.
 *
 * The expectation arrives as either `expected: <value>` or
 * `expected_absent: true`; the schema guarantees exactly one. A literal
 * `expected: null` now means "the property holds a YAML null", which the
 * earlier overload could not express (Tomo, 2026-09-01).
 *
 * Optimistic locking: `expected` is compared deep-equal against the value found
 * at the moment of writing. A mismatch fails and writes NOTHING — a vault that
 * changed between report and apply is never silently clobbered. The failure is
 * a guard refusal like those of the other guarded kinds: the reason comes from
 * `refusalReason` and the outcome carries the refusal marker, so the
 * Instruction Fixer — which can edit `expected` and `value` — decides.
 *
 * A consequence worth stating out loud: this handler is NOT idempotent across
 * runs. `expected` names the pre-apply value, so a second run of an action that
 * already applied FAILS — the guard cannot distinguish "we already did this"
 * from "somebody else changed the note", and refusing is the safer of the two
 * readings. Run-level idempotency is the planner's `applied: true` filter, not
 * this comparison.
 *
 * The comparison runs TWICE, on purpose:
 *
 *   1. A pre-check off `readFrontMatter` decides whether to open a write at
 *      all. `processFrontMatter` re-serialises the whole block whether or not
 *      the callback mutates anything, and Obsidian's serialiser does NOT
 *      preserve YAML comments (measured, 2026-09-01) — so entering it only to
 *      then refuse costs the user their comments for nothing. This read is
 *      best-effort: it is cache-backed and can lag, but it only ever errs in
 *      the safe direction, skipping a write that would have succeeded rather
 *      than permitting one that should not.
 *   2. The authoritative comparison inside the callback, against state that
 *      cannot be stale. `metadataCache` is subject to the async-rebuild race
 *      that bit multi-action batches in #68, so the pre-check can never be the
 *      guard — only an optimisation in front of it.
 *
 * Outcomes:
 *   expectation met, value differs   → applied
 *   expectation met, already correct → skipped-already
 *   expectation NOT met              → failed with a refusal, nothing written
 *   not a .md file                   → failed  (processFrontMatter is md-only)
 *   note missing / malformed YAML    → failed
 *
 * [ref: PRD/F4; SDD/Obsidian API Mapping per Action Kind; spec 009 PRD/F6-AC7]
 */

import type { EditFrontmatterAction } from "../schema/types.js";
import type { ActionOutcome } from "../executor/state.js";
import { isMarkdown } from "../util/paths.js";
import { refusalReason } from "./guards/refusal.js";
import type { HandlerContext } from "./types.js";

type EditOutcome = Extract<ActionOutcome, { kind: "applied" | "skipped-already" | "failed" }>;
type EditRefusal = Extract<ActionOutcome, { kind: "failed" }>;

/**
 * Own-property probe. `Object.hasOwn` is ES2022 and this project's tsconfig
 * `lib` stops at ES7, so use the prototype call — and it must be a probe rather
 * than an `in` check or a truthiness test, because `up: null` and `up: false`
 * are values a note may legitimately carry.
 */
function hasKey(obj: Record<string, unknown>, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Structural deep equality over parsed YAML/JSON values. Arrays compare
 * element-wise and order-sensitively — `up: [A, B]` is not `up: [B, A]`, and
 * pretending otherwise would let the guard pass on a note someone reordered.
 * Objects compare by key set and value, key order ignored (YAML mappings are
 * unordered).
 */
function deepEqual(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (a === null || b === null) return false;
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		return a.every((item, i) => deepEqual(item, b[i]));
	}
	if (typeof a !== "object" || typeof b !== "object") return false;
	const ao = a as Record<string, unknown>;
	const bo = b as Record<string, unknown>;
	const aKeys = Object.keys(ao);
	const bKeys = Object.keys(bo);
	if (aKeys.length !== bKeys.length) return false;
	return aKeys.every((k) => hasKey(bo, k) && deepEqual(ao[k], bo[k]));
}

/**
 * The one place the expectation is evaluated, used by both the pre-check and
 * the authoritative in-callback check. Returns the refusal, or `null` when the
 * expectation holds.
 *
 * Shared deliberately: two copies of this comparison would be two chances for
 * the cheap check and the real one to disagree about what "matches" means, and
 * the disagreement would surface as a write that the guard was supposed to
 * stop.
 *
 * The refusal names kind, field and note path only — neither the expected nor
 * the found value, and not their shapes either (spec 009, PRD F6-AC7).
 */
function refuseMismatch(
	fm: Record<string, unknown> | undefined,
	property: string,
	expected: unknown,
	expectAbsent: boolean,
	path: string,
): EditRefusal | null {
	const present = fm !== undefined && hasKey(fm, property);
	const current = present && fm !== undefined ? fm[property] : undefined;
	const matches = expectAbsent ? !present : present && deepEqual(current, expected);
	if (matches) return null;
	const field = expectAbsent ? "expected_absent" : "expected";
	return {
		kind: "failed",
		reason: refusalReason("edit_frontmatter", field, path),
		refusal: { field, path },
	};
}

export async function editFrontmatter(
	action: EditFrontmatterAction,
	ctx: HandlerContext,
): Promise<EditOutcome> {
	const { vault } = ctx;
	const { path, property, operation } = action;

	// Obsidian documents processFrontMatter as "Must be a Markdown file". A
	// .canvas or .base target would throw mid-run; reject it up front instead,
	// same reject-never-repair stance as the move kinds.
	if (!isMarkdown(path)) {
		return {
			kind: "failed",
			reason: `edit_frontmatter only handles markdown notes, got: ${path}`,
		};
	}

	if (!(await vault.exists(path))) {
		return { kind: "failed", reason: "target note missing" };
	}

	// Exactly one of the two is present — the schema enforces it, so this is a
	// read of which form was used, not a precedence decision.
	const expectAbsent = action.expected_absent === true;
	const expected = action.expected;

	// Pre-check: don't open a write we already know we will refuse. See the
	// file header for why this is an optimisation and never the guard.
	try {
		const peek = await vault.readFrontMatter(path);
		const refusal = refuseMismatch(peek, property, expected, expectAbsent, path);
		if (refusal !== null) return refusal;
	} catch {
		// A failed peek is not a failed action — fall through to the
		// authoritative path, which reads the file itself.
	}

	let outcome: EditOutcome = { kind: "applied" };

	try {
		await vault.processFrontMatter(path, (fm) => {
			const present = hasKey(fm, property);
			const current = present ? fm[property] : undefined;

			const refusal = refuseMismatch(fm, property, expected, expectAbsent, path);
			if (refusal !== null) {
				// Mutate nothing. Reaching here means the pre-check disagreed with
				// the truth — a stale cache — so the write is still open and the
				// block will be re-serialised regardless. Nothing we can do about
				// that from inside the callback; the pre-check exists to make this
				// the rare path rather than the normal one.
				outcome = refusal;
				return;
			}

			if (operation === "remove") {
				// Reachable only under `expected_absent: true` — with a value
				// expectation, an absent property has already failed the guard
				// above. So this is NOT re-run protection: re-running an applied
				// remove fails, because `expected` still names the pre-apply value.
				// Idempotency across runs is the planner's `applied: true` filter.
				if (!present) {
					outcome = { kind: "skipped-already" };
					return;
				}
				delete fm[property];
				return;
			}

			if (present && deepEqual(current, action.value)) {
				outcome = { kind: "skipped-already" };
				return;
			}
			fm[property] = action.value;
		});
	} catch (err) {
		// Obsidian raises YAMLParseError on a malformed block. Fail this one
		// action with the reason rather than letting it abort the run.
		const message = err instanceof Error ? err.message : String(err);
		return { kind: "failed", reason: `frontmatter could not be parsed in ${path}: ${message}` };
	}

	return outcome;
}
