/**
 * Seed presets of the live harness (spec 008, SDD ADR-5 and "Application Data Models", PRD F1 AC2/AC4,
 * F7 AC1).
 *
 * Why this file exists: each live check starts Obsidian on a vault built from one of three presets —
 * `fresh` (no data.json, first install), `standard` (defaults + a free bridge port + an invented
 * token) and `upgrade` (a settings_version 2 file with every editable setting non-default, for 007
 * rows 4.1 and 9.19). Seeds are built in code because `.gitignore` ignores every `data.json`, and all
 * content is invented — never read from the owner's QA vault `test/Hashi/` (CON-4). No seed sets
 * `chosenInstanceName`, so Hashi never dials Docker, and none takes 23026 (Kado) or 23027 (the
 * default bridge port the owner's own Obsidian may hold, CON-6).
 *
 * `src/types` is value-imported: it has only type imports, no `obsidian`, so jiti scripts can load it.
 */

import { DEFAULT_SETTINGS, type PluginSettings } from "../../src/types/index";
import { PLUGIN_ID } from "./vault";

export type SeedPreset = "fresh" | "standard" | "upgrade";
export const SEED_PRESETS: readonly SeedPreset[] = ["fresh", "standard", "upgrade"];

/** Vault-relative path → file content. */
export type VaultFiles = Record<string, string | Uint8Array>;

/** Where Obsidian keeps Hashi's data in the vault. */
export const DATA_JSON = `.obsidian/plugins/${PLUGIN_ID}/data.json`;

/** Invented bridge token in Hashi's `hashi_<UUID>` format. */
export const SEED_TOKEN = "hashi_5eed0008-0000-4000-8000-0b5d1a4e0001";

/** 23026 = Kado, 23027 = Hashi's default bridge port (possibly held by the owner's Obsidian). */
const RESERVED_PORTS = [23026, 23027];

/** A location folder the seeded vault does not have (007 row 9.19: stays listed and deletable). */
export const MISSING_FOLDER = "Archive/Gone";

/** Invented notes shared by every preset; their folders back the upgrade seed's folder settings. */
const NOTES: Readonly<Record<string, string>> = {
	"Welcome.md": "# Welcome\n\nA throwaway vault for Hashi's live checks.\n",
	"Inbox/Read later.md": "# Read later\n\n- an invented reading list entry\n",
	"Projects/Birdhouse.md": "---\ntags: [project/birdhouse]\n---\n\n# Birdhouse\n\nCut the roof panels.\n",
	"Areas/Garden.md": "---\ntags: [area/garden]\n---\n\n# Garden\n\nWater the tomatoes.\n",
	"Templates/Daily.md": "# {{date}}\n\n## Notes\n",
	"Scripts/hooks/README.md": "Hook scripts for the live vault (none on purpose).\n",
};

function upgradeSettings(bridge: number): PluginSettings {
	return {
		...DEFAULT_SETTINGS,
		settings_version: 2,
		chosenInstanceName: null,
		// The 13 editable settings, each non-default.
		containerComponent: "stories",
		ideBridgeEnabled: true,
		ideBridgePort: bridge,
		ideBridgeAuthToken: SEED_TOKEN,
		tomoInboxFolder: "Inbox",
		executionMode: "auto-run",
		runLogRetention: "only-after-failed",
		cleanupAfterFullApply: true,
		hooksDir: "Scripts/hooks",
		hooksPolicy: "disabled",
		debugLogging: true,
		suggestionsTemplateFolder: "Templates",
		suggestionsLocationFolders: ["Projects", MISSING_FOLDER, "Areas"],
		suggestionsTagFilters: ["project/", "area/"],
	};
}

/**
 * The preset's `data.json` content, or null for no file. `overrides` apply last and are the only way
 * to put a reserved port into a seed (the default-port rows, which skip when 23027 is busy).
 */
export function hashiData(preset: SeedPreset, ports: { bridge: number }, overrides: Partial<PluginSettings> = {}): PluginSettings | null {
	if (preset === "fresh") return null;
	if (RESERVED_PORTS.includes(ports.bridge)) {
		throw new Error(`Seed bridge port ${ports.bridge} is reserved (23026 Kado, 23027 default) — use freePort().`);
	}
	const base: PluginSettings =
		preset === "standard"
			? { ...DEFAULT_SETTINGS, ideBridgePort: ports.bridge, ideBridgeAuthToken: SEED_TOKEN, chosenInstanceName: null }
			: upgradeSettings(ports.bridge);
	// structuredClone: no seed shares an array with DEFAULT_SETTINGS or another call.
	return structuredClone({ ...base, ...overrides });
}

/** The preset's file map: invented notes, the preset's data.json, then `extra` (which may replace any of them). */
export function buildVault(preset: SeedPreset, ports: { bridge: number }, extra: VaultFiles = {}, overrides: Partial<PluginSettings> = {}): VaultFiles {
	const data = hashiData(preset, ports, overrides);
	return {
		...NOTES,
		...(data === null ? {} : { [DATA_JSON]: JSON.stringify(data, null, "\t") }),
		...extra,
	};
}
