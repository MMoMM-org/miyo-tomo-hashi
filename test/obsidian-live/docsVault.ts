/**
 * Docs demo vault of the live harness (spec 008 T4.2, SDD ADR-5/ADR-9, PRD F6 AC5).
 *
 * Why this file exists: the 12 docs screenshot scenes (docScenes, T4.3) need a vault whose content is
 * invented end to end — never the owner's QA vault `test/Hashi/` — and that can put Hashi into every
 * pictured state: an instruction set that applies cleanly (progress, summary, 橋 idle/running), a
 * variant whose action fails at execution time (橋 error, captured inside its ~10 s window), a `.cjs`
 * gate hook that holds a run mid-flight until the scene releases `window.__hashiDocGate`, a run-log
 * fixture with frozen timestamps, and the data.json seed (inbox, hooks enabled, run log always).
 *
 * A pure file map: no `obsidian`, no FS, no env reads, so unit tests and jiti scripts can import it.
 */

import type { PluginSettings } from "../../src/types/index";
import { DATA_JSON, hashiData, type VaultFiles } from "./fixtures";

/** Every top-level entry of the docs vault. Content outside it is a leak (unit-tested). */
// eslint-disable-next-line obsidianmd/hardcoded-config-path -- a temp test vault's file map: Obsidian's default config dir is the literal folder name written to disk, not a runtime config lookup.
export const DOCS_ALLOWED_TOP_LEVEL: readonly string[] = [".obsidian", ".tomo-hashi", "Inbox", "Maps", "Notes", "Templates"];

/**
 * Fixed Port-field value of the docs vault. A random free port would make `assets/settings-tab-chat-context.png`
 * differ on every run; no docs scene starts the IDE bridge (Enable stays off), so it is never bound.
 * Not 23026 (Kado) or 23027 (the default), which the seed rejects.
 */
export const DOCS_BRIDGE_PORT = 23030;

export const DOCS_INBOX = "Inbox";
/** The set the executor scenes run: every action applies. */
export const DOCS_INSTRUCTION_SET = `${DOCS_INBOX}/2026-03-14_0930_instructions.json`;
/** The set for the 橋 error state: its link_to_moc names a MOC the vault does not have. */
export const DOCS_FAILING_SET = `${DOCS_INBOX}/2026-03-14_0945_instructions.json`;

/** Page-side frozen clock (ISO, UTC) for the executor and run-log scenes. */
export const DOCS_FROZEN_CLOCK = "2026-03-14T09:30:00.000Z";

/**
 * Local-time components of the pre-written run log (RunLogWriter formats local time). Minute 31 can
 * never collide with a log written under DOCS_FROZEN_CLOCK: timezone offsets are multiples of 15 min.
 */
export interface LocalTime { readonly year: number; readonly month: number; readonly day: number; readonly hour: number; readonly minute: number; readonly second: number }
export const DOCS_RUN_LOG_STARTED: LocalTime = { year: 2026, month: 3, day: 14, hour: 9, minute: 31, second: 5 };
export const DOCS_RUN_LOG_ENDED: LocalTime = { year: 2026, month: 3, day: 14, hour: 9, minute: 31, second: 7 };
export const DOCS_RUN_LOG = `${DOCS_INBOX}/tomo-hashi-run-log_2026-03-14T0931.md`;

// ---------------------------------------------------------------------------
// Gate hook
// ---------------------------------------------------------------------------

/** Window property the gate hook reads: `{ held: boolean; reached: boolean }`. */
export const DOCS_GATE_GLOBAL = "__hashiDocGate";
/** The gate gives up on its own below HookRunner's 30 s timeout, so a forgotten gate never fails a run. */
export const DOCS_GATE_TIMEOUT_MS = 25_000;
/** `.cjs` only: Electron loads `.js` as ESM and the hook would export nothing. */
export const DOCS_GATE_HOOK = ".tomo-hashi/hooks/before-link_to_moc.cjs";

