/**
 * Definition tree (spec 007 T3.1) — the whole settings-tab layout contract as
 * data: header placement, group headings and order, every name/description/
 * option label (byte-identical to the pre-007 imperative tab except the
 * PRD F3 AC2 exceptions), control types and keys, and search aliases.
 *
 * Fixture strings are copied from the old src/settings/SettingsTab.ts.
 */

// Side-effect import: installs the obsidian mock's HTMLElement shim.
import "obsidian";
import type {
	PluginManifest,
	SettingControl,
	SettingDefinition,
	SettingDefinitionGroup,
	SettingDefinitionItem,
	SettingDefinitionList,
} from "obsidian";
import { describe, expect, it, vi } from "vitest";

import { buildSettingDefinitions, type DefinitionDeps } from "../../../src/settings/definitions";
import type { SettingsLists } from "../../../src/settings/lists";
import type { SettingsRows } from "../../../src/settings/rows";
import { type EditableKey, validatePort, validateVaultPath } from "../../../src/settings/settingValues";

// --- fakes ---------------------------------------------------------------

const manifest: PluginManifest = {
	id: "miyo-tomo-hashi",
	name: "MiYo Tomo Hashi",
	version: "1.2.3",
	minAppVersion: "1.14.4",
	description: "test",
	author: "test",
};

function makeDeps(running = false): DefinitionDeps & {
	rows: { [K in keyof SettingsRows]: ReturnType<typeof vi.fn> };
	isBridgeRunning: ReturnType<typeof vi.fn>;
} {
	const rows = {
		header: vi.fn(),
		connection: vi.fn(),
		ideStatus: vi.fn(),
		authToken: vi.fn(),
	};
	const list = (heading: string): SettingDefinitionList => ({ type: "list", heading, items: [] });
	const lists: SettingsLists = {
		locationFolders: vi.fn(() => list("location-list")),
		tagFilters: vi.fn(() => list("tag-list")),
	};
	return { manifest, isBridgeRunning: vi.fn(() => running), rows, lists };
}

type Def = SettingDefinition<EditableKey>;
type Group = SettingDefinitionGroup<EditableKey>;

const isGroup = (item: SettingDefinitionItem<EditableKey>): item is Group =>
	"type" in item && (item.type === "group" || item.type === "list");

function groupByHeading(heading: string): Group {
	const g = buildSettingDefinitions(makeDeps()).filter(isGroup).find((x) => x.heading === heading);
	if (g === undefined) throw new Error(`no group "${heading}"`);
	return g;
}

function itemsOf(heading: string): Def[] {
	return (groupByHeading(heading).items ?? []) as Def[];
}

function allDefs(): Def[] {
	return buildSettingDefinitions(makeDeps())
		.filter(isGroup)
		.flatMap((g) => (g.items ?? []) as Def[]);
}

function defNamed(name: string): Def {
	const d = allDefs().find((x) => x.name === name);
	if (d === undefined) throw new Error(`no item "${name}"`);
	return d;
}

function controlOf(name: string): SettingControl<EditableKey> {
	const d = defNamed(name);
	if (d.control === undefined) throw new Error(`"${name}" has no control`);
	return d.control;
}

// --- fixture copied from the old SettingsTab.ts -------------------------

const TODAY: Record<string, { name: string; desc: string | undefined }[]> = {
	"Tomo chat": [
		{
			name: "Container component",
			desc: "Docker label value matched as miyo.component=<value>. Only containers with this label are shown in the picker. Leave blank for the default (tomo).",
		},
		{ name: "Connection", desc: undefined },
	],
	"Tomo context": [
		{ name: "Status", desc: undefined },
		{ name: "Enable", desc: "Run the bridge server." },
		// PRD F3 AC2 exception: Port gains a description.
		{ name: "Port", desc: "1024–65535, not 23026 (Kado). Locked while the bridge is running." },
		{ name: "Auth token", desc: undefined },
	],
	"Instruction executor": [
		{ name: "Tomo inbox folder", desc: "Vault-relative path to the folder watched for _instructions.json files." },
		{ name: "Execution mode", desc: "How the executor presents a run before executing." },
		{ name: "Run log retention", desc: "Whether to keep run logs after every run or only after failures." },
		{
			name: "Clean up after full apply",
			desc:
				"Off by default. When on, an instruction set whose actions all applied is " +
				"removed afterwards: its source docs (tomo.sources) and the instructions " +
				"doc go to the trash, per Obsidian's \"Deleted files\" setting.",
		},
		{ name: "Hooks directory", desc: "Vault-relative path to the directory scanned for hook scripts." },
		{ name: "Hooks", desc: "Policy for executing user-authored hook scripts." },
		{ name: "Debug logging", desc: "Write verbose executor output to the developer console." },
	],
	"Suggestions editor": [
		{
			name: "Template folder",
			desc: "Limit the template picker to this one folder. Empty = default template search.",
		},
	],
};

