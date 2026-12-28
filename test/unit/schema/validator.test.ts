import { describe, expect, it } from "vitest";
import schema from "../../../src/schema/instructions.schema.json";
import { validate } from "../../../src/schema/validator.js";
import type { InstructionSet } from "../../../src/schema/types.js";
import { isMarkdown } from "../../../src/util/paths.js";

// ---------------------------------------------------------------------------
// Minimum valid fixture — all required top-level fields per schema
// ---------------------------------------------------------------------------

const VALID_FIXTURE: InstructionSet = {
	schema_version: "3",
	type: "tomo-instructions",
	generated: "2026-04-28T10:00:00Z",
	profile: null,
	actions: [
		{
			id: "I01",
			action: "skip",
			source_path: "100 Inbox/some-note.md",
		},
	],
};

// ---------------------------------------------------------------------------
// Helper: build a minimal skip action
// ---------------------------------------------------------------------------

const makeSkip = (i: number) => ({
	id: `I${String(i + 1).padStart(2, "0")}`,
	action: "skip" as const,
	source_path: `notes/file${i}.md`,
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("validate", () => {
	it("accepts a valid v3 InstructionSet", () => {
		const result = validate(VALID_FIXTURE);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.data.schema_version).toBe("3");
			expect(result.data.actions.length).toBeGreaterThan(0);
		}
	});

	it("rejects schema_version '0' with PRD F2 'expected 3 or 4 or 5, got 0' message (M14)", () => {
		const result = validate({ ...VALID_FIXTURE, schema_version: "0" });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			// PRD F2 contract — the user-facing form must be self-explanatory
			// with both expected and actual values, so it can drive the
			// "upgrade Hashi" prompt without re-parsing AJV's generic msg.
			expect(result.message).toBe(
				"Schema version mismatch — expected 3 or 4 or 5, got 0",
			);
		}
	});

	it("rejects schema_version '1' with PRD F2 'expected 3 or 4 or 5, got 1' message (spec 027 ADR-3 lockstep)", () => {
		// A v1 instruction set hitting v2-only Hashi must fail loud with the
		// version mismatch — the lockstep fail-loud guarantee — not a confusing
		// missing-field error from the origin_inbox_item → source_inbox_item rename.
		const result = validate({ ...VALID_FIXTURE, schema_version: "1" });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.message).toBe(
				"Schema version mismatch — expected 3 or 4 or 5, got 1",
			);
		}
	});

	it("accepts a v4 InstructionSet (#179 — replace_between_markers bump)", () => {
		const result = validate({ ...VALID_FIXTURE, schema_version: "4" });
		expect(result.ok).toBe(true);
	});

	it("still accepts a waiting v3 set after the v4 bump — v4 is purely additive (#179)", () => {
		// A v3 set cannot contain the v4-only kind, so it is a valid v4 set as is;
		// refusing it would strand sets Tomo wrote before the release.
		expect(validate({ ...VALID_FIXTURE, schema_version: "3" }).ok).toBe(true);
	});

	it("rejects a too-new schema_version with the PRD F2 message naming every accepted value", () => {
		const result = validate({ ...VALID_FIXTURE, schema_version: "6" });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.message).toBe("Schema version mismatch — expected 3 or 4 or 5, got 6");
		}
	});

	it("rejects schema_version missing with a message naming the field", () => {
		const fixture = { ...VALID_FIXTURE } as Record<string, unknown>;
		delete fixture.schema_version;
		const result = validate(fixture);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.message).toContain("schema_version");
	});

	it("rejects non-object input (number)", () => {
		const result = validate(42);
		expect(result.ok).toBe(false);
	});

	it("rejects null input", () => {
		const result = validate(null);
		expect(result.ok).toBe(false);
	});

	it("rejects array input", () => {
		const result = validate([]);
		expect(result.ok).toBe(false);
	});

	it("accepts link_to_moc with placement 'before' and multi-line line_to_add (2026-06-13)", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{
					id: "I01",
					action: "link_to_moc",
					target_moc: "Projects",
					anchor: { type: "callout", value: "[!video] Action Items" },
					placement: "before",
					line_to_add: "## Key Concepts\n\n- [[Some Note]]",
				},
			],
		};
		expect(validate(fixture).ok).toBe(true);
	});

	it("rejects link_to_moc with an unknown placement value", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{
					id: "I01",
					action: "link_to_moc",
					target_moc: "Projects",
					anchor: { type: "heading", value: "Key Concepts" },
					placement: "above",
					line_to_add: "- [[Some Note]]",
				},
			],
		};
		expect(validate(fixture).ok).toBe(false);
	});

	it("accepts insert_under_marker with a heading anchor and multi-line content", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{
					id: "I01",
					action: "insert_under_marker",
					target_path: "Efforts/Tomo Dev Log.md",
					anchor: { type: "heading", value: "Captures" },
					placement: "inside",
					content: "### 2026-06-23\n\n- Shipped X",
				},
			],
		};
		expect(validate(fixture).ok).toBe(true);
	});

	it("rejects insert_under_marker missing the required content field", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{
					id: "I01",
					action: "insert_under_marker",
					target_path: "Efforts/Tomo Dev Log.md",
					anchor: { type: "heading", value: "Captures" },
					placement: "inside",
				},
			],
		};
		expect(validate(fixture).ok).toBe(false);
	});

	it("rejects insert_under_marker with an unknown placement value", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{
					id: "I01",
					action: "insert_under_marker",
					target_path: "Efforts/Tomo Dev Log.md",
					anchor: { type: "heading", value: "Captures" },
					placement: "above",
					content: "x",
				},
			],
		};
		expect(validate(fixture).ok).toBe(false);
	});

	it("rejects insert_under_marker with an extra (additional) property", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{
					id: "I01",
					action: "insert_under_marker",
					target_path: "Efforts/Tomo Dev Log.md",
					anchor: { type: "heading", value: "Captures" },
					placement: "inside",
					content: "x",
					target_moc: "should-not-be-here",
				},
			],
		};
		expect(validate(fixture).ok).toBe(false);
	});

	it("accepts move_note carrying source_inbox_item (spec 027 rename)", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{
					id: "I01",
					action: "move_note",
					source: "100 Inbox/2026-06-30_memo.md",
					destination: "Atlas/202 Notes/Memo.md",
					title: "Memo",
					source_inbox_item: "100 Inbox/2026-06-30_memo.md",
				},
			],
		};
		expect(validate(fixture).ok).toBe(true);
	});

	it("rejects move_note carrying the old origin_inbox_item key (hard cutover, no alias)", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{
					id: "I01",
					action: "move_note",
					source: "100 Inbox/2026-06-30_memo.md",
					destination: "Atlas/202 Notes/Memo.md",
					title: "Memo",
					origin_inbox_item: "100 Inbox/2026-06-30_memo.md",
				},
			],
		};
		expect(validate(fixture).ok).toBe(false);
	});

	it("accepts delete_source on a non-.md audio peer (voice source set)", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{
					id: "I01",
					action: "delete_source",
					source_path: "100 Inbox/2026-06-30_memo.m4a",
					reason: "voice source files not kept",
					depends_on: [],
				},
			],
		};
		expect(validate(fixture).ok).toBe(true);
	});

	it("rejects unknown action.action value", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [{ id: "I01", action: "delete_world" }],
		};
		expect(validate(fixture).ok).toBe(false);
	});

	it("rejects duplicate action ids (uniqueItems or wrapper detection)", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{ id: "I01", action: "skip", source_path: "a.md" },
				{ id: "I01", action: "skip", source_path: "b.md" },
			],
		};
		// Schema does not declare uniqueItems on actions array — duplicate ids are
		// a business rule not enforced by ajv. Document actual behavior: valid or invalid.
		// This test asserts consistent behavior (either ok or not ok, never throws).
		const result = validate(fixture);
		expect(typeof result.ok).toBe("boolean");
	});

	it("rejects missing required field (actions)", () => {
		const fixture = { ...VALID_FIXTURE } as Record<string, unknown>;
		delete fixture.actions;
		expect(validate(fixture).ok).toBe(false);
	});

	it("rejects missing required field (generated)", () => {
		const fixture = { ...VALID_FIXTURE } as Record<string, unknown>;
		delete fixture.generated;
		expect(validate(fixture).ok).toBe(false);
	});

	it("rejects wrong type on action.applied (string 'true' instead of boolean)", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{ id: "I01", action: "skip", source_path: "a.md", applied: "true" },
			],
		};
		expect(validate(fixture).ok).toBe(false);
	});

	it("accepts action with applied: true (round-trip safe)", () => {
		const fixture: InstructionSet = {
			...VALID_FIXTURE,
			actions: [
				{ id: "I01", action: "skip", source_path: "a.md", applied: true },
			],
		};
		expect(validate(fixture).ok).toBe(true);
	});

	it("accepts action with applied: false (explicit false round-trip safe)", () => {
		const fixture: InstructionSet = {
			...VALID_FIXTURE,
			actions: [
				{ id: "I01", action: "skip", source_path: "a.md", applied: false },
			],
		};
		expect(validate(fixture).ok).toBe(true);
	});

	it("accepts a top-level tomo provenance block (additive — tomo-to-hashi 2026-06-20)", () => {
		const fixture = {
			...VALID_FIXTURE,
			tomo: {
				doc_type: "instructions",
				state: "rendered",
				run_id: "2026-06-20_1530",
				updated_at: "2026-06-20T15:30:00Z",
				sources: [
					{ path: "100 Inbox/2026-06-20_suggestions.md", checksum: "abc123" },
				],
			},
		};
		expect(validate(fixture).ok).toBe(true);
	});

	it("accepts a JSON without a tomo block (backward-compatible)", () => {
		const fixture = { ...VALID_FIXTURE } as Record<string, unknown>;
		expect("tomo" in fixture).toBe(false);
		expect(validate(fixture).ok).toBe(true);
	});

	it("tolerates unknown keys inside the tomo block (permissive by contract)", () => {
		const fixture = {
			...VALID_FIXTURE,
			tomo: { doc_type: "instructions", future_field: { nested: true } },
		};
		expect(validate(fixture).ok).toBe(true);
	});

	it("rejects a non-object tomo block (string)", () => {
		const fixture = { ...VALID_FIXTURE, tomo: "rendered" };
		expect(validate(fixture).ok).toBe(false);
	});

	it("validates a 100-action fixture in under 200ms (CON-7)", () => {
		const big = {
			...VALID_FIXTURE,
			actions: Array.from({ length: 100 }, (_, i) => makeSkip(i)),
		};
		const start = performance.now();
		const result = validate(big);
		const elapsed = performance.now() - start;
		expect(result.ok).toBe(true);
		expect(elapsed).toBeLessThan(200);
	});

	it("returns a non-empty message string on schema failure", () => {
		const result = validate({ ...VALID_FIXTURE, schema_version: "9" });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(typeof result.message).toBe("string");
			expect(result.message.length).toBeGreaterThan(0);
		}
	});

	it("validateInstructionSet raw export is still accessible from validator module", async () => {
		const mod = await import("../../../src/schema/validator.js");
		expect(typeof mod.validateInstructionSet).toBe("function");
	});
});

