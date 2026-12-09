/**
 * Definition tree for the declarative settings tab (spec 007, Obsidian
 * `getSettingDefinitions`).
 *
 * Why this file exists: the tab's whole layout contract — header placement,
 * group headings and order, every name, description, option label, control
 * type and key, validator hookup and search alias — lives here as plain data,
 * so it is testable without rendering a DOM. It does no I/O: live state and
 * custom markup come in through the injected render rows and lists, and the
 * port lock is a function Obsidian evaluates on each render.
 *
 * Copy is byte-identical to the pre-007 imperative tab except the PRD F3 AC2
 * exceptions (the "Connection" row, the Port description, and the list
 * descriptions without "one per line").
 *
 * Spec: docs/XDD/specs/007-declarative-settings — PRD F1, F3, F4, F5, F6, F7;
 * SDD "Application Data Models", "Example: Definition tree".
 */

import type { PluginManifest, SettingDefinitionItem, SettingDefinitionList } from "obsidian";

import { DEFAULT_COMPONENT, DEFAULT_SETTINGS } from "../types/index";
import type { SettingsLists } from "./lists";
import type { SettingsRows } from "./rows";
import { type EditableKey, validatePort, validateVaultPath } from "./settingValues";

export interface DefinitionDeps {
	manifest: PluginManifest;
	/** Evaluated by Obsidian on each render to lock the port control. */
	isBridgeRunning: () => boolean;
	rows: SettingsRows;
	lists: SettingsLists;
}

type Item = SettingDefinitionItem<EditableKey>;

/** Aliases shared by every Tomo context (IDE bridge) row — PRD F6 AC2. */
const IDE_ALIASES = ["IDE", "websocket", "bridge"];

function tomoChat(d: DefinitionDeps): Item {
	return {
		type: "group",
		heading: "Tomo chat",
		items: [
			{
				name: "Container component",
				desc: "Docker label value matched as miyo.component=<value>. Only containers with this label are shown in the picker. Leave blank for the default (tomo).",
				aliases: ["docker", "label", "miyo.component"],
				control: { type: "text", key: "containerComponent", placeholder: DEFAULT_COMPONENT },
			},
			{
				name: "Connection",
				aliases: ["connect", "disconnect", "instance", "docker"],
				render: d.rows.connection,
			},
		],
	};
}

function tomoContext(d: DefinitionDeps): Item {
	return {
		type: "group",
		heading: "Tomo context",
		items: [
			{ name: "Status", aliases: [...IDE_ALIASES, "running", "clients"], render: d.rows.ideStatus },
			{
				name: "Enable",
				desc: "Run the bridge server.",
				aliases: [...IDE_ALIASES, "start", "stop"],
				control: { type: "toggle", key: "ideBridgeEnabled" },
			},
			{
				name: "Port",
				desc: "1024–65535, not 23026 (Kado). Locked while the bridge is running.",
				aliases: [...IDE_ALIASES, "127.0.0.1"],
				control: {
					type: "number",
					key: "ideBridgePort",
					min: 1024,
					max: 65535,
					step: 1,
					validate: validatePort,
					disabled: d.isBridgeRunning,
				},
			},
			{
				name: "Auth token",
				aliases: [...IDE_ALIASES, "authorization", "copy", "regenerate"],
				render: d.rows.authToken,
			},
		],
	};
}

function instructionExecutor(): Item {
	return {
		type: "group",
		heading: "Instruction executor",
		items: [
			{
				name: "Tomo inbox folder",
				desc: "Vault-relative path to the folder watched for _instructions.json files.",
				aliases: ["instructions", "watch"],
				control: { type: "folder", key: "tomoInboxFolder", validate: validateVaultPath },
			},
			{
				name: "Execution mode",
				desc: "How the executor presents a run before executing.",
				aliases: ["confirm", "preview", "auto-run", "silent"],
				control: {
					type: "dropdown",
					key: "executionMode",
					options: {
						confirm: "Confirm before run",
						"auto-run": "Auto-run with preview",
						silent: "Silent",
					},
				},
			},
			{
				name: "Run log retention",
				desc: "Whether to keep run logs after every run or only after failures.",
				aliases: ["keep", "failed", "history"],
				control: {
					type: "dropdown",
					key: "runLogRetention",
					options: {
						always: "Always keep",
						"only-after-failed": "Only after failed runs",
					},
				},
			},
			{
				name: "Clean up after full apply",
				desc:
					"Off by default. When on, an instruction set whose actions all applied is " +
					"removed afterwards: its source docs (tomo.sources) and the instructions " +
					"doc go to the trash, per Obsidian's \"Deleted files\" setting.",
				aliases: ["trash", "delete", "remove", "sources"],
				control: { type: "toggle", key: "cleanupAfterFullApply" },
			},
			{
				name: "Hooks directory",
				desc: "Vault-relative path to the directory scanned for hook scripts.",
				aliases: ["scripts", "folder"],
				control: {
					type: "folder",
					key: "hooksDir",
					placeholder: DEFAULT_SETTINGS.hooksDir,
					validate: validateVaultPath,
				},
			},
			{
				name: "Hooks",
				desc: "Policy for executing user-authored hook scripts.",
				aliases: ["scripts", "policy"],
				control: {
					type: "dropdown",
					key: "hooksPolicy",
					options: { enabled: "Enabled", disabled: "Disabled", ask: "Ask" },
				},
			},
			{
				name: "Debug logging",
				desc: "Write verbose executor output to the developer console.",
				aliases: ["verbose", "console", "log"],
				control: { type: "toggle", key: "debugLogging" },
			},
		],
	};
}

function suggestionsEditor(): Item {
	return {
		type: "group",
		heading: "Suggestions editor",
		items: [
			{
				name: "Template folder",
				desc: "Limit the template picker to this one folder. Empty = default template search.",
				aliases: ["templates", "picker", "suggestions"],
				control: { type: "folder", key: "suggestionsTemplateFolder" },
			},
		],
	};
}

/**
 * The list editors (lists.ts) hold name-only entry rows and no controls, but
 * their type keeps Obsidian's default `string` key. Narrowing is safe because
 * no control key can come from a list.
 */
function entryList(list: SettingDefinitionList): Item {
	return list as SettingDefinitionList<EditableKey>;
}

/** A headingless group carrying the searchable name + description of a list. */
function listIntro(name: string, desc: string, aliases: string[]): Item {
	return { type: "group", items: [{ name, desc, aliases }] };
}

/**
 * Build the full definition tree. Pure: reads only the injected deps; the
 * list builders snapshot the current list entries, which is why Obsidian
 * re-calls this on `update()`.
 */
export function buildSettingDefinitions(d: DefinitionDeps): Item[] {
	return [
		{ name: d.manifest.name, searchable: false, render: d.rows.header },
		tomoChat(d),
		tomoContext(d),
		instructionExecutor(),
		suggestionsEditor(),
		listIntro(
			"Location folders",
			"Limit the location picker to these folders (subfolders included). Empty = all folders.",
			["location", "picker", "suggestions", "subfolders"],
		),
		entryList(d.lists.locationFolders()),
		listIntro(
			"Tag filters",
			"Limit the tag picker to these tag prefixes (e.g. topic/). Empty = all tags.",
			["tags", "prefix", "picker", "suggestions"],
		),
		entryList(d.lists.tagFilters()),
	];
}
