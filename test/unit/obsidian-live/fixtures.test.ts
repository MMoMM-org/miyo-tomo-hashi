// @vitest-environment node
/**
 * Seed presets of the live harness (spec 008 T1.3, SDD ADR-5, PRD F1 AC2/AC4,
 * F7 AC1): `fresh` (no data.json), `standard` (defaults + free bridge port +
 * invented token) and `upgrade` (a settings_version 2 file with every editable
 * setting non-default, for 007 rows 4.1 and 9.19). Seeds must never make Hashi
 * contact Docker, never take the default/Kado ports, and never point into the
 * owner's real QA vault.
 */
import { describe, expect, it } from "vitest";
import { loadSettings } from "../../../src/connection/settingsPersistence";
import { DEFAULT_SETTINGS, type PluginSettings } from "../../../src/types/index";
import { buildVault, DATA_JSON, hashiData, SEED_PRESETS, SEED_TOKEN } from "../../obsidian-live/fixtures";

const BRIDGE = 41234;
const RESERVED_PORTS = [23026, 23027];

/**
 * The 13 settings the 007 settings tab edits: the 11 control keys of
 * `src/settings/definitions.ts` plus the 2 list keys of `src/settings/lists.ts`.
 */
const EDITABLE_KEYS = [
	// Tomo chat
	"containerComponent",
	// Tomo context (IDE bridge)
	"ideBridgeEnabled",
	"ideBridgePort",
	// Instruction executor
	"tomoInboxFolder",
	"executionMode",
	"runLogRetention",
	"cleanupAfterFullApply",
	"hooksDir",
	"hooksPolicy",
	"debugLogging",
	// Suggestions editor
	"suggestionsTemplateFolder",
	// Lists
	"suggestionsLocationFolders",
	"suggestionsTagFilters",
] as const satisfies readonly (keyof PluginSettings)[];

function seed(preset: "standard" | "upgrade"): PluginSettings {
	const data = hashiData(preset, { bridge: BRIDGE });
	if (data === null) throw new Error(`${preset} seed has no data.json`);
	return data;
}

/** Every string inside a JSON-like value (keys included). */
function strings(value: unknown): string[] {
	if (typeof value === "string") return [value];
	if (Array.isArray(value)) return value.flatMap(strings);
	if (typeof value === "object" && value !== null) return Object.entries(value).flatMap(([k, v]) => [k, ...strings(v)]);
	return [];
}

const textOf = (content: string | Uint8Array): string =>
	typeof content === "string" ? content : new TextDecoder().decode(content);

