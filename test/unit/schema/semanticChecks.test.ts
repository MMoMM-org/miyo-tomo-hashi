import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import schema from "../../../src/schema/instructions.schema.json";
import {
	findDroppedAndApplied,
	findForwardDependency,
	findMissingV5Field,
	findSemanticError,
	V5_REQUIRED_FIELDS,
	type V5RequiredField,
} from "../../../src/schema/semanticChecks.js";
import { isMarkdown } from "../../../src/util/paths.js";

type Fields = Record<string, unknown>;

const setOf = (version: string, actions: unknown[]) => ({
	schema_version: version,
	type: "tomo-instructions",
	generated: "2026-12-28T10:00:00Z",
	profile: null,
	actions,
});

const REBUILD = "This set predates the guard update — have Tomo rebuild it";

// ---------------------------------------------------------------------------
// The required-field table exists twice: as the schema's if/then and as
// V5_REQUIRED_FIELDS. These tests fail on any difference between the two.
// ---------------------------------------------------------------------------

interface SchemaCondition {
	readonly if: {
		readonly properties: Record<string, { const?: string; not?: { const?: string }; pattern?: string }>;
		readonly required: readonly string[];
	};
	readonly then: { readonly required: readonly string[] };
}

const v5Gate = schema as unknown as {
	if: { properties: { schema_version: { const: string } }; required: string[] };
	then: { properties: { actions: { items: { allOf: SchemaCondition[] } } } };
};
const schemaConditions = v5Gate.then.properties.actions.items.allOf;

/** Read one schema `if/then` as a table row; throw on a shape the table cannot express. */
function rowFromSchema(condition: SchemaCondition): V5RequiredField {
	const { action, ...others } = condition.if.properties;
	const kind = action?.const;
	if (typeof kind !== "string") throw new Error("if/then without an action const");
	if (condition.then.required.length !== 1) throw new Error(`${kind}: expected one required field`);
	const field = condition.then.required[0] as string;

	const otherNames = Object.keys(others);
	const base = { kind, field } as V5RequiredField;
	if (otherNames.length === 0) {
		expect(condition.if.required).toEqual(["action"]);
		return base;
	}
	if (otherNames.length > 1) throw new Error(`${kind}: more than one condition property`);
	const property = otherNames[0] as string;
	const rule = others[property] ?? {};

	if (typeof rule.not?.const === "string" && Object.keys(rule).length === 1) {
		// An absent property must not excuse the action.
		expect(condition.if.required).toEqual(["action"]);
		return { ...base, unless: { property, equals: rule.not.const } };
	}
	if (typeof rule.pattern === "string" && Object.keys(rule).length === 1) {
		// An absent property must not include the action.
		expect([...condition.if.required].sort()).toEqual(["action", property].sort());
		return { ...base, onlyWhen: { property, pattern: rule.pattern } };
	}
	throw new Error(`${kind}: condition on ${property} has a shape the table cannot express`);
}

const byKind = (a: V5RequiredField, b: V5RequiredField) => a.kind.localeCompare(b.kind);

describe("V5_REQUIRED_FIELDS mirrors the schema's if/then", () => {
	it("the schema applies its requirements to schema_version 5 only", () => {
		expect(v5Gate.if.properties.schema_version.const).toBe("5");
		expect(v5Gate.if.required).toEqual(["schema_version"]);
	});

	it("has the same rows as the schema, conditions included", () => {
		const fromSchema = schemaConditions.map(rowFromSchema).sort(byKind);
		expect([...V5_REQUIRED_FIELDS].sort(byKind)).toEqual(fromSchema);
	});

	it("names each kind once", () => {
		const kinds = V5_REQUIRED_FIELDS.map((row) => row.kind);
		expect(new Set(kinds).size).toBe(kinds.length);
	});

	// Behavioural diff: the pre-scan and the schema's own if/then must give the
	// same verdict on the same action, also where a condition property is
	// absent, oddly cased or of the wrong type.
	const ajv = new Ajv2020({ allErrors: true, allowUnionTypes: true });
	const schemaAccepts = ajv.compile({ allOf: schemaConditions });

	const cases: Fields[] = [];
	for (const row of V5_REQUIRED_FIELDS) {
		const variants: Fields[] = [{}];
		if (row.unless) {
			variants.push({ [row.unless.property]: row.unless.equals });
			variants.push({ [row.unless.property]: "inline_field" });
			variants.push({ [row.unless.property]: 7 });
		}
		if (row.onlyWhen) {
			for (const value of ["a.md", "a.MD", "a.Md", "memo.m4a", "a.md.bak", "md", 7, null]) {
				variants.push({ [row.onlyWhen.property]: value });
			}
		}
		for (const variant of variants) {
			cases.push({ action: row.kind, ...variant });
			cases.push({ action: row.kind, ...variant, [row.field]: "x" });
			cases.push({ action: row.kind, ...variant, [row.field]: null });
		}
	}
	cases.push({ action: "skip" }, { action: "move_note" }, {});

	it.each(cases.map((action) => [JSON.stringify(action), action] as const))(
		"agrees with the schema on %s",
		(_label, action) => {
			const prescanAccepts = findMissingV5Field(setOf("5", [action])) === null;
			expect(prescanAccepts).toBe(schemaAccepts(action));
		},
	);

	it("the delete_source pattern agrees with isMarkdown", () => {
		const pattern = V5_REQUIRED_FIELDS.find((row) => row.kind === "delete_source")?.onlyWhen?.pattern;
		expect(pattern).toBeDefined();
		for (const path of ["a.md", "a.MD", "dir/a.mD", "memo.m4a", "a.md.bak", "a.png"]) {
			expect(new RegExp(pattern as string).test(path), path).toBe(isMarkdown(path));
		}
	});
});