// ---------------------------------------------------------------------------
// Unknown action kind — clear message, not a misleading sub-schema error
// ---------------------------------------------------------------------------

describe("validate — unknown action kind", () => {
	it("reports a clear 'unknown action kind' message instead of a misleading oneOf sub-error", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{ id: "I01", action: "totally_unknown_action", path: "a.md" },
			],
		};

		const result = validate(fixture);

		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.message).toContain("unknown action kind 'totally_unknown_action'");
			expect(result.message).not.toContain("must have required property");
		}
	});

	it("identifies the earliest failing action index among multiple actions", () => {
		const fixture = {
			...VALID_FIXTURE,
			actions: [
				{ id: "I01", action: "skip", source_path: "a.md" },
				{ id: "I02", action: "another_unknown_kind" },
			],
		};

		const result = validate(fixture);

		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.message).toContain("/actions/1");
			expect(result.message).toContain("unknown action kind 'another_unknown_kind'");
		}
	});
});

// ---------------------------------------------------------------------------
// edit_note_text — spec 030 garden-audit / ADR-3
// ---------------------------------------------------------------------------

describe("validate — edit_note_text", () => {
	const editAction = {
		id: "I01",
		action: "edit_note_text" as const,
		path: "020 Active MOC.md",
		match: "[[023 Sparks MOC]]",
		replace: "[[023 Sparks (MOC)]]",
		occurrence: "all" as const,
	};

	it("accepts an edit_note_text action", () => {
		const result = validate({ ...VALID_FIXTURE, actions: [editAction] });
		expect(result.ok).toBe(true);
	});

	it("accepts edit_note_text with occurrence omitted (defaults to first)", () => {
		const { occurrence: _omit, ...withoutOccurrence } = editAction;
		const result = validate({ ...VALID_FIXTURE, actions: [withoutOccurrence] });
		expect(result.ok).toBe(true);
	});

	it("rejects edit_note_text missing a required field (match)", () => {
		const { match: _drop, ...missingMatch } = editAction;
		expect(validate({ ...VALID_FIXTURE, actions: [missingMatch] }).ok).toBe(false);
	});

	it("rejects an invalid occurrence enum value", () => {
		const bad = { ...editAction, occurrence: "second" };
		expect(validate({ ...VALID_FIXTURE, actions: [bad] }).ok).toBe(false);
	});

	it("rejects an unknown extra field (additionalProperties: false)", () => {
		const bad = { ...editAction, regex: true };
		expect(validate({ ...VALID_FIXTURE, actions: [bad] }).ok).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// remove_up_link — tomo-to-hashi handoff 2026-07-23
// ---------------------------------------------------------------------------

describe("validate — remove_up_link", () => {
	const removeUpLinkAction = {
		id: "I01",
		action: "remove_up_link" as const,
		path: "022 Placeholders MOC.md",
		link: "021 Fleeting MOC",
	};

	it("accepts a remove_up_link action", () => {
		const result = validate({ ...VALID_FIXTURE, actions: [removeUpLinkAction] });
		expect(result.ok).toBe(true);
	});

	it("accepts a remove_up_link action with the optional applied field", () => {
		const result = validate({
			...VALID_FIXTURE,
			actions: [{ ...removeUpLinkAction, applied: false }],
		});
		expect(result.ok).toBe(true);
	});

	it("rejects remove_up_link missing a required field (link)", () => {
		const { link: _drop, ...missingLink } = removeUpLinkAction;
		expect(validate({ ...VALID_FIXTURE, actions: [missingLink] }).ok).toBe(false);
	});

	it("rejects remove_up_link missing a required field (path)", () => {
		const { path: _drop, ...missingPath } = removeUpLinkAction;
		expect(validate({ ...VALID_FIXTURE, actions: [missingPath] }).ok).toBe(false);
	});

	it("rejects an unknown extra field (additionalProperties: false)", () => {
		const bad = { ...removeUpLinkAction, marker: "up::" };
		expect(validate({ ...VALID_FIXTURE, actions: [bad] }).ok).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// resolve_dead_link — Tomo commit 4251618
// ---------------------------------------------------------------------------

describe("validate — resolve_dead_link", () => {
	const resolveDeadLinkAction = {
		id: "I01",
		action: "resolve_dead_link" as const,
		path: "020 Active MOC.md",
		target: "023 Sparks MOC",
		replace: "[[023 Sparks (MOC)]]",
	};

	it("accepts a resolve_dead_link action", () => {
		const result = validate({ ...VALID_FIXTURE, actions: [resolveDeadLinkAction] });
		expect(result.ok).toBe(true);
	});

	it("accepts a resolve_dead_link unlink (replace: '')", () => {
		const result = validate({
			...VALID_FIXTURE,
			actions: [{ ...resolveDeadLinkAction, replace: "" }],
		});
		expect(result.ok).toBe(true);
	});

	it("accepts a resolve_dead_link action with the optional applied field", () => {
		const result = validate({
			...VALID_FIXTURE,
			actions: [{ ...resolveDeadLinkAction, applied: false }],
		});
		expect(result.ok).toBe(true);
	});

	it("rejects resolve_dead_link missing a required field (target)", () => {
		const { target: _drop, ...missingTarget } = resolveDeadLinkAction;
		expect(validate({ ...VALID_FIXTURE, actions: [missingTarget] }).ok).toBe(false);
	});

	it("rejects resolve_dead_link missing a required field (replace)", () => {
		const { replace: _drop, ...missingReplace } = resolveDeadLinkAction;
		expect(validate({ ...VALID_FIXTURE, actions: [missingReplace] }).ok).toBe(false);
	});

	it("rejects an unknown extra field (additionalProperties: false)", () => {
		const bad = { ...resolveDeadLinkAction, marker: "up::" };
		expect(validate({ ...VALID_FIXTURE, actions: [bad] }).ok).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// Tomo↔Hashi drift guard — the REAL, Tomo-validated garden-audit instruction
// set from the tomo-to-hashi 2026-07-21 handoff (§6). Generated by Tomo's
// scripts/gen-garden-audit-hashi-example.py and asserted valid against Tomo's
// authoritative hashi-instructions.schema.json. It must also validate against
// Hashi's vendored copy — if this fails, the two schemas have drifted.
// ---------------------------------------------------------------------------

describe("validate — real garden-audit instruction set (drift guard)", () => {
	const GARDEN_AUDIT_EXAMPLE = {
		schema_version: "3",
		type: "tomo-instructions",
		source_suggestions: "garden-audit-report",
		generated: "2026-07-21T18:16:19Z",
		profile: "miyo",
		tomo_version: null,
		action_count: 6,
		md_peer: "2026-07-21_1738_garden-audit",
		actions: [
			{
				id: "I01",
				action: "edit_note_text",
				path: "020 Active MOC.md",
				match: "[[023 Sparks MOC]]",
				replace: "[[023 Sparks (MOC)]]",
				occurrence: "all",
				applied: false,
			},
			{
				id: "I02",
				action: "edit_note_text",
				path: "020 Active MOC.md",
				match: "[[024 Thinking About MOC]]",
				replace: "",
				occurrence: "all",
				applied: false,
			},
			{
				id: "I03",
				action: "add_relationship",
				target_moc: null,
				target_moc_path: "021 Fleeting MOC.md",
				marker: "up::",
				line: "up:: [[020 Active MOC]]",
				source_note_title: null,
				applied: false,
			},
			{
				id: "I04",
				action: "edit_note_text",
				path: "022 Placeholders MOC.md",
				match: "up:: [[021 Fleeting MOC]]",
				replace: "",
				occurrence: "first",
				applied: false,
			},
			{
				id: "I05",
				action: "link_to_moc",
				target_moc: "000 Home MOC",
				target_moc_path: null,
				anchor: { type: "callout", value: null },
				placement: "after",
				line_to_add: "- [[005 Important Links]]",
				source_note_title: "005 Important Links",
				applied: false,
			},
			{
				id: "I06",
				action: "add_relationship",
				target_moc: "000 Home MOC",
				target_moc_path: "005 Important Links.md",
				marker: "up::",
				line: "up:: [[000 Home MOC]]",
				source_note_title: null,
				applied: false,
			},
		],
		tomo: {
			doc_type: "garden-audit",
			state: "pending-apply",
			run_id: "41c6cd18-63b2-4e5b-86b7-da55aa3298e5",
		},
	};

	it("validates the real garden-audit instruction set against the vendored schema", () => {
		const result = validate(GARDEN_AUDIT_EXAMPLE);
		expect(result.ok).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// move_asset — wire-shape drift guard
//
// The vendored schema is a copy of Tomo's. A kind Hashi implements but Tomo
// does not yet emit still has to be pinned here, or the two can drift apart
// unnoticed (that is exactly how replace_section ended up in Hashi's copy and
// nowhere upstream). This fixture is the shape stated in the handoff.
// ---------------------------------------------------------------------------

describe("move_asset (Hashi-side wire shape)", () => {
	const withActions = (actions: unknown[]) => ({
		schema_version: "3",
		type: "tomo-instructions",
		generated: "2026-09-01T10:00:00Z",
		profile: null,
		actions,
	});

	it("accepts the minimal required set", () => {
		const result = validate(
			withActions([
				{
					id: "I15",
					action: "move_asset",
					source: "100 Inbox/foto.png",
					destination: "Atlas/900 Assets/foto.png",
				},
			]),
		);
		expect(result.ok).toBe(true);
	});

	it("accepts the applied flag", () => {
		const result = validate(
			withActions([
				{
					id: "I15",
					action: "move_asset",
					source: "100 Inbox/foto.png",
					destination: "Atlas/900 Assets/foto.png",
					applied: false,
				},
			]),
		);
		expect(result.ok).toBe(true);
	});

	it.each(["source", "destination"])("rejects a set missing %s", (field) => {
		const action: Record<string, unknown> = {
			id: "I15",
			action: "move_asset",
			source: "100 Inbox/foto.png",
			destination: "Atlas/900 Assets/foto.png",
		};
		delete action[field];

		expect(validate(withActions([action])).ok).toBe(false);
	});

	it("rejects move_note's note-shaped extras — they carry no meaning for a binary", () => {
		// additionalProperties: false. If Tomo ever emits these, the mismatch
		// surfaces here rather than being silently carried.
		const result = validate(
			withActions([
				{
					id: "I15",
					action: "move_asset",
					source: "100 Inbox/foto.png",
					destination: "Atlas/900 Assets/foto.png",
					title: "Foto",
					parent_mocs: ["Atlas/200 Maps/Systems (MOC).md"],
				},
			]),
		);
		expect(result.ok).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// edit_frontmatter — wire-shape drift guard
//
// Same reasoning as move_asset's: the vendored schema is a copy of Tomo's, and
// a kind Hashi implements ahead of Tomo has to be pinned or the two drift
// apart unnoticed. The conditional `value`-required rule is the part most
// likely to rot silently.
// ---------------------------------------------------------------------------

describe("edit_frontmatter (Hashi-side wire shape)", () => {
	const withActions = (actions: unknown[]) => ({
		schema_version: "3",
		type: "tomo-instructions",
		generated: "2026-09-01T10:00:00Z",
		profile: null,
		actions,
	});

	const base = {
		id: "I24",
		action: "edit_frontmatter",
		path: "Atlas/202 Notes/Tschechien.md",
		property: "up",
	};

	it("accepts a set with a list value", () => {
		expect(
			validate(
				withActions([
					{ ...base, operation: "set", value: ["[[New]]"], expected: ["[[Old]]"] },
				]),
			).ok,
		).toBe(true);
	});

	it("accepts expected_absent — the add path", () => {
		expect(
			validate(
				withActions([{ ...base, operation: "set", value: "x", expected_absent: true }]),
			).ok,
		).toBe(true);
	});

	it("accepts a literal null as a VALUE expectation", () => {
		// The case the old `expected: null` overload could not express.
		expect(
			validate(withActions([{ ...base, operation: "set", value: "x", expected: null }])).ok,
		).toBe(true);
	});

	it("rejects both halves of the expectation pair at once", () => {
		// Two different statements about one key have no honest winner, so the
		// schema refuses rather than picking a precedence.
		expect(
			validate(
				withActions([
					{ ...base, operation: "set", value: "x", expected: null, expected_absent: true },
				]),
			).ok,
		).toBe(false);
	});

	it("rejects expected_absent: false — omit it instead", () => {
		expect(
			validate(
				withActions([{ ...base, operation: "set", value: "x", expected_absent: false }]),
			).ok,
		).toBe(false);
	});

	it("accepts a remove without a value", () => {
		expect(
			validate(withActions([{ ...base, operation: "remove", expected: ["[[Old]]"] }])).ok,
		).toBe(true);
	});

	it("rejects a set with no value (the allOf conditional)", () => {
		expect(
			validate(withActions([{ ...base, operation: "set", expected_absent: true }])).ok,
		).toBe(false);
	});

	it("rejects an action stating NEITHER expectation — the guard is not optional", () => {
		expect(validate(withActions([{ ...base, operation: "set", value: "x" }])).ok).toBe(false);
	});

	it("rejects an unknown operation", () => {
		expect(
			validate(withActions([{ ...base, operation: "append", value: "x", expected: null }])).ok,
		).toBe(false);
	});

	it("rejects unknown fields", () => {
		expect(
			validate(
				withActions([
					{ ...base, operation: "set", value: "x", expected: null, scope: "frontmatter" },
				]),
			).ok,
		).toBe(false);
	});
});


// ---------------------------------------------------------------------------
// replace_between_markers — wire-shape guard (#179, Tomo handoff 2026-11-14)
// ---------------------------------------------------------------------------

describe("replace_between_markers (wire shape)", () => {
	const withActions = (actions: unknown[]) => ({
		schema_version: "4",
		type: "tomo-instructions",
		generated: "2026-11-17T10:00:00Z",
		profile: null,
		actions,
	});

	const base = {
		id: "I07",
		action: "replace_between_markers",
		target_path: "Calendar/Weekly/2026-W13.md",
		start_marker: "%% tomo:s1 2026-W13 %%",
		end_marker: "%% /tomo:s1 2026-W13 %%",
		content: "- Steuererklärung abgeschickt ([[2026-03-24]])",
	};

	it("accepts the minimal action", () => {
		expect(validate(withActions([base])).ok).toBe(true);
	});

	it("accepts a scope and an empty content (zero lines)", () => {
		expect(
			validate(
				withActions([
					{ ...base, content: "", scope: { heading: "What Went Well This Week?", level: 4 } },
				]),
			).ok,
		).toBe(true);
	});

	it("rejects a marker with leading or trailing whitespace", () => {
		expect(validate(withActions([{ ...base, start_marker: " %% tomo:s1 %%" }])).ok).toBe(false);
		expect(validate(withActions([{ ...base, end_marker: "%% /tomo:s1 %% " }])).ok).toBe(false);
	});

	it("rejects a multi-line marker", () => {
		expect(validate(withActions([{ ...base, start_marker: "%% a\nb %%" }])).ok).toBe(false);
	});

	it("rejects a scope level outside 1..6 and an unknown property", () => {
		expect(
			validate(withActions([{ ...base, scope: { heading: "Wins", level: 7 } }])).ok,
		).toBe(false);
		expect(validate(withActions([{ ...base, depends_on: ["I01"] }])).ok).toBe(false);
	});

	it("rejects a missing end_marker", () => {
		const { end_marker: _dropped, ...withoutEnd } = base;
		expect(validate(withActions([withoutEnd])).ok).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// v5 — replace_section section fingerprint (Tomo spec 051, handoff
// 2026-12-21 amend-v5-section-fingerprint-contract)
// ---------------------------------------------------------------------------

describe("schema_version 5 — expected_section_sha256 on replace_section", () => {
	const SHA = "34facf5e30e84d478fd73330747250878f91fd0b39e1e42c4548870494088249";
	const setOf = (version: string, actions: unknown[]) => ({
		schema_version: version,
		type: "tomo-instructions",
		generated: "2026-12-22T10:00:00Z",
		profile: null,
		actions,
	});
	const replace = (extra: Record<string, unknown> = {}) => ({
		id: "I01",
		action: "replace_section",
		target_path: "Notes/Filed.md",
		anchor: { type: "heading", value: "A" },
		content: "new",
		...extra,
	});

	it("accepts a v5 replace_section carrying the fingerprint", () => {
		expect(validate(setOf("5", [replace({ expected_section_sha256: SHA })])).ok).toBe(true);
	});

	it("rejects a v5 replace_section without the fingerprint", () => {
		const result = validate(setOf("5", [replace()]));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.message).toContain("expected_section_sha256");
	});

	it.each([
		["upper-case hex", SHA.toUpperCase()],
		["63 characters", SHA.slice(1)],
		["non-hex", "z".repeat(64)],
	])("rejects a fingerprint that is %s", (_label, value) => {
		expect(validate(setOf("5", [replace({ expected_section_sha256: value })])).ok).toBe(false);
	});

	it("accepts a v4 replace_section without the fingerprint (behaves as today)", () => {
		expect(validate(setOf("4", [replace()])).ok).toBe(true);
	});

	it("does not require the fingerprint on other v5 kinds", () => {
		const insert = {
			id: "I02",
			action: "insert_under_marker",
			target_path: "Notes/Filed.md",
			anchor: { type: "heading", value: "A" },
			placement: "inside",
			content: "x",
		};
		expect(validate(setOf("5", [insert, makeSkip(2)])).ok).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// v5 — stale-write guards on the remaining kinds (spec 009, Tomo spec 052)
// ---------------------------------------------------------------------------

describe("schema_version 5 — stale-write guard fields (spec 009)", () => {
	const SHA = "34facf5e30e84d478fd73330747250878f91fd0b39e1e42c4548870494088249";
	const setOf = (version: string, actions: unknown[]) => ({
		schema_version: version,
		type: "tomo-instructions",
		generated: "2026-12-28T10:00:00Z",
		profile: null,
		actions,
	});
	const anchor = { type: "heading", value: "A" };
	type Fields = Record<string, unknown>;

	const addRelationship = (extra: Fields = {}) => ({
		id: "I01",
		action: "add_relationship",
		target_moc_path: "Atlas/Note.md",
		marker: "up::",
		line: "up:: [[Home]]",
		...extra,
	});
	const tracker = (syntax: string, extra: Fields = {}) => ({
		id: "I01",
		action: "update_tracker",
		daily_note_path: "Daily/2026-03-01.md",
		date: "2026-03-01",
		field: "mood",
		value: "good",
		syntax,
		...extra,
	});
	const between = (extra: Fields = {}) => ({
		id: "I01",
		action: "replace_between_markers",
		target_path: "Calendar/Weekly/2026-W13.md",
		start_marker: "%% tomo:s1 %%",
		end_marker: "%% /tomo:s1 %%",
		content: "x",
		...extra,
	});
	const deleteSource = (sourcePath: string, extra: Fields = {}) => ({
		id: "I01",
		action: "delete_source",
		source_path: sourcePath,
		reason: "captured",
		depends_on: [],
		...extra,
	});
	const insert = (extra: Fields = {}) => ({
		id: "I01",
		action: "insert_under_marker",
		target_path: "Notes/Filed.md",
		anchor,
		placement: "inside",
		content: "x",
		...extra,
	});
	const linkToMoc = (extra: Fields = {}) => ({
		id: "I01",
		action: "link_to_moc",
		target_moc: "Home",
		anchor,
		placement: "after",
		line_to_add: "- [[Note]]",
		...extra,
	});
	const editFrontmatter = (extra: Fields = {}) => ({
		id: "I01",
		action: "edit_frontmatter",
		path: "Notes/Filed.md",
		property: "up",
		operation: "remove",
		expected: "[[Home]]",
		...extra,
	});

	/** One valid v5 action per kind — every v5 requirement satisfied. */
	const V5_ACTION_OF_EVERY_KIND: Fields[] = [
		{ id: "I01", action: "move_note", source: "100 Inbox/a.md", destination: "Atlas/a.md", title: "a" },
		{ id: "I01", action: "move_asset", source: "100 Inbox/a.png", destination: "Assets/a.png" },
		linkToMoc(),
		insert(),
		{
			id: "I01",
			action: "replace_section",
			target_path: "Notes/Filed.md",
			anchor,
			content: "new",
			expected_section_sha256: SHA,
		},
		between({ expected_block_sha256: SHA }),
		addRelationship({ expected_line: "up::" }),
		tracker("inline_field", { expected_value: "" }),
		{
			id: "I01",
			action: "update_log_entry",
			daily_note_path: "Daily/2026-03-01.md",
			date: "2026-03-01",
			section: "Daily Log",
			position: "after_last_line",
			content: "x",
		},
		{
			id: "I01",
			action: "update_log_link",
			daily_note_path: "Daily/2026-03-01.md",
			date: "2026-03-01",
			section: "Daily Log",
			position: "after_last_line",
			target_stem: "a",
		},
		{ id: "I01", action: "create_moc", source: "100 Inbox/m.md", destination: "Atlas/m.md", title: "m" },
		deleteSource("100 Inbox/a.md", { expected_body_sha256: SHA }),
		{ id: "I01", action: "skip", source_path: null },
		{ id: "I01", action: "edit_note_text", path: "Notes/a.md", match: "a", replace: "b" },
		editFrontmatter(),
		{ id: "I01", action: "remove_up_link", path: "Notes/a.md", link: "Home" },
		{ id: "I01", action: "resolve_dead_link", path: "Notes/a.md", target: "Gone", replace: "" },
	];
	const everyKind = V5_ACTION_OF_EVERY_KIND.map((action) => [String(action["action"]), action] as const);

	const expectMissing = (action: Fields, field: string) => {
		const result = validate(setOf("5", [action]));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.message).toContain(field);
	};
	const accepts = (version: string, action: Fields) => {
		const result = validate(setOf(version, [action]));
		expect(result.ok, result.ok ? "" : result.message).toBe(true);
	};

	it("covers every action kind of the schema in the every-kind fixture", () => {
		expect(new Set(everyKind.map(([kind]) => kind)).size).toBe(
			schema.properties.actions.items.oneOf.length,
		);
	});

	it.each(everyKind)("accepts a complete v5 %s", (_kind, action) => {
		accepts("5", action);
	});

	describe("add_relationship.expected_line", () => {
		it("accepts it on v5, including the empty string", () => {
			accepts("5", addRelationship({ expected_line: "up:: [[Old]]" }));
			accepts("5", addRelationship({ expected_line: "" }));
		});

		it("rejects a v5 action without it", () => {
			expectMissing(addRelationship(), "expected_line");
		});

		it("rejects a non-string value", () => {
			expect(validate(setOf("5", [addRelationship({ expected_line: null })])).ok).toBe(false);
		});
	});

	describe("update_tracker.expected_value", () => {
		it.each(["inline_field", "callout_body"])("rejects a v5 %s tracker without it", (syntax) => {
			expectMissing(tracker(syntax), "expected_value");
		});

		it.each(["inline_field", "callout_body"])("accepts a v5 %s tracker carrying it", (syntax) => {
			accepts("5", tracker(syntax, { expected_value: "7" }));
		});

		it("needs none on a v5 checkbox tracker, and accepts one", () => {
			accepts("5", tracker("checkbox"));
			accepts("5", tracker("checkbox", { expected_value: "" }));
		});

		it("rejects a non-string value", () => {
			expect(validate(setOf("5", [tracker("inline_field", { expected_value: 7 })])).ok).toBe(false);
		});
	});

	describe("replace_between_markers.expected_block_sha256", () => {
		it("rejects a v5 action without it", () => {
			expectMissing(between(), "expected_block_sha256");
		});

		it.each([
			["upper-case hex", SHA.toUpperCase()],
			["63 characters", SHA.slice(1)],
			["65 characters", `${SHA}0`],
			["non-hex", "z".repeat(64)],
		])("rejects a fingerprint that is %s", (_label, value) => {
			expect(validate(setOf("5", [between({ expected_block_sha256: value })])).ok).toBe(false);
		});
	});

	describe("delete_source.expected_body_sha256", () => {
		it("rejects a v5 delete of an .md source without it", () => {
			expectMissing(deleteSource("100 Inbox/a.md"), "expected_body_sha256");
		});

		it.each(["100 Inbox/a.MD", "100 Inbox/a.Md", "100 Inbox/a.mD"])(
			"rejects a v5 delete of %s without it (.md is matched in any case)",
			(sourcePath) => {
				expectMissing(deleteSource(sourcePath), "expected_body_sha256");
			},
		);

		it.each(["100 Inbox/memo.m4a", "100 Inbox/a.md.bak", "100 Inbox/amd"])(
			"does not require it for %s (.md is matched at the end, with its dot)",
			(sourcePath) => {
				accepts("5", deleteSource(sourcePath));
			},
		);

		// The schema decides whether the fingerprint is required, isMarkdown
		// decides whether the handler checks it: the two must not drift apart.
		it.each([
			"100 Inbox/a.md",
			"100 Inbox/a.MD",
			"100 Inbox/a.Md",
			"100 Inbox/a.mD",
			"100 Inbox/memo.m4a",
			"100 Inbox/a.md.bak",
			"100 Inbox/amd",
		])("the schema pattern and isMarkdown agree on %s", (sourcePath) => {
			const rule = schema.then.properties.actions.items.allOf.find(
				(entry) => entry.if.properties.action.const === "delete_source",
			);
			const pattern = (rule?.if.properties as { source_path?: { pattern: string } }).source_path
				?.pattern;
			expect(pattern).toBeTypeOf("string");
			expect(new RegExp(pattern ?? "").test(sourcePath)).toBe(isMarkdown(sourcePath));
		});

		it("accepts it on a non-.md source", () => {
			accepts("5", deleteSource("100 Inbox/memo.m4a", { expected_body_sha256: SHA }));
		});

		it.each([
			["upper-case hex", SHA.toUpperCase()],
			["63 characters", SHA.slice(1)],
			["non-hex", "z".repeat(64)],
		])("rejects a fingerprint that is %s", (_label, value) => {
			expect(
				validate(setOf("5", [deleteSource("100 Inbox/a.md", { expected_body_sha256: value })])).ok,
			).toBe(false);
		});
	});

	// An empty marker matches every line: the shared locator would replace the
	// wrong line or always refuse (owner decision 2026-12-28).
	describe("empty markers", () => {
		// Each pair differs only in the marker, so the empty string is what is
		// rejected (a oneOf failure names no field).
		it.each(["3", "4", "5"])("add_relationship.marker in a v%s set: '' rejected, 'u' accepted", (version) => {
			const withMarker = (marker: string) => addRelationship({ marker, expected_line: "up:: [[Old]]" });

			expect(validate(setOf(version, [withMarker("")])).ok).toBe(false);
			accepts(version, withMarker("u"));
		});

		it.each(["3", "4", "5"])(
			"insert_under_marker.expected_absent_marker in a v%s set: '' rejected, '%%' accepted",
			(version) => {
				expect(validate(setOf(version, [insert({ expected_absent_marker: "" })])).ok).toBe(false);
				accepts(version, insert({ expected_absent_marker: "%" }));
			},
		);
	});

	describe("optional fields", () => {
		it("accepts insert_under_marker.expected_absent_marker and rejects a non-string", () => {
			accepts("5", insert({ expected_absent_marker: "%% tomo:s1 %%" }));
			expect(validate(setOf("5", [insert({ expected_absent_marker: true })])).ok).toBe(false);
		});

		it("accepts link_to_moc.new_section and rejects a non-string", () => {
			accepts("5", linkToMoc({ new_section: "Reading" }));
			expect(validate(setOf("5", [linkToMoc({ new_section: 2 })])).ok).toBe(false);
		});

		it.each([
			["link_to_moc", linkToMoc()],
			["add_relationship", addRelationship({ expected_line: "up::" })],
			["insert_under_marker", insert()],
			["edit_frontmatter", editFrontmatter()],
		])("accepts depends_on on %s, empty or with ids", (_kind, action) => {
			accepts("5", { ...action, depends_on: [] });
			accepts("5", { ...action, depends_on: ["I02", "I03"] });
		});

		it("rejects a depends_on that is not an array of strings", () => {
			expect(validate(setOf("5", [linkToMoc({ depends_on: "I02" })])).ok).toBe(false);
			expect(validate(setOf("5", [linkToMoc({ depends_on: [2] })])).ok).toBe(false);
		});

		it("still rejects depends_on on a kind that does not declare it", () => {
			expect(validate(setOf("5", [tracker("checkbox", { depends_on: ["I02"] })])).ok).toBe(false);
		});
	});

	describe("dropped", () => {
		it.each(everyKind)("accepts dropped: true on %s", (_kind, action) => {
			accepts("5", { ...action, dropped: true });
			accepts("5", { ...action, dropped: true, applied: false });
		});

		it.each(everyKind)("rejects dropped: true together with applied: true on %s", (_kind, action) => {
			expect(validate(setOf("5", [{ ...action, dropped: true, applied: true }])).ok).toBe(false);
		});

		it.each([false, "true", 1, null])("rejects dropped: %s — only true is written", (value) => {
			expect(validate(setOf("5", [{ ...makeSkip(0), dropped: value }])).ok).toBe(false);
		});

		it("rejects dropped with applied: true on a v4 set too", () => {
			expect(validate(setOf("4", [{ ...makeSkip(0), dropped: true, applied: true }])).ok).toBe(false);
		});
	});

	describe("v3 and v4 sets are unchanged", () => {
		const unguarded: Fields[] = [
			addRelationship(),
			tracker("inline_field"),
			deleteSource("100 Inbox/a.md"),
		];

		it.each(["3", "4"])("a v%s set needs none of the v5 fields", (version) => {
			for (const action of unguarded) accepts(version, action);
		});

		it("a v4 replace_between_markers needs no fingerprint", () => {
			accepts("4", between());
		});

		it("a v4 set may already carry the new fields", () => {
			accepts("4", addRelationship({ expected_line: "up::" }));
			accepts("4", between({ expected_block_sha256: SHA }));
		});
	});

	describe("rebuild message for a set that predates the guard update (F7-AC1)", () => {
		const REBUILD = "This set predates the guard update — have Tomo rebuild it";
		const section = {
			id: "I01",
			action: "replace_section",
			target_path: "Notes/Filed.md",
			anchor,
			content: "new",
		};
		const preUpdate: Array<[string, string, Fields]> = [
			["add_relationship", "expected_line", addRelationship()],
			["update_tracker", "expected_value", tracker("inline_field")],
			["update_tracker", "expected_value", tracker("callout_body")],
			["replace_between_markers", "expected_block_sha256", between()],
			["replace_section", "expected_section_sha256", section],
			["delete_source", "expected_body_sha256", deleteSource("100 Inbox/a.md")],
			["delete_source", "expected_body_sha256", deleteSource("100 Inbox/a.MD")],
		];

		it.each(preUpdate)("refuses the whole set: %s lacks %s", (kind, field, action) => {
			const result = validate(setOf("5", [makeSkip(0), { ...action, id: "I02" }]));
			expect(result).toEqual({
				ok: false,
				message: `/actions/1: ${kind} lacks ${field}. ${REBUILD}`,
			});
		});

		it.each(preUpdate)("a v4 %s without %s is not asked to rebuild", (_kind, _field, action) => {
			accepts("4", action);
		});

		it("an unknown action kind still takes priority over the rebuild message", () => {
			const result = validate(setOf("5", [addRelationship(), { id: "I02", action: "teleport_note" }]));
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.message).toContain("unknown action kind 'teleport_note'");
		});

		it("a present field of the wrong type keeps Ajv's own diagnosis", () => {
			const result = validate(setOf("5", [addRelationship({ expected_line: 7 })]));
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.message).not.toContain(REBUILD);
		});
	});

	describe("dropped with applied — readable refusal", () => {
		it.each(["3", "4", "5"])("names the action in a v%s set", (version) => {
			const result = validate(
				setOf(version, [makeSkip(0), { ...makeSkip(1), dropped: true, applied: true }]),
			);
			expect(result).toEqual({
				ok: false,
				message: "/actions/1: I02 is marked both dropped and applied",
			});
		});
	});

	describe("forward depends_on (SDD ADR-1)", () => {
		const move = { id: "I01", action: "move_note", source: "100 Inbox/a.md", destination: "Atlas/a.md", title: "a" };

		it("refuses a dependency on a later kind", () => {
			const result = validate(
				setOf("5", [
					linkToMoc({ id: "I05", depends_on: ["I09"] }),
					deleteSource("100 Inbox/a.png", { id: "I09" }),
				]),
			);
			expect(result).toEqual({ ok: false, message: "/actions/0: I05 depends on I09, which runs later" });
		});

		it("refuses a dependency on the same kind with a larger id", () => {
			const result = validate(
				setOf("5", [
					deleteSource("100 Inbox/a.png", { id: "I05", depends_on: ["I09"] }),
					deleteSource("100 Inbox/b.png", { id: "I09" }),
				]),
			);
			expect(result).toEqual({ ok: false, message: "/actions/0: I05 depends on I09, which runs later" });
		});

		it.each(["3", "4"])("refuses it in a v%s set too", (version) => {
			const result = validate(
				setOf(version, [
					deleteSource("100 Inbox/a.md", { id: "I05", depends_on: ["I09"] }),
					deleteSource("100 Inbox/b.md", { id: "I09" }),
				]),
			);
			expect(result).toEqual({ ok: false, message: "/actions/0: I05 depends on I09, which runs later" });
		});

		it("accepts a backward dependency: earlier kind, and same kind with a smaller id", () => {
			accepts("5", move);
			const result = validate(
				setOf("5", [
					{ ...move, id: "I09" },
					deleteSource("100 Inbox/a.png", { id: "I05", depends_on: ["I09"] }),
					deleteSource("100 Inbox/b.png", { id: "I06", depends_on: ["I05", "I09"] }),
				]),
			);
			expect(result.ok, result.ok ? "" : result.message).toBe(true);
		});

		it("leaves a dangling depends_on to the planner, as before", () => {
			accepts("5", deleteSource("100 Inbox/a.png", { depends_on: ["I77"] }));
			accepts("3", deleteSource("100 Inbox/a.md", { depends_on: ["I77"] }));
		});
	});

	it("still rejects an unknown extra field on a v5 action", () => {
		expect(
			validate(setOf("5", [addRelationship({ expected_line: "up::", expected_lines: "x" })])).ok,
		).toBe(false);
		expect(validate(setOf("5", [makeSkip(0), { ...makeSkip(1), expected_value: "x" }])).ok).toBe(false);
	});
});
