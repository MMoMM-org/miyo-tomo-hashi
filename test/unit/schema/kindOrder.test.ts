import { describe, expect, it } from "vitest";
import schema from "../../../src/schema/instructions.schema.json";
import { compareId, KIND_ORDER } from "../../../src/schema/kindOrder.js";

const defs = schema.$defs as Record<string, { properties?: { action?: { const?: string } } }>;
const schemaKinds = schema.properties.actions.items.oneOf.map(
	(ref) => defs[ref.$ref.replace("#/$defs/", "")]?.properties?.action?.const,
);

describe("KIND_ORDER", () => {
	it("lists every action kind of the schema exactly once", () => {
		// Regression guard: the planner silently drops a kind missing here, and
		// the schema gate cannot place it for the forward depends_on check.
		expect(new Set(KIND_ORDER).size).toBe(KIND_ORDER.length);
		expect([...KIND_ORDER].sort()).toEqual([...schemaKinds].sort());
	});

	it("keeps the order the planner has always run", () => {
		expect(KIND_ORDER).toEqual([
			"create_moc",
			"move_note",
			"move_asset",
			"link_to_moc",
			"insert_under_marker",
			"replace_section",
			"replace_between_markers",
			"edit_note_text",
			"edit_frontmatter",
			"remove_up_link",
			"resolve_dead_link",
			"add_relationship",
			"update_tracker",
			"update_log_entry",
			"update_log_link",
			"delete_source",
			"skip",
		]);
	});
});

describe("compareId", () => {
	it("orders I## ids numerically", () => {
		expect(compareId("I02", "I10")).toBeLessThan(0);
		expect(compareId("I9", "I10")).toBeLessThan(0);
		expect(compareId("I10", "I9")).toBeGreaterThan(0);
		expect(compareId("I05", "I05")).toBe(0);
	});

	it("falls back to text order for ids that are not I##", () => {
		expect(compareId("a", "b")).toBeLessThan(0);
	});
});
