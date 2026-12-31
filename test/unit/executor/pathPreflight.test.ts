/**
 * Pins the path pre-flight: every path an action names is checked before the
 * first action of the set runs, and one unsafe path refuses the whole set.
 *
 * Why this file exists: `paths.ts` documents the order schema → normalize →
 * contain → denyList → execute, but up to 0.36.0 no executor step ran the
 * contain and denyList steps, so a set could edit `.obsidian/` or move a note
 * to `../`. The schema-derived block below fails the build when a new action
 * kind, or a new path field on an existing kind, is not listed in
 * ACTION_PATH_FIELDS — a forgotten field would reopen the gap silently.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import "obsidian";

import { ACTION_PATH_FIELDS, findUnsafeActionPath } from "../../../src/executor/pathPreflight.js";

type Node = { readonly [key: string]: unknown };

interface Schema {
	readonly $defs: Record<string, Node>;
	readonly properties: { readonly actions: { readonly items: { readonly oneOf: readonly Node[] } } };
}

const schema = JSON.parse(
	readFileSync(resolve(__dirname, "../../../src/schema/instructions.schema.json"), "utf-8"),
) as Schema;

/** Kind name → its closed definition, from the `actions` item `oneOf`. */
function actionDefinitions(): Array<[string, Node]> {
	return schema.properties.actions.items.oneOf.map((alternative) => {
		const name = String(alternative.$ref).replace("#/$defs/", "");
		return [name, schema.$defs[name]!];
	});
}

/** A property names a vault path when its name says so or its description does. */
function isPathProperty(name: string, property: Node): boolean {
	if (/(^|_)path$/.test(name) || name === "source" || name === "destination" || name === "source_inbox_item") {
		return true;
	}
	const description = typeof property.description === "string" ? property.description : "";
	return /^(Resolved )?vault-relative/i.test(description) && !/stem/i.test(name);
}

const HOOKS_DIR = ".tomo-hashi/hooks";

function setWith(action: Record<string, unknown>): unknown {
	return { schema_version: "5", actions: [action] };
}

describe("ACTION_PATH_FIELDS matches the schema", () => {
	it("lists exactly the schema's action kinds", () => {
		const kinds = actionDefinitions().map(([name]) => name).sort();
		expect(Object.keys(ACTION_PATH_FIELDS).sort()).toEqual(kinds);
	});

	for (const [kind, definition] of actionDefinitions()) {
		it(`${kind}: every path property is checked`, () => {
			const properties = (definition.properties ?? {}) as Record<string, Node>;
			const pathProperties = Object.entries(properties)
				.filter(([name, property]) => isPathProperty(name, property))
				.map(([name]) => name)
				.sort();
			expect([...ACTION_PATH_FIELDS[kind as keyof typeof ACTION_PATH_FIELDS]].sort()).toEqual(pathProperties);
		});
	}
});

describe("findUnsafeActionPath", () => {
	const unsafeValues: Array<[string, string]> = [
		["parent traversal", "../outside.md"],
		["traversal inside the path", "Atlas/../../outside.md"],
		["absolute path", "/etc/hosts"],
		["Windows drive", "C:/notes/a.md"],
		["Obsidian config", ".obsidian/app.json"],
		["Obsidian config in another letter case", ".Obsidian/plugins/x/main.js"],
		["git folder", ".git/config"],
		["trash folder", ".trash/a.md"],
		["hooks folder", ".tomo-hashi/hooks/before.cjs"],
		["hooks folder in another letter case", ".Tomo-Hashi/Hooks/before.cjs"],
		["empty path", ""],
	];

	for (const [kind, fields] of Object.entries(ACTION_PATH_FIELDS) as Array<[string, readonly string[]]>) {
		for (const field of fields) {
			for (const [label, value] of unsafeValues) {
				it(`refuses ${kind}.${field}: ${label}`, () => {
					const message = findUnsafeActionPath(setWith({ id: "a1", action: kind, [field]: value }), HOOKS_DIR);
					expect(message).not.toBeNull();
					expect(message).toContain(`/actions/0: a1 ${kind}.${field}`);
				});
			}

			it(`accepts ${kind}.${field}: a note inside the vault`, () => {
				expect(
					findUnsafeActionPath(setWith({ id: "a1", action: kind, [field]: "Atlas/Notes/Café.md" }), HOOKS_DIR),
				).toBeNull();
			});
		}
	}

	it("accepts null in a nullable path field", () => {
		expect(
			findUnsafeActionPath(setWith({ id: "a1", action: "link_to_moc", target_moc_path: null }), HOOKS_DIR),
		).toBeNull();
		expect(findUnsafeActionPath(setWith({ id: "a1", action: "skip", source_path: null }), HOOKS_DIR)).toBeNull();
	});

	it("accepts a folder whose name only starts like a protected one", () => {
		expect(
			findUnsafeActionPath(setWith({ id: "a1", action: "delete_source", source_path: ".obsidian-notes/a.md" }), HOOKS_DIR),
		).toBeNull();
	});

	it("refuses the vault's own config folder when the user renamed it", () => {
		const set = setWith({ id: "a1", action: "edit_frontmatter", path: ".config-vault/app.json" });
		expect(findUnsafeActionPath(set, HOOKS_DIR, ".config-vault")).toMatch(/protected folder/);
		expect(findUnsafeActionPath(set, HOOKS_DIR)).toBeNull();
	});

	it("names the first unsafe action when several are unsafe", () => {
		const set = {
			schema_version: "5",
			actions: [
				{ id: "ok", action: "delete_source", source_path: "Inbox/a.md" },
				{ id: "bad1", action: "move_note", source: "Inbox/b.md", destination: "../b.md" },
				{ id: "bad2", action: "edit_note_text", path: ".obsidian/app.json" },
			],
		};
		const message = findUnsafeActionPath(set, HOOKS_DIR);
		expect(message).toContain("/actions/1: bad1 move_note.destination");
		expect(message).not.toContain("bad2");
	});

	it("says why the path is refused", () => {
		expect(findUnsafeActionPath(setWith({ id: "a1", action: "move_note", destination: "../x.md" }), HOOKS_DIR)).toMatch(
			/outside the vault/,
		);
		expect(findUnsafeActionPath(setWith({ id: "a1", action: "edit_note_text", path: ".git/config" }), HOOKS_DIR)).toMatch(
			/protected folder/,
		);
	});
});
