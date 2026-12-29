/**
 * Pins that the instruction schema is closed (spec 009, PRD F7-AC2).
 *
 * Why this file exists: F7-AC2 says a set built by the new Tomo is not applied
 * by Hashi 0.35.x or older. Nothing in that older Hashi was written for it;
 * the guarantee is a property of the schema it ships: every object an action
 * is made of forbids unknown properties, so a set carrying a field that Hashi
 * does not know (the v5 `expected_*` fields, `dropped`) fails validation as a
 * whole and nothing runs. The released versions cannot be changed any more,
 * but the same property is what protects THIS version from the next wire
 * change. One definition opened by accident would let an older Hashi apply a
 * newer set while ignoring the guard field it does not understand, which is
 * exactly the unchecked write the guards exist to prevent.
 *
 * Checked: the top level, the `actions` item schema (every alternative is a
 * reference to a closed definition, one per kind) and every object inside an
 * action definition. Not checked: the top-level `tomo` block, which is Tomo's
 * own metadata and carries nothing Hashi applies.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { KIND_ORDER } from "../../../src/schema/kindOrder.js";

type Node = { readonly [key: string]: unknown };

interface Schema extends Node {
	readonly $defs: Record<string, Node>;
	readonly properties: { readonly actions: { readonly items: { readonly oneOf: readonly Node[] } } };
}

const REF_PREFIX = "#/$defs/";

function loadSchema(): Schema {
	const schemaPath = resolve(__dirname, "../../../src/schema/instructions.schema.json");
	return JSON.parse(readFileSync(schemaPath, "utf-8")) as Schema;
}

function isNode(value: unknown): value is Node {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function refName(node: Node): string | null {
	const ref = node["$ref"];
	return typeof ref === "string" && ref.startsWith(REF_PREFIX) ? ref.slice(REF_PREFIX.length) : null;
}

/**
 * Where an action object, or an object nested in one, accepts unknown
 * properties. Follows `properties`, `items` and `$ref`, the keywords that say
 * what a set may contain. `if`/`then`/`allOf` only add conditions to an object
 * that is already closed, so they are not definitions to check.
 */
function openObjects(schema: Schema, node: Node, where: string, seen: Set<string>): string[] {
	const name = refName(node);
	if (name !== null) {
		if (seen.has(name)) return [];
		seen.add(name);
		const def = schema.$defs[name];
		return def === undefined
			? [`${REF_PREFIX}${name} (missing)`]
			: openObjects(schema, def, `${REF_PREFIX}${name}`, seen);
	}

	const open: string[] = [];
	const properties = node["properties"];
	if (node["type"] === "object" || isNode(properties)) {
		if (node["additionalProperties"] !== false) open.push(where);
	}
	if (isNode(properties)) {
		for (const [key, child] of Object.entries(properties)) {
			if (isNode(child)) open.push(...openObjects(schema, child, `${where}/properties/${key}`, seen));
		}
	}
	const items = node["items"];
	if (isNode(items)) open.push(...openObjects(schema, items, `${where}/items`, seen));
	return open;
}

/** Every place where the schema would let an unknown field through. */
function openPlaces(schema: Schema): string[] {
	const open: string[] = [];
	if (schema["additionalProperties"] !== false) open.push("(top level)");

	const seen = new Set<string>();
	for (const [index, alternative] of schema.properties.actions.items.oneOf.entries()) {
		const where = `/properties/actions/items/oneOf/${index}`;
		// An inline alternative would be an action shape outside the checked definitions.
		if (refName(alternative) === null) open.push(`${where} (not a $defs reference)`);
		else open.push(...openObjects(schema, alternative, where, seen));
	}
	return open;
}

function actionDefNames(schema: Schema): string[] {
	return schema.properties.actions.items.oneOf.map((alternative) => refName(alternative) ?? "");
}

describe("src/schema/instructions.schema.json — closed schema (spec 009 F7-AC2)", () => {
	it("forbids unknown properties at the top level and in every action definition", () => {
		expect(openPlaces(loadSchema())).toEqual([]);
	});

	it("offers exactly one closed definition per action kind as an actions item", () => {
		const schema = loadSchema();
		expect([...actionDefNames(schema)].sort()).toEqual([...KIND_ORDER].sort());
		// No second way to describe an item beside the closed alternatives.
		const items: Node = schema.properties.actions.items;
		expect(items["anyOf"]).toBeUndefined();
		expect(items["additionalProperties"]).toBeUndefined();
	});

	// The check above is only worth something if it sees an opened definition.
	// Each case opens one place in a copy of the schema and expects it named.
	it.each(actionDefNames(loadSchema()))("reports $defs/%s when it is opened", (name) => {
		const schema = loadSchema();
		(schema.$defs[name] as Record<string, unknown>)["additionalProperties"] = true;
		expect(openPlaces(schema)).toEqual([`${REF_PREFIX}${name}`]);
	});

	it("reports a definition that leaves additionalProperties out", () => {
		const schema = loadSchema();
		delete (schema.$defs["update_tracker"] as Record<string, unknown>)["additionalProperties"];
		expect(openPlaces(schema)).toEqual([`${REF_PREFIX}update_tracker`]);
	});

	it("reports an opened top level and an opened nested object", () => {
		const top = loadSchema();
		(top as Record<string, unknown>)["additionalProperties"] = true;
		expect(openPlaces(top)).toEqual(["(top level)"]);

		const nested = loadSchema();
		(nested.$defs["anchor"] as Record<string, unknown>)["additionalProperties"] = true;
		expect(openPlaces(nested)).toEqual([`${REF_PREFIX}anchor`]);
	});
});
