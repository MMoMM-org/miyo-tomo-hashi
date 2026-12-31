/**
 * Pins the path pre-flight: every path an action names is checked before the
 * first action of the set runs, and one unsafe path refuses the whole set.
 *
 * Why this file exists: `paths.ts` documents the order schema → normalize →
 * contain → denyList → execute, but up to 0.36.0 no executor step ran the
 * contain and denyList steps, so a set could edit `.obsidian/` or move a note
 * to `../`. The schema-derived block below fails the build when a new action
 * kind, or ANY new property on an existing kind, is not classified: each
 * property is either a checked path (ACTION_PATH_FIELDS) or listed in
 * NOT_A_PATH below. A field nobody classified would reopen the gap silently.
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

/**
 * The properties of each kind that Hashi never hands to the vault as a path.
 * Common to all kinds: `action`, `id`, `applied`, `dropped`, `depends_on`.
 * Stems, titles and link text are resolved through Obsidian's link index or
 * written as text, never opened as a path; anchors, markers and scopes are
 * markdown text. `link_to_moc.target_moc` is NOT here: the handler falls back
 * to it as the path when `target_moc_path` is null.
 */
const COMMON = ["action", "id", "applied", "dropped", "depends_on"];
const NOT_A_PATH: Record<string, readonly string[]> = {
	move_note: ["parent_mocs", "rendered_file", "tags", "title"],
	move_asset: [],
	link_to_moc: ["anchor", "line_to_add", "new_section", "placement", "source_note_title"],
	insert_under_marker: ["anchor", "content", "expected_absent_marker", "placement"],
	replace_section: ["anchor", "content", "expected_section_sha256"],
	replace_between_markers: ["content", "end_marker", "expected_block_sha256", "scope", "start_marker"],
	add_relationship: ["expected_line", "line", "marker", "source_note_title", "target_moc"],
	update_tracker: ["date", "expected_value", "field", "reason", "section", "source_stem", "syntax", "value"],
	update_log_entry: ["content", "date", "heading_level", "position", "reason", "section", "source_stem", "time"],
	update_log_link: ["date", "heading_level", "position", "reason", "section", "target_stem", "time"],
	create_moc: ["parent_moc", "rendered_file", "supporting_items", "tags", "template", "title"],
	delete_source: ["expected_body_sha256", "reason"],
	skip: ["reason"],
	edit_note_text: ["match", "occurrence", "replace"],
	edit_frontmatter: ["expected", "expected_absent", "operation", "property", "value"],
	remove_up_link: ["link"],
	resolve_dead_link: ["replace", "target"],
};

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
		it(`${kind}: every property is classified as a checked path or as no path`, () => {
			const properties = Object.keys((definition.properties ?? {}) as Record<string, Node>).sort();
			const pathFields = ACTION_PATH_FIELDS[kind as keyof typeof ACTION_PATH_FIELDS];
			const notAPath = [...COMMON, ...(NOT_A_PATH[kind] ?? [])];
			const classified = [...pathFields, ...notAPath.filter((name) => properties.includes(name))].sort();
			expect(classified).toEqual(properties);
			expect(pathFields.filter((name) => notAPath.includes(name))).toEqual([]);
		});
	}
});

describe("findUnsafeActionPath", () => {
	const unsafeValues: Array<[string, string]> = [
		["parent traversal", "../outside.md"],
		["current-folder segment before the config folder", "./.obsidian/app.json"],
		["current-folder segment before .git", "./.git/config"],
		["current-folder segment inside the path", "Atlas/./Notes/a.md"],
		["a bare current-folder segment", "."],
		["backslash absolute path", "\\Windows\\a.md"],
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
				// Hashi never opens these two fields, so an empty value there is no path.
				if (value === "" && ((kind === "skip" && field === "source_path") || field === "source_inbox_item")) continue;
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

	it("accepts an empty value in a field Hashi never opens, and still checks other values there", () => {
		expect(findUnsafeActionPath(setWith({ id: "a1", action: "skip", source_path: "" }), HOOKS_DIR)).toBeNull();
		expect(
			findUnsafeActionPath(
				setWith({ id: "a1", action: "move_note", source: "Inbox/a.md", destination: "Atlas/a.md", source_inbox_item: "" }),
				HOOKS_DIR,
			),
		).toBeNull();
		expect(findUnsafeActionPath(setWith({ id: "a1", action: "skip", source_path: "../x.md" }), HOOKS_DIR)).not.toBeNull();
	});

	it("accepts a MOC stem in link_to_moc.target_moc", () => {
		expect(
			findUnsafeActionPath(setWith({ id: "a1", action: "link_to_moc", target_moc: "Hobbies (MOC)", target_moc_path: null }), HOOKS_DIR),
		).toBeNull();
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
