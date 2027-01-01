// Pins the refusal reason text and its round trip: the run log carries a
// refusal only as this text, so builder and parser must not drift (ADR-2).

import { describe, expect, it } from "vitest";
import { parseRefusalReason, refusalReason } from "../../../../src/actions/guards/refusal.js";
import type { ActionOutcome } from "../../../../src/executor/state.js";

const GUARDED_PAIRS = [
	["add_relationship", "expected_line"],
	["update_tracker", "expected_value"],
	["replace_between_markers", "expected_block_sha256"],
	["replace_section", "expected_section_sha256"],
	["delete_source", "expected_body_sha256"],
	["delete_source", "text_at_top"],
	["insert_under_marker", "expected_absent_marker"],
	["edit_frontmatter", "expected"],
	["edit_frontmatter", "expected_absent"],
] as const;

const SUFFIX = " changed since Tomo read it — decide in the Instruction Fixer";
const TEXT_AT_TOP_SUFFIX = " has text between its first two --- lines — decide in the Instruction Fixer";
const suffixOf = (field: string): string => (field === "text_at_top" ? TEXT_AT_TOP_SUFFIX : SUFFIX);

const PATHS = [
	"a.md",
	"My Notes/a b.md",
	"x — y.md",
	"Ünïcødé/日記.md",
	"it changed since Tomo read it/a in b.md",
	"update_tracker refused: expected_value in x.md",
	`nested${SUFFIX}.md`,
	`nested${TEXT_AT_TOP_SUFFIX}.md`,
];

const CASES = GUARDED_PAIRS.flatMap(([kind, field]) => PATHS.map((path) => [kind, field, path] as const));

describe("refusalReason", () => {
	it("builds exactly the text of the SDD example", () => {
		expect(refusalReason("update_tracker", "expected_value", "Daily/2026-03-01.md")).toBe(
			"update_tracker refused: expected_value in Daily/2026-03-01.md changed since Tomo read it — decide in the Instruction Fixer",
		);
	});

	it.each(CASES)("is made of kind, field and path only: %s / %s / %s", (kind, field, path) => {
		expect(refusalReason(kind, field, path)).toBe(`${kind} refused: ${field} in ${path}${suffixOf(field)}`);
	});

	it("says what it found for text at the top of a note (#257)", () => {
		expect(refusalReason("delete_source", "text_at_top", "100 Inbox/a.md")).toBe(
			"delete_source refused: text_at_top in 100 Inbox/a.md has text between its first two --- lines — decide in the Instruction Fixer",
		);
	});
});

describe("parseRefusalReason", () => {
	it("recovers field and path of the SDD example", () => {
		const text = refusalReason("update_tracker", "expected_value", "Daily/2026-03-01.md");
		expect(parseRefusalReason(text)).toEqual({ field: "expected_value", path: "Daily/2026-03-01.md" });
	});

	it.each(CASES)("round trips %s / %s / %s", (kind, field, path) => {
		expect(parseRefusalReason(refusalReason(kind, field, path))).toEqual({ field, path });
	});

	it("returns null when the finding does not belong to the field", () => {
		expect(parseRefusalReason(`delete_source refused: text_at_top in a.md${SUFFIX}`)).toBeNull();
		expect(parseRefusalReason(`delete_source refused: expected_body_sha256 in a.md${TEXT_AT_TOP_SUFFIX}`)).toBeNull();
	});

	it.each([
		"Marker not found: up::",
		"Section not found: Tracker",
		"Tracker field not found: mood",
		"Daily note missing: Daily/2026-03-01.md",
		"Relationship target missing",
		"target note missing",
		"start marker not found",
		"end marker duplicated or out of order",
		"anchor not found: Log",
		"ambiguous anchor: heading 'Log' occurs 2 times",
		"Source missing — nothing to move",
		"frontmatter could not be parsed in a.md: bad indentation",
	])("returns null for today's failure text: %s", (text) => {
		expect(parseRefusalReason(text)).toBeNull();
	});

	const valid = refusalReason("update_tracker", "expected_value", "a.md");

	it.each([
		["empty text", ""],
		["suffix cut off", valid.slice(0, -1)],
		["text before the kind", `x ${valid}`],
		["text after the suffix", `${valid}.`],
		["a line before", `note\n${valid}`],
		["no path", `update_tracker refused: expected_value in ${SUFFIX}`],
		["no field", `update_tracker refused:  in a.md${SUFFIX}`],
		["unknown kind", `move_note refused: expected_value in a.md${SUFFIX}`],
		["unguarded kind", `update_log_entry refused: expected_value in a.md${SUFFIX}`],
		["unknown field", `update_tracker refused: value in a.md${SUFFIX}`],
		["field of another kind", `update_tracker refused: expected_line in a.md${SUFFIX}`],
		["inherited object key as kind", `constructor refused: name in a.md${SUFFIX}`],
		["other case", valid.toUpperCase()],
	])("returns null for %s", (_label, text) => {
		expect(parseRefusalReason(text)).toBeNull();
	});
});

describe("ActionOutcome refusal marker", () => {
	it("a failed outcome carries the parsed marker next to its reason", () => {
		const reason = refusalReason("delete_source", "expected_body_sha256", "Inbox/a b.md");
		const refusal = parseRefusalReason(reason);
		const outcome: ActionOutcome = { kind: "failed", reason, ...(refusal ? { refusal } : {}) };
		expect(outcome).toEqual({
			kind: "failed",
			reason,
			refusal: { field: "expected_body_sha256", path: "Inbox/a b.md" },
		});
	});
});