describe("hashiData", () => {
	it("fresh has no data.json, so Hashi starts from its defaults", () => {
		expect(hashiData("fresh", { bridge: BRIDGE })).toBeNull();
	});

	it("standard is the defaults with the given bridge port, an invented token and no chosen instance", () => {
		expect(seed("standard")).toEqual({
			...DEFAULT_SETTINGS,
			ideBridgePort: BRIDGE,
			ideBridgeAuthToken: SEED_TOKEN,
			chosenInstanceName: null,
		});
		expect(SEED_TOKEN).toMatch(/^hashi_[0-9a-f-]{36}$/);
	});

	it("upgrade is a settings_version 2 file with all 13 editable settings non-default", () => {
		const data = seed("upgrade");
		expect(data.settings_version).toBe(2);
		for (const key of EDITABLE_KEYS) {
			expect.soft(data[key], key).not.toEqual(DEFAULT_SETTINGS[key]);
		}
		expect(data.ideBridgeEnabled).toBe(true);
		expect(data.ideBridgePort).toBe(BRIDGE);
		expect(data.ideBridgeAuthToken).toBe(SEED_TOKEN);
	});

	it("upgrade lists hold several entries, one of them a folder the vault does not have (007 row 9.19)", () => {
		const data = seed("upgrade");
		const vault = buildVault("upgrade", { bridge: BRIDGE });
		const folders = new Set(Object.keys(vault).flatMap((file) => file.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))));

		expect(data.suggestionsTagFilters.length).toBeGreaterThanOrEqual(2);
		expect(data.suggestionsLocationFolders.length).toBeGreaterThanOrEqual(2);
		const missing = data.suggestionsLocationFolders.filter((f) => !folders.has(f));
		expect(missing).toHaveLength(1);
		expect(data.suggestionsLocationFolders.filter((f) => folders.has(f)).length).toBeGreaterThanOrEqual(1);
		// The folder settings point at folders the seeded vault has.
		for (const key of ["tomoInboxFolder", "suggestionsTemplateFolder"] as const) {
			expect(folders.has(data[key]), key).toBe(true);
		}
	});

	it("upgrade survives Hashi's settings_version 2 → 3 migration with every value carried over", async () => {
		const stored = seed("upgrade");
		const loaded = await loadSettings({
			loadData: () => Promise.resolve(structuredClone(stored)),
			saveData: () => Promise.resolve(),
		});

		expect(loaded).toEqual({ ...stored, settings_version: DEFAULT_SETTINGS.settings_version });
		for (const key of EDITABLE_KEYS) {
			expect.soft(loaded[key], key).not.toEqual(DEFAULT_SETTINGS[key]);
		}
	});

	it.each(SEED_PRESETS)("%s never lets Hashi contact Docker (no chosen instance)", (preset) => {
		const data = hashiData(preset, { bridge: BRIDGE });
		expect(data?.chosenInstanceName ?? null).toBeNull();
	});

	it.each(["standard", "upgrade"] as const)("%s refuses the default bridge port and Kado's port", (preset) => {
		for (const port of RESERVED_PORTS) {
			expect(() => hashiData(preset, { bridge: port })).toThrow(/23026|23027|reserved/);
		}
	});

	it.each(SEED_PRESETS)("no %s seed carries port 23026 or 23027", (preset) => {
		const data = hashiData(preset, { bridge: BRIDGE });
		const ports = data === null ? [] : [data.ideBridgePort];
		expect(ports.filter((p) => RESERVED_PORTS.includes(p))).toEqual([]);
	});

	it("applies overrides last", () => {
		expect(hashiData("standard", { bridge: BRIDGE }, { ideBridgeEnabled: true })?.ideBridgeEnabled).toBe(true);
		expect(hashiData("fresh", { bridge: BRIDGE }, { ideBridgeEnabled: true })).toBeNull();
	});

	it("returns a new object per call, so a test cannot change another test's seed", () => {
		const a = seed("upgrade");
		a.suggestionsTagFilters.push("mutated/");
		expect(seed("upgrade").suggestionsTagFilters).not.toContain("mutated/");
	});
});

describe("buildVault", () => {
	it("fresh writes invented notes and no data.json", () => {
		const files = buildVault("fresh", { bridge: BRIDGE });
		expect(files[DATA_JSON]).toBeUndefined();
		expect(Object.keys(files).some((f) => f.endsWith(".md"))).toBe(true);
	});

	it.each(["standard", "upgrade"] as const)("%s writes the preset's data.json", (preset) => {
		const files = buildVault(preset, { bridge: BRIDGE });
		const content = files[DATA_JSON];
		expect(content).toBeDefined();
		expect(JSON.parse(textOf(content ?? ""))).toEqual(hashiData(preset, { bridge: BRIDGE }));
	});

	it("data.json sits in Hashi's plugin folder", () => {
		expect(DATA_JSON).toBe(".obsidian/plugins/miyo-tomo-hashi/data.json");
	});

	it("adds extra files and lets them replace a seeded one", () => {
		const files = buildVault("standard", { bridge: BRIDGE }, { "Extra/One.md": "# One\n", [DATA_JSON]: "{}" });
		expect(files["Extra/One.md"]).toBe("# One\n");
		expect(files[DATA_JSON]).toBe("{}");
	});

	it("passes overrides into data.json", () => {
		const files = buildVault("standard", { bridge: BRIDGE }, {}, { debugLogging: true });
		expect(JSON.parse(textOf(files[DATA_JSON] ?? "")).debugLogging).toBe(true);
	});

	it.each(SEED_PRESETS)("%s never points into the owner's QA vault test/Hashi/", (preset) => {
		const files = buildVault(preset, { bridge: BRIDGE });
		const all = [...Object.keys(files), ...Object.values(files).map(textOf), ...strings(hashiData(preset, { bridge: BRIDGE }))];
		expect(all.filter((s) => /test[/\\]Hashi/i.test(s))).toEqual([]);
	});
});
