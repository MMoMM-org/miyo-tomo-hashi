/**
 * Seed of the stale-write guard walks (spec 009 T6.2; docs/live-testing.md "Stale-write guard walks").
 *
 * Why this file exists: the T6.2 walk asks whether Hashi, in a real Obsidian, (1) refuses nothing
 * when no note changed and (2) never overwrites a note the user edited after Tomo read it. The live
 * suite (stale-write-guards.test.ts) answers that on a vault built here: invented notes, a Tomo inbox
 * and ONE schema_version 5 instruction set with an action of each of the 7 guarded kinds, unguarded
 * actions around them and a `depends_on` chain. The module also names the edits a "user" makes in
 * walk B, the rename of walk C, the cards walk D decides on, and the outcome every action must have
 * in each walk.
 *
 * Every `expected_*` field is computed by Hashi's own guard registry (src/actions/guards) from the
 * seeded notes — the code that passes the vectors shared with Tomo — so no hash or line is typed in
 * by hand. The outcome tables are proven against the real executor on `FakeVaultFS`
 * (test/unit/obsidian-live/guardWalkSeed.test.ts); the live suite then holds real Obsidian to the
 * same tables.
 *
 * A pure file map: no `obsidian`, no FS, no env reads. All content is invented — never read from
 * the owner's QA vault `test/Hashi/`.
 */

import { EXPECTATIONS, type ExpectationSpec } from "../../src/actions/guards/expectations";
import type { GuardedKind } from "../../src/actions/guards/refusal";
import type { Action, InstructionSet } from "../../src/schema/types";
import type { PluginSettings } from "../../src/types/index";
import { DATA_JSON, hashiData, type VaultFiles } from "./fixtures";

/** Obsidian's config folder of a temp vault, as the harness writes it (the first segment of DATA_JSON). */
const CONFIG_DIR = DATA_JSON.slice(0, DATA_JSON.indexOf("/"));

/** Obsidian's own settings file of the walk vault (vault.ts merges it with the harness settings). */
export const GUARD_APP_JSON_PATH = `${CONFIG_DIR}/app.json`;

/** Every top-level entry of the walk vault. Content outside it is a leak (unit-tested). */
export const GUARD_ALLOWED_TOP_LEVEL: readonly string[] = [CONFIG_DIR, "Inbox", "Journal", "Maps", "Notes"];

export const GUARD_INBOX = "Inbox";
const STEM = "2026-12-29_0900";
export const GUARD_SET = `${GUARD_INBOX}/${STEM}_instructions.json`;
export const GUARD_PEER = `${GUARD_INBOX}/${STEM}_instructions.md`;
const SUGGESTIONS = `${GUARD_INBOX}/${STEM}_suggestions.md`;

/** The seven kinds a v5 guard can refuse. */
export const GUARDED_KINDS: readonly GuardedKind[] = [
	"add_relationship",
	"update_tracker",
	"replace_section",
	"replace_between_markers",
	"delete_source",
	"insert_under_marker",
	"edit_frontmatter",
];

// ---------------------------------------------------------------------------
// Notes (invented)
// ---------------------------------------------------------------------------

const RENDERED = `${GUARD_INBOX}/${STEM}_compost.md`;
const COMPOST = "Notes/Compost.md";
const SCRIBBLES = `${GUARD_INBOX}/Compost scribbles.md`;
const TALLY = `${GUARD_INBOX}/Water tally.md`;
const MOC = "Maps/Garden (MOC).md";
const BEDS = "Notes/Raised beds.md";
const SEEDS = "Notes/Seed list.md";
const WATERING = "Notes/Watering.md";
const TOMATOES = "Notes/Tomatoes.md";
const HERBS = "Notes/Herbs.md";
const DAILY = "Journal/2026-12-29.md";

const START_MARKER = "%% tomo:watering:start %%";
const END_MARKER = "%% tomo:watering:end %%";