const GATE_HOOK_SOURCE = `// Docs screenshot gate (MiYo Tomo Hashi spec 008, ADR-9) — demo vault only.
// Holds each link_to_moc action while window.${DOCS_GATE_GLOBAL}.held is true, so the screenshot
// runner can capture the executor mid-run; passes straight through when no gate is held.
module.exports = async function () {
	const host = typeof window !== "undefined" ? window : globalThis;
	const gate = host.${DOCS_GATE_GLOBAL};
	if (gate === undefined || gate === null || gate.held !== true) return undefined;
	gate.reached = true;
	const giveUpAt = Date.now() + ${DOCS_GATE_TIMEOUT_MS};
	while (gate.held === true && Date.now() < giveUpAt) {
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	return undefined;
};
`;

/** In-page expression: hold the gate before starting a run. */
export function holdDocGateSnippet(): string {
	return `(window.${DOCS_GATE_GLOBAL} = { held: true, reached: false }, true)`;
}

/** In-page expression: true once a run is waiting at the gate. */
export function docGateReachedSnippet(): string {
	return `Boolean(window.${DOCS_GATE_GLOBAL} && window.${DOCS_GATE_GLOBAL}.reached)`;
}

/** In-page expression: let the waiting run continue (idempotent, also without a gate). */
export function releaseDocGateSnippet(): string {
	return `(window.${DOCS_GATE_GLOBAL} && (window.${DOCS_GATE_GLOBAL}.held = false), true)`;
}

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

function instructionSet(stem: string, actions: readonly Record<string, unknown>[]): string {
	return JSON.stringify(
		{
			schema_version: "3",
			type: "tomo-instructions",
			generated: "2026-03-14T09:15:00Z",
			profile: "default",
			source_suggestions: stem.replace("_instructions", "_suggestions"),
			tomo_version: "0.42.0",
			action_count: actions.length,
			md_peer: stem,
			tomo: {
				doc_type: "instructions",
				state: "approved",
				run_id: `run-${stem.slice(0, 15).replace(/[-_]/g, "")}`,
				updated_at: "2026-03-14T09:20:00Z",
				sources: [{ path: `${DOCS_INBOX}/${stem.replace("_instructions", "_suggestions")}.md`, checksum: "d0c5d0c5" }],
			},
			actions,
		},
		null,
		"\t",
	);
}

const RUNNING_SET = instructionSet("2026-03-14_0930_instructions", [
	{
		id: "I01",
		action: "link_to_moc",
		target_moc: "Birdwatching (MOC)",
		target_moc_path: "Maps/Birdwatching (MOC).md",
		anchor: { type: "heading", value: "Field notes" },
		placement: "after",
		line_to_add: "- [[Spring migration]]",
		source_note_title: "Spring migration",
		applied: false,
	},
	{
		id: "I02",
		action: "edit_note_text",
		path: "Notes/Spring migration.md",
		match: "[[Swalow sightings]]",
		replace: "[[Swallow sightings]]",
		occurrence: "first",
		applied: false,
	},
	{ id: "I03", action: "skip", source_path: "Inbox/Blurry heron photo.md", reason: "photo too blurry to identify", applied: false },
]);

const FAILING_SET = instructionSet("2026-03-14_0945_instructions", [
	{
		id: "I01",
		action: "link_to_moc",
		target_moc: "Kitchen herbs (MOC)",
		target_moc_path: "Maps/Kitchen herbs (MOC).md",
		anchor: { type: "heading", value: "Basil" },
		placement: "after",
		line_to_add: "- [[Pesto]]",
		source_note_title: "Pesto",
		applied: false,
	},
]);

const FIXER_POINTER = "Errors can be viewed and repaired in the Instruction Fixer (command: 'Open instruction fixer').";