const HEADINGS = ["Tomo chat", "Tomo context", "Instruction executor", "Suggestions editor"];

// --- tests ---------------------------------------------------------------

describe("buildSettingDefinitions", () => {
	it("header row is first, outside any group and not searchable", () => {
		const deps = makeDeps();
		const first = buildSettingDefinitions(deps)[0];
		expect(first).toBeDefined();
		expect(isGroup(first as SettingDefinitionItem<EditableKey>)).toBe(false);
		expect(first).toMatchObject({ name: manifest.name, searchable: false });
		expect((first as Def).render).toBe(deps.rows.header);
	});

	it("has no unheaded rows after the header", () => {
		const rest = buildSettingDefinitions(makeDeps()).slice(1);
		expect(rest.every((i) => isGroup(i))).toBe(true);
	});

	it("group headings are the four sections in order without 'settings'", () => {
		const headings = buildSettingDefinitions(makeDeps())
			.filter(isGroup)
			.filter((g) => g.type === "group" && g.heading !== undefined)
			.map((g) => g.heading);
		expect(headings).toEqual(HEADINGS);
		for (const h of headings) expect(h?.toLowerCase()).not.toContain("settings");
	});

	it("each collection is a headingless name+desc group followed by its list", () => {
		const deps = makeDeps();
		const tree = buildSettingDefinitions(deps);
		const tail = tree.slice(1 + HEADINGS.length);
		expect(tail).toHaveLength(4);

		const expectIntro = (item: unknown, name: string, desc: string, aliases: string[]): void => {
			const g = item as Group;
			expect(g.type).toBe("group");
			expect(g.heading).toBeUndefined();
			expect(g.items).toHaveLength(1);
			const row = (g.items ?? [])[0] as Def;
			expect(row.name).toBe(name);
			expect(row.desc).toBe(desc);
			expect(row.searchable).not.toBe(false);
			expect(row.control).toBeUndefined();
			expect(row.render).toBeUndefined();
			expect(row.aliases).toEqual(expect.arrayContaining(aliases));
		};

		expectIntro(
			tail[0],
			"Location folders",
			"Limit the location picker to these folders (subfolders included). Empty = all folders.",
			["location", "picker"],
		);
		expect((tail[1] as Group).heading).toBe("location-list");
		expectIntro(
			tail[2],
			"Tag filters",
			"Limit the tag picker to these tag prefixes (e.g. topic/). Empty = all tags.",
			["prefix", "picker"],
		);
		expect((tail[3] as Group).heading).toBe("tag-list");
		expect(deps.lists.locationFolders).toHaveBeenCalledTimes(1);
		expect(deps.lists.tagFilters).toHaveBeenCalledTimes(1);
	});

	it.each(HEADINGS.map((h) => [h]))("%s items match today's names, descriptions and order", (heading) => {
		const actual = itemsOf(heading).map((d) => ({ name: d.name, desc: d.desc }));
		expect(actual).toEqual(TODAY[heading]);
	});

	it("live rows are bound to the injected render callbacks", () => {
		const deps = makeDeps();
		const defs = buildSettingDefinitions(deps)
			.filter(isGroup)
			.flatMap((g) => (g.items ?? []) as Def[]);
		const byName = (n: string): Def | undefined => defs.find((d) => d.name === n);
		expect(byName("Connection")?.render).toBe(deps.rows.connection);
		expect(byName("Status")?.render).toBe(deps.rows.ideStatus);
		expect(byName("Auth token")?.render).toBe(deps.rows.authToken);
	});

	it("control types and keys are as specified", () => {
		const expected: [string, SettingControl["type"], EditableKey][] = [
			["Container component", "text", "containerComponent"],
			["Enable", "toggle", "ideBridgeEnabled"],
			["Port", "number", "ideBridgePort"],
			["Tomo inbox folder", "folder", "tomoInboxFolder"],
			["Execution mode", "dropdown", "executionMode"],
			["Run log retention", "dropdown", "runLogRetention"],
			["Clean up after full apply", "toggle", "cleanupAfterFullApply"],
			["Hooks directory", "folder", "hooksDir"],
			["Hooks", "dropdown", "hooksPolicy"],
			["Debug logging", "toggle", "debugLogging"],
			["Template folder", "folder", "suggestionsTemplateFolder"],
		];
		for (const [name, type, key] of expected) {
			expect(controlOf(name)).toMatchObject({ type, key });
		}
		expect(allDefs().filter((d) => d.control !== undefined)).toHaveLength(expected.length);
		expect(controlOf("Container component")).toMatchObject({ placeholder: "tomo" });
	});

	it("port control has range, validate and disabled bound to isBridgeRunning", () => {
		const port = controlOf("Port");
		expect(port).toMatchObject({ type: "number", min: 1024, max: 65535, step: 1 });
		expect(port.validate).toBe(validatePort);

		const running = makeDeps(true);
		const runningPort = buildSettingDefinitions(running)
			.filter(isGroup)
			.flatMap((g) => (g.items ?? []) as Def[])
			.find((d) => d.name === "Port")?.control;
		expect(typeof runningPort?.disabled).toBe("function");
		expect((runningPort?.disabled as () => boolean)()).toBe(true);
		expect((port.disabled as () => boolean)()).toBe(false);
	});

	it("path folders validate with validateVaultPath, template folder does not", () => {
		expect(controlOf("Tomo inbox folder").validate).toBe(validateVaultPath);
		expect(controlOf("Hooks directory").validate).toBe(validateVaultPath);
		expect(controlOf("Hooks directory")).not.toHaveProperty("placeholder");
		expect(controlOf("Template folder").validate).toBeUndefined();
	});

	it("dropdowns offer exactly today's options and labels", () => {
		const options = (name: string): [string, string][] => {
			const c = controlOf(name);
			if (c.type !== "dropdown") throw new Error(`${name} is not a dropdown`);
			return Object.entries(c.options);
		};
		expect(options("Execution mode")).toEqual([
			["confirm", "Confirm before run"],
			["auto-run", "Auto-run with preview"],
			["silent", "Silent"],
		]);
		expect(options("Run log retention")).toEqual([
			["always", "Always keep"],
			["only-after-failed", "Only after failed runs"],
		]);
		expect(options("Hooks")).toEqual([
			["enabled", "Enabled"],
			["disabled", "Disabled"],
			["ask", "Ask"],
		]);
	});

	it("every control and live row has a name", () => {
		const defs = allDefs().filter((d) => d.control !== undefined || d.render !== undefined);
		expect(defs.length).toBeGreaterThan(0);
		for (const d of defs) expect(d.name.trim()).not.toBe("");
	});

	it("aliases from PRD F6 AC2 are present on the right items", () => {
		const has = (name: string, ...aliases: string[]): void => {
			expect(defNamed(name).aliases ?? []).toEqual(expect.arrayContaining(aliases));
		};
		has("Container component", "docker", "label");
		for (const n of ["Status", "Enable", "Port", "Auth token"]) has(n, "IDE", "websocket");
		has("Hooks", "scripts");
		has("Debug logging", "verbose");
		has("Clean up after full apply", "trash", "delete");
	});

	it("building definitions calls no vault/app API", () => {
		const deps = makeDeps();
		buildSettingDefinitions(deps);
		for (const render of Object.values(deps.rows)) expect(render).not.toHaveBeenCalled();
		expect(deps.isBridgeRunning).not.toHaveBeenCalled();
	});

	it("types control keys as EditableKey", () => {
		const ok: SettingDefinitionItem<EditableKey> = {
			name: "x",
			control: { type: "toggle", key: "debugLogging" },
		};
		const bad: SettingDefinitionItem<EditableKey> = {
			name: "x",
			// @ts-expect-error -- not an editable key
			control: { type: "toggle", key: "notASetting" },
		};
		expect([ok, bad]).toHaveLength(2);
	});
});