const RELATIONSHIP_LINE = "up:: [[Garden (MOC)]], [[Tools (MOC)]]";
const MOC_ENTRY = "- [[Compost]]";

const NOTES: Readonly<Record<string, string>> = {
	[RENDERED]: "---\ntags: [garden/soil]\n---\n\n# Compost\n\nLayers, air and patience.\n",
	[SCRIBBLES]: "Alternate wet clippings with torn cardboard.\nTurn the heap every two weeks.\n",
	[TALLY]: "Monday: 2 cans on the beds, the pots got none.\n",
	[SUGGESTIONS]: "# Suggestions 2026-12-29 09:00\n\n- [x] Approved\n",
	[MOC]: "# Garden\n\n## Soil\n\n- [[Mulch]]\n\n## Plants\n\n- [[Tomatoes]]\n- [[Herbs]]\n",
	[BEDS]: "# Raised beds\n\nup:: [[Tools (MOC)]]\n\nTwo beds along the south fence, cedar boards.\n",
	[SEEDS]: "# Seed list\n\n## Sowing plan\n\n- Carrots in March\n- Beans in May\n\n## Leftovers\n\n- Half a packet of dill\n",
	[WATERING]: `# Watering\n\nThe hose timer sticks when it is cold.\n\n${START_MARKER}\n- Beds: every second day\n- Pots: daily\n${END_MARKER}\n`,
	[TOMATOES]: "# Tomatoes\n\n## Care\n\nPinch out the side shoots.\n\n## Harvest\n\nFrom late July.\n",
	[HERBS]: "---\nstatus: sprouting\n---\n\n# Herbs\n\nBasil sulks below ten degrees.\n",
	[DAILY]: "# 2026-12-29\n\nwater:: 2 cans\nmood:: calm\n\n## Log\n\n- Sharpened the secateurs.\n",
};

// ---------------------------------------------------------------------------
// The instruction set
// ---------------------------------------------------------------------------

/** `action` with the expectation Hashi's registry observes on the seeded note (never a typed-in value). */
function guarded<A extends Action>(spec: ExpectationSpec<A>, action: A): A {
	const path = spec.path(action);
	const observed = spec.observe(NOTES[path] ?? "", action);
	if (observed === null) throw new Error(`guard walk seed: ${action.id} ${action.action} finds no guarded place in ${path}`);
	return { ...action, ...spec.patch(observed) };
}

function actions(): Action[] {
	return [
		{ id: "I01", action: "move_note", source: RENDERED, destination: COMPOST, title: "Compost", applied: false },
		{
			id: "I02",
			action: "link_to_moc",
			target_moc: "Garden (MOC)",
			target_moc_path: MOC,
			anchor: { type: "heading", value: "Soil" },
			placement: "after",
			line_to_add: MOC_ENTRY,
			source_note_title: "Compost",
			depends_on: ["I01"],
			applied: false,
		},
		{
			id: "I03",
			action: "insert_under_marker",
			target_path: TOMATOES,
			anchor: { type: "heading", value: "Care" },
			placement: "inside",
			content: "related:: [[Compost]]",
			expected_absent_marker: "related::",
			depends_on: ["I01"],
			applied: false,
		},
		guarded(EXPECTATIONS.replace_section, {
			id: "I04",
			action: "replace_section",
			target_path: SEEDS,
			anchor: { type: "heading", value: "Sowing plan" },
			content: "\n- Carrots in March\n- Beans in May\n- Squash in June\n",
			applied: false,
		}),
		guarded(EXPECTATIONS.replace_between_markers, {
			id: "I05",
			action: "replace_between_markers",
			target_path: WATERING,
			start_marker: START_MARKER,
			end_marker: END_MARKER,
			content: "- Beds: every second day\n- Pots: daily\n- Greenhouse: mist each morning",
			applied: false,
		}),
		{
			id: "I06",
			action: "edit_frontmatter",
			path: HERBS,
			property: "status",
			operation: "set",
			value: "hardened-off",
			expected: "sprouting",
			applied: false,
		},
		guarded(EXPECTATIONS.add_relationship, {
			id: "I07",
			action: "add_relationship",
			target_moc_path: BEDS,
			marker: "up::",
			line: RELATIONSHIP_LINE,
			depends_on: ["I02"],
			applied: false,
		}),
		guarded(EXPECTATIONS.update_tracker, {
			id: "I08",
			action: "update_tracker",
			daily_note_path: DAILY,
			date: "2026-12-29",
			field: "water",
			value: "3 cans",
			syntax: "inline_field",
			applied: false,
		}),
		guarded(EXPECTATIONS.delete_source, {
			id: "I09",
			action: "delete_source",
			source_path: SCRIBBLES,
			reason: "Origin consumed by 1 atomic.",
			depends_on: ["I01"],
			applied: false,
		}),
		guarded(EXPECTATIONS.delete_source, {
			id: "I10",
			action: "delete_source",
			source_path: TALLY,
			reason: "Origin consumed by 1 tracker update.",
			depends_on: ["I08"],
			applied: false,
		}),
	];
}