/** What RunLogWriter writes for the running set at DOCS_RUN_LOG_STARTED/ENDED (unit-tested byte for byte). */
const RUN_LOG = [
	"---",
	"log_format_version: 1",
	"tomo_skip_inbox_analysis: true",
	"started: 2026-03-14T09:31:05",
	"ended:   2026-03-14T09:31:07",
	"mode: confirm",
	"sources:",
	`  - ${DOCS_INSTRUCTION_SET}`,
	"totals:",
	"  applied: 3",
	"  skipped-already: 0",
	"  skipped-dependency: 0",
	"  skipped-cancelled: 0",
	"  failed: 0",
	"  refused: 0",
	"---",
	"# Hashi run log",
	"",
	FIXER_POINTER,
	"",
	`## ${DOCS_INSTRUCTION_SET}`,
	"",
	"| I##  | kind | summary | outcome | error |",
	"|------|------|---------|---------|-------|",
	"| I01 | link_to_moc | Birdwatching (MOC) | applied |  |",
	"| I02 | edit_note_text | Notes/Spring migration.md (first) | applied |  |",
	"| I03 | skip | Inbox/Blurry heron photo.md | applied |  |",
	"",
].join("\n");

const NOTES: Readonly<Record<string, string>> = {
	"Maps/Birdwatching (MOC).md": "# Birdwatching\n\n## Field notes\n\n- [[Garden feeder log]]\n\n## Gear\n\n- [[Binoculars]]\n",
	"Notes/Spring migration.md":
		"---\ntags: [birds/migration]\n---\n\n# Spring migration\n\nFirst swallows over the pond today. Counts are in [[Swalow sightings]].\n",
	"Notes/Swallow sightings.md": "---\ntags: [birds/swallow]\n---\n\n# Swallow sightings\n\n| Date | Count |\n|------|-------|\n| 03-12 | 4 |\n| 03-14 | 11 |\n",
	"Notes/Garden feeder log.md": "---\ntags: [birds/feeder]\n---\n\n# Garden feeder log\n\nTwo blue tits and a robin before breakfast.\n",
	"Notes/Binoculars.md": "# Binoculars\n\n8x42, waterproof. Clean the lenses after rain.\n",
	"Inbox/Blurry heron photo.md": "# Blurry heron photo\n\nGrey shape by the reeds — heron or a post?\n",
	"Inbox/2026-03-14_0930_instructions.md":
		"# Instructions 2026-03-14 09:30\n\n- [x] I01 Link [[Spring migration]] in [[Birdwatching (MOC)]]\n- [x] I02 Fix the sightings link in [[Spring migration]]\n- [x] I03 Skip the blurry heron photo\n",
	"Inbox/2026-03-14_0945_instructions.md": "# Instructions 2026-03-14 09:45\n\n- [x] I01 Link [[Pesto]] in [[Kitchen herbs (MOC)]]\n",
	"Templates/Field note.md": "---\ntags: [birds/]\n---\n\n# {{title}}\n\n## Seen\n\n## Where\n",
};

/** data.json for the scenes; `overrides` let a scene change one setting (e.g. hooksPolicy "ask"). */
export function docsSettings(ports: { bridge: number }, overrides: Partial<PluginSettings> = {}): PluginSettings {
	const settings = hashiData("standard", ports, {
		tomoInboxFolder: DOCS_INBOX,
		executionMode: "confirm",
		runLogRetention: "always",
		hooksPolicy: "enabled",
		suggestionsTemplateFolder: "Templates",
		suggestionsLocationFolders: ["Notes", "Maps"],
		suggestionsTagFilters: ["birds/"],
		...overrides,
	});
	if (settings === null) throw new Error("the standard preset always has a data.json");
	return settings;
}

/** The docs vault file map: invented notes, both instruction sets, the gate hook, the run log, data.json. */
export function docsVault(ports: { bridge: number }, overrides: Partial<PluginSettings> = {}): VaultFiles {
	return {
		...NOTES,
		[DOCS_INSTRUCTION_SET]: RUNNING_SET,
		[DOCS_FAILING_SET]: FAILING_SET,
		[DOCS_GATE_HOOK]: GATE_HOOK_SOURCE,
		[DOCS_RUN_LOG]: RUN_LOG,
		[DATA_JSON]: JSON.stringify(docsSettings(ports, overrides), null, "\t"),
	};
}