// ---------------------------------------------------------------------------
// findMissingV5Field
// ---------------------------------------------------------------------------

describe("findMissingV5Field", () => {
	const missing: Array<[string, string, Fields]> = [
		["add_relationship", "expected_line", { id: "I01", action: "add_relationship" }],
		["update_tracker", "expected_value", { id: "I01", action: "update_tracker", syntax: "inline_field" }],
		["update_tracker", "expected_value", { id: "I01", action: "update_tracker", syntax: "callout_body" }],
		["replace_between_markers", "expected_block_sha256", { id: "I01", action: "replace_between_markers" }],
		["replace_section", "expected_section_sha256", { id: "I01", action: "replace_section" }],
		["delete_source", "expected_body_sha256", { id: "I01", action: "delete_source", source_path: "In/a.md" }],
		["delete_source", "expected_body_sha256", { id: "I01", action: "delete_source", source_path: "In/a.MD" }],
	];

	it.each(missing)("names %s and %s with the rebuild remedy", (kind, field, action) => {
		expect(findMissingV5Field(setOf("5", [{ id: "I00", action: "skip", source_path: null }, action]))).toBe(
			`/actions/1: ${kind} lacks ${field}. ${REBUILD}`,
		);
	});

	it.each(missing)("a v3 or v4 %s needs no %s", (_kind, _field, action) => {
		expect(findMissingV5Field(setOf("3", [action]))).toBeNull();
		expect(findMissingV5Field(setOf("4", [action]))).toBeNull();
	});

	it("reports the earliest action", () => {
		const message = findMissingV5Field(
			setOf("5", [
				{ id: "I01", action: "add_relationship", expected_line: "" },
				{ id: "I02", action: "replace_between_markers" },
				{ id: "I03", action: "add_relationship" },
			]),
		);
		expect(message).toContain("/actions/1: replace_between_markers lacks expected_block_sha256");
	});

	it("an empty expectation is present, not missing", () => {
		expect(findMissingV5Field(setOf("5", [{ id: "I01", action: "add_relationship", expected_line: "" }]))).toBeNull();
	});

	it("exempts a checkbox tracker and a non-note source", () => {
		expect(
			findMissingV5Field(
				setOf("5", [
					{ id: "I01", action: "update_tracker", syntax: "checkbox" },
					{ id: "I02", action: "delete_source", source_path: "In/memo.m4a" },
				]),
			),
		).toBeNull();
	});

	it.each([null, undefined, 5, "x", [], {}, { schema_version: "5" }, { schema_version: "5", actions: "x" }])(
		"is safe on malformed input %j",
		(raw) => {
			expect(findMissingV5Field(raw)).toBeNull();
		},
	);

	it("skips entries that are not objects", () => {
		expect(findMissingV5Field(setOf("5", [null, 3, "x", []]))).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// findDroppedAndApplied
// ---------------------------------------------------------------------------

describe("findDroppedAndApplied", () => {
	const skip = (id: string, extra: Fields = {}) => ({ id, action: "skip", source_path: null, ...extra });

	it.each(["3", "4", "5"])("refuses dropped with applied in a v%s set", (version) => {
		expect(
			findDroppedAndApplied(setOf(version, [skip("I01"), skip("I02", { dropped: true, applied: true })])),
		).toBe("/actions/1: I02 is marked both dropped and applied");
	});

	it("accepts dropped alone, applied alone, and dropped with applied: false", () => {
		expect(
			findDroppedAndApplied(
				setOf("5", [
					skip("I01", { dropped: true }),
					skip("I02", { applied: true }),
					skip("I03", { dropped: true, applied: false }),
				]),
			),
		).toBeNull();
	});

	it("is safe on malformed input", () => {
		expect(findDroppedAndApplied(null)).toBeNull();
		expect(findDroppedAndApplied({ actions: [null, { dropped: true, applied: true }] })).toBe(
			"/actions/1: the action is marked both dropped and applied",
		);
	});
});

// ---------------------------------------------------------------------------
// findForwardDependency
// ---------------------------------------------------------------------------

describe("findForwardDependency", () => {
	const act = (id: string, action: string, dependsOn?: unknown) =>
		dependsOn === undefined ? { id, action } : { id, action, depends_on: dependsOn };

	it("refuses a dependency on a later kind", () => {
		// link_to_moc runs before delete_source, whatever the ids say.
		expect(
			findForwardDependency(setOf("5", [act("I09", "delete_source", []), act("I05", "link_to_moc", ["I09"])])),
		).toBe("/actions/1: I05 depends on I09, which runs later");
	});

	it("refuses a later kind even when its id is smaller", () => {
		expect(
			findForwardDependency(setOf("5", [act("I01", "delete_source", []), act("I05", "link_to_moc", ["I01"])])),
		).toBe("/actions/1: I05 depends on I01, which runs later");
	});

	it("refuses the same kind with a larger id, numerically", () => {
		expect(
			findForwardDependency(setOf("3", [act("I05", "delete_source", ["I09"]), act("I09", "delete_source", [])])),
		).toBe("/actions/0: I05 depends on I09, which runs later");
		// I10 runs after I9 although it sorts before it as text.
		expect(
			findForwardDependency(setOf("3", [act("I9", "delete_source", ["I10"]), act("I10", "delete_source", [])])),
		).toBe("/actions/0: I9 depends on I10, which runs later");
	});

	it("accepts a dependency on an earlier kind, whatever the ids say", () => {
		expect(
			findForwardDependency(setOf("5", [act("I09", "move_note"), act("I05", "delete_source", ["I09"])])),
		).toBeNull();
	});

	it("accepts the same kind with a smaller id", () => {
		expect(
			findForwardDependency(setOf("5", [act("I05", "delete_source", []), act("I09", "delete_source", ["I05"])])),
		).toBeNull();
		expect(
			findForwardDependency(setOf("5", [act("I9", "delete_source", []), act("I10", "delete_source", ["I9"])])),
		).toBeNull();
	});

	it("leaves a dangling id to the planner", () => {
		expect(findForwardDependency(setOf("5", [act("I05", "delete_source", ["I77"])]))).toBeNull();
	});

	it("reports the earliest forward entry among several", () => {
		expect(
			findForwardDependency(
				setOf("5", [
					act("I01", "move_note"),
					act("I02", "link_to_moc", ["I01", "I04", "I03"]),
					act("I03", "delete_source", []),
					act("I04", "add_relationship"),
				]),
			),
		).toBe("/actions/1: I02 depends on I04, which runs later");
	});

	it("is safe on malformed input", () => {
		expect(findForwardDependency(null)).toBeNull();
		expect(findForwardDependency({ actions: "x" })).toBeNull();
		expect(
			findForwardDependency(
				setOf("5", [null, act("I01", "delete_source", "I02"), act("I02", "skip", [7, null]), { action: "skip" }]),
			),
		).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// findSemanticError — what the gate runs once Ajv has accepted the set
// ---------------------------------------------------------------------------

describe("findSemanticError", () => {
	it("still refuses a v5 set that lacks a field, independent of the schema", () => {
		expect(findSemanticError(setOf("5", [{ id: "I01", action: "add_relationship" }]))).toBe(
			`/actions/0: add_relationship lacks expected_line. ${REBUILD}`,
		);
	});

	it("refuses dropped with applied and a forward dependency", () => {
		expect(findSemanticError(setOf("4", [{ id: "I01", action: "skip", dropped: true, applied: true }]))).toContain(
			"both dropped and applied",
		);
		expect(
			findSemanticError(
				setOf("4", [
					{ id: "I01", action: "link_to_moc", depends_on: ["I02"] },
					{ id: "I02", action: "delete_source", depends_on: [] },
				]),
			),
		).toBe("/actions/0: I01 depends on I02, which runs later");
	});

	it("returns null for a sound set", () => {
		expect(
			findSemanticError(
				setOf("5", [
					{ id: "I01", action: "move_note" },
					{ id: "I02", action: "delete_source", source_path: "a.md", expected_body_sha256: "x", depends_on: ["I01"] },
				]),
			),
		).toBeNull();
	});
});