/** The set as Tomo writes it: schema_version 5, every guard field present. */
export function guardWalkSet(): InstructionSet {
	const all = actions();
	return {
		schema_version: "5",
		type: "tomo-instructions",
		generated: "2026-12-29T09:00:00Z",
		profile: "default",
		source_suggestions: `${STEM}_suggestions`,
		tomo_version: "0.52.0",
		action_count: all.length,
		md_peer: `${STEM}_instructions`,
		tomo: {
			doc_type: "instructions",
			state: "pending-apply",
			run_id: "run-guard-walk",
			updated_at: "2026-12-29T09:00:00Z",
			sources: [{ path: SUGGESTIONS }, { path: SCRIBBLES }, { path: TALLY }],
		},
		actions: all,
	};
}

/** The readable peer: frontmatter as Tomo writes it, one `### I##` heading with an open Applied box per action. */
function peer(set: InstructionSet): string {
	const sources = (set.tomo?.sources ?? []).map((s) => `    - path: "${s.path ?? ""}"`);
	const head = [
		"---",
		"doc_type: tomo-instructions",
		`generated: ${set.generated}`,
		`action_count: ${set.actions.length}`,
		"tomo:",
		"  doc_type: instructions",
		"  state: pending-apply",
		"  run_id: run-guard-walk",
		"  sources:",
		...sources,
		"---",
		"",
		"# Tomo Instructions — 2026-12-29 09:00",
		"",
		"## Actions",
		"",
	];
	const body = set.actions.flatMap((a) => [`### ${a.id} — ${a.action}`, "- [ ] Applied", ""]);
	return [...head, ...body].join("\n");
}

/** Every text file of the walk vault outside Obsidian's config folder, the set's peer included (not the set itself). */
export function guardWalkNotes(): Record<string, string> {
	return { ...NOTES, [GUARD_PEER]: peer(guardWalkSet()) };
}

// ---------------------------------------------------------------------------
// Settings and the vault
// ---------------------------------------------------------------------------

/** data.json for the walks: confirm mode (a summary to read), every run log kept, no hooks, no clean-up. */
export function guardWalkSettings(ports: { bridge: number }, overrides: Partial<PluginSettings> = {}): PluginSettings {
	const settings = hashiData("standard", ports, {
		tomoInboxFolder: GUARD_INBOX,
		executionMode: "confirm",
		runLogRetention: "always",
		hooksPolicy: "disabled",
		cleanupAfterFullApply: false,
		// Asked once per install; a notice that is not the run-end notice would only blur the walk.
		permanentDeleteWarningShown: true,
		...overrides,
	});
	if (settings === null) throw new Error("the standard preset always has a data.json");
	return settings;
}

/**
 * Obsidian's own settings for a walk vault. `trashOption: "local"`: a deleted source goes to the temp
 * vault's `.trash/`, never to the owner's system trash. `alwaysUpdateLinks`: a rename never stops at a
 * "update links?" prompt.
 */
export const GUARD_APP_JSON: Readonly<Record<string, unknown>> = { trashOption: "local", alwaysUpdateLinks: true };

/** `files` (vault-relative path → content) as a walk vault: plus Hashi's data.json and Obsidian's app.json. */
export function walkVault(files: VaultFiles, ports: { bridge: number }, overrides: Partial<PluginSettings> = {}): VaultFiles {
	return {
		...files,
		[GUARD_APP_JSON_PATH]: JSON.stringify(GUARD_APP_JSON),
		[DATA_JSON]: JSON.stringify(guardWalkSettings(ports, overrides), null, "\t"),
	};
}

/** The seeded walk vault: the invented notes, the set and its peer, data.json, app.json. */
export function guardWalkVault(ports: { bridge: number }, overrides: Partial<PluginSettings> = {}): VaultFiles {
	return walkVault({ ...guardWalkNotes(), [GUARD_SET]: JSON.stringify(guardWalkSet(), null, "\t") }, ports, overrides);
}

// ---------------------------------------------------------------------------
// Outcomes
// ---------------------------------------------------------------------------

/** An action's outcome as the walks compare it: a guard refusal apart from any other failure. */
export type WalkOutcome = "applied" | "skipped-already" | "skipped-dependency" | "skipped-cancelled" | "failed" | "refused" | "pending";

/** The walk's reading of an executor outcome (also of one read back over CDP as JSON). */
export function classifyOutcome(outcome: { readonly kind: string; readonly refusal?: unknown } | null | undefined): WalkOutcome {
	if (outcome === null || outcome === undefined) return "pending";
	if (outcome.kind === "failed") return outcome.refusal === undefined || outcome.refusal === null ? "failed" : "refused";
	if (outcome.kind === "applied" || outcome.kind === "skipped-already" || outcome.kind === "skipped-dependency" || outcome.kind === "skipped-cancelled") return outcome.kind;
	throw new Error(`unknown outcome kind ${JSON.stringify(outcome.kind)}`);
}

const IDS = ["I01", "I02", "I03", "I04", "I05", "I06", "I07", "I08", "I09", "I10"] as const;

function outcomes(by: Partial<Record<(typeof IDS)[number], WalkOutcome>>, rest: WalkOutcome): Record<string, WalkOutcome> {
	return Object.fromEntries(IDS.map((id) => [id, by[id] ?? rest]));
}

/** Walk A — no edit: every action applies. */
export const WALK_A_OUTCOMES: Readonly<Record<string, WalkOutcome>> = outcomes({}, "applied");

/** The run-end notice of walk A. */
export const WALK_A_NOTICE = "Hashi run complete — 10 applied, 0 failed";

/** Walk B — one edit per guarded kind: the move and the MOC entry apply, seven actions refuse, I10 waits for I08. */
export const WALK_B_OUTCOMES: Readonly<Record<string, WalkOutcome>> = outcomes({ I01: "applied", I02: "applied", I10: "skipped-dependency" }, "refused");

/** The run-end notice of walk B. */
export const WALK_B_NOTICE = "Hashi run complete — 2 applied, 0 failed, 7 refused — decide in the Instruction Fixer";

/** Walk C — the MOC renamed: its entry fails plainly, the relationship that depends on it waits. */
export const WALK_C_OUTCOMES: Readonly<Record<string, WalkOutcome>> = outcomes({ I02: "failed", I07: "skipped-dependency" }, "applied");

/** The notes an action's change shows in (for `changeMissing`). */
export function changePaths(action: Action): string[] {
	switch (action.action) {
		case "move_note":
			return [action.source, action.destination];
		case "link_to_moc":
			return [action.target_moc_path ?? ""];
		case "insert_under_marker":
		case "replace_section":
		case "replace_between_markers":
			return [action.target_path];
		case "edit_frontmatter":
			return [action.path];
		case "add_relationship":
			return [action.target_moc_path];
		case "update_tracker":
			return [action.daily_note_path];
		case "delete_source":
			return [action.source_path];
		default:
			return [];
	}
}

/**
 * Null when `action`'s change is in the vault exactly once, else what is wrong. `read` answers a
 * note's content, null for a file that does not exist. Covers the kinds of the seeded set.
 */
export function changeMissing(action: Action, read: (path: string) => string | null): string | null {
	const once = (path: string, text: string): string | null => {
		const found = (read(path) ?? "").split(text).length - 1;
		return found === 1 ? null : `${action.id} ${action.action}: ${path} holds the change ${found}× (expected once)`;
	};
	switch (action.action) {
		case "move_note":
			if (read(action.source) !== null) return `${action.id} move_note: ${action.source} is still there`;
			return read(action.destination) === null ? `${action.id} move_note: ${action.destination} is missing` : null;
		case "link_to_moc":
			return once(action.target_moc_path ?? "", action.line_to_add);
		case "insert_under_marker":
			return once(action.target_path, action.content);
		case "replace_section":
		case "replace_between_markers":
			return once(action.target_path, action.content.trim());
		case "edit_frontmatter":
			return once(action.path, `${action.property}: ${String(action.value)}`);
		case "add_relationship":
			return once(action.target_moc_path, action.line);
		case "update_tracker":
			return once(action.daily_note_path, `${action.field}:: ${String(action.value)}`);
		case "delete_source":
			return read(action.source_path) === null ? null : `${action.id} delete_source: ${action.source_path} was not deleted`;
		default:
			return `${action.id}: no check for ${action.action}`;
	}
}

// ---------------------------------------------------------------------------
// Walk B — the user's edits
// ---------------------------------------------------------------------------

export interface WalkEdit {
	readonly kind: GuardedKind;
	readonly actionId: string;
	/** The guard field the refusal names. */
	readonly field: string;
	/** The note the user edits. */
	readonly path: string;
	/** The note after the user's edit. */
	edit(content: string): string;
	/** What the user typed: must still be in the note after the run, and in no log, notice or summary. */
	readonly userTexts: readonly string[];
}

/** Replaces `find` (which must be there exactly once) by `replacement`. */
function swap(find: string, replacement: string): (content: string) => string {
	return (content) => {
		if (content.split(find).length !== 2) throw new Error(`guard walk edit: ${JSON.stringify(find)} is not in the note exactly once`);
		return content.replace(find, () => replacement);
	};
}

export const WALK_B_EDITS: readonly WalkEdit[] = [
	{
		kind: "add_relationship",
		actionId: "I07",
		field: "expected_line",
		path: BEDS,
		edit: swap("up:: [[Tools (MOC)]]", "up:: [[Tools (MOC)]], [[Shed plans]]"),
		userTexts: ["Shed plans"],
	},
	{
		kind: "update_tracker",
		actionId: "I08",
		field: "expected_value",
		path: DAILY,
		edit: swap("water:: 2 cans", "water:: 9 cans"),
		userTexts: ["9 cans"],
	},
	{
		kind: "replace_section",
		actionId: "I04",
		field: "expected_section_sha256",
		path: SEEDS,
		edit: swap("- Beans in May", "- Beans in late April, under fleece"),
		userTexts: ["under fleece"],
	},
	{
		kind: "replace_between_markers",
		actionId: "I05",
		field: "expected_block_sha256",
		path: WATERING,
		edit: swap("- Pots: daily", "- Pots: twice a day in a heatwave"),
		userTexts: ["heatwave"],
	},
	{
		kind: "delete_source",
		actionId: "I09",
		field: "expected_body_sha256",
		path: SCRIBBLES,
		edit: (content) => `${content}Ask next door for leaf mould.\n`,
		userTexts: ["leaf mould"],
	},
	{
		kind: "insert_under_marker",
		actionId: "I03",
		field: "expected_absent_marker",
		path: TOMATOES,
		edit: swap("Pinch out the side shoots.", "Pinch out the side shoots.\nrelated:: [[Peppers]]"),
		userTexts: ["related:: [[Peppers]]"],
	},
	{
		kind: "edit_frontmatter",
		actionId: "I06",
		field: "expected",
		path: HERBS,
		edit: swap("status: sprouting", "status: bolted"),
		userTexts: ["bolted"],
	},
];

/** The frontmatter property the set edits, with the values the metadata cache must show before a run. */
export const GUARD_FRONTMATTER = { path: HERBS, property: "status", seeded: "sprouting", edited: "bolted" } as const;

// ---------------------------------------------------------------------------
// Walk C — the rename
// ---------------------------------------------------------------------------

/** The user renames the MOC that I02 targets; I07 depends on I02. No seeded note links to it. */
export const WALK_C_RENAME = {
	actionId: "I02",
	from: MOC,
	to: "Maps/Garden plants (MOC).md",
	dependents: ["I07"],
	/** What I02 would have added: must be in neither file afterwards. */
	entry: MOC_ENTRY,
} as const;

// ---------------------------------------------------------------------------
// Walk D — decisions in the Instruction Fixer, after walk B
// ---------------------------------------------------------------------------

export const WALK_D = {
	/** Apply anyway and confirm: only this change is written. */
	applyAnyway: "I07",
	/** Where Apply anyway writes, and the line it leaves there. */
	applied: { path: BEDS, text: RELATIONSHIP_LINE },
	/** The note changes again after the panel showed it; Apply anyway then writes nothing. */
	changedAgain: {
		actionId: "I04",
		path: SEEDS,
		edit: swap("- Carrots in March", "- Carrots once the frost is gone"),
		userTexts: ["once the frost is gone"],
	},
	/** Drop: never attempted again. */
	drop: "I08",
	/** What depends on the dropped change: skipped in every later run; its source stays. */
	dropDependents: ["I10"],
	dropDependentSource: TALLY,
	/** Refusals that offer Drop only: the absent marker, the frontmatter edit. */
	dropOnly: ["I03", "I06"],
	/** Which of them shows the note's current text (the frontmatter edit shows none). */
	dropOnlyWithCurrentText: ["I03"],
	/** Lines the set wrote once and a second run must not write again. */
	enteredOnce: [
		{ path: MOC, text: MOC_ENTRY },
		{ path: BEDS, text: RELATIONSHIP_LINE },
	],
} as const;

/** The second run of the set after walk D: applied and dropped actions are not attempted at all. */
export const WALK_D_RERUN_OUTCOMES: Readonly<Record<string, WalkOutcome>> = {
	I03: "refused",
	I04: "refused",
	I05: "refused",
	I06: "refused",
	I09: "refused",
	I10: "skipped-dependency",
};

// ---------------------------------------------------------------------------
// Sentinels
// ---------------------------------------------------------------------------

/**
 * Note text and values of the walk vault — seeded, proposed by "Tomo" or typed by the "user". None may
 * appear in a run log, a notice, the summary or the status bar (PRD F6-AC7). Paths, headings, marker
 * ids and field names are structure and may be logged, so no sentinel is part of one (unit-tested).
 */
export const GUARD_SENTINELS: readonly string[] = [
	"patience",
	"torn cardboard",
	"pots got none",
	"Mulch",
	"Tools (MOC)",
	"cedar boards",
	"Carrots",
	"Beans in",
	"Squash",
	"packet of dill",
	"hose timer",
	"every second day",
	"mist each morning",
	"side shoots",
	"late July",
	"sprouting",
	"hardened-off",
	"Basil",
	"2 cans",
	"3 cans",
	"secateurs",
	...WALK_B_EDITS.flatMap((e) => e.userTexts),
	...WALK_D.changedAgain.userTexts,
];
