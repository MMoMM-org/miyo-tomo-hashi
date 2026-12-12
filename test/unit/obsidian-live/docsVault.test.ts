// @vitest-environment node
/**
 * Docs demo vault of the live harness (spec 008 T4.2, SDD ADR-5/ADR-9, PRD F6 AC5): the invented vault
 * the 12 docs screenshot scenes run on. Guards that its instruction sets pass Hashi's own validator
 * (so a scene never shows a validation error by accident), that the failing variant really fails at
 * execution time, that the gate hook is a `.cjs` file Hashi's loader accepts and that it blocks until
 * released, that the content stays inside an invented folder allowlist, and that the run-log fixture
 * is exactly what Hashi's RunLogWriter would write for the frozen timestamps.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import * as vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { RunLogWriter } from "../../../src/executor/runLog";
import type { ActionRecord } from "../../../src/executor/state";
import { validate } from "../../../src/schema/validator";
import type { InstructionSet } from "../../../src/schema/types";
import { buildRunLogFilename } from "../../../src/util/filenames";
import type { VaultFS } from "../../../src/vault/VaultFS";
import {
	DOCS_ALLOWED_TOP_LEVEL,
	DOCS_FAILING_SET,
	DOCS_FROZEN_CLOCK,
	DOCS_GATE_GLOBAL,
	DOCS_GATE_HOOK,
	DOCS_GATE_TIMEOUT_MS,
	DOCS_INBOX,
	DOCS_INSTRUCTION_SET,
	DOCS_RUN_LOG,
	DOCS_RUN_LOG_ENDED,
	DOCS_RUN_LOG_STARTED,
	docsSettings,
	docsVault,
	DOCS_BRIDGE_PORT,
	type LocalTime,
	holdDocGateSnippet,
	releaseDocGateSnippet,
	docGateReachedSnippet,
} from "../../obsidian-live/docsVault";
import { DATA_JSON } from "../../obsidian-live/fixtures";
import { createTempVault } from "../../obsidian-live/vault";

const BRIDGE = 41234;
const files = docsVault({ bridge: BRIDGE });

function text(path: string): string {
	const content = files[path];
	if (typeof content !== "string") throw new Error(`${path} is not a text file in the docs vault`);
	return content;
}

function instructionSet(path: string): InstructionSet {
	const outcome = validate(JSON.parse(text(path)));
	if (!outcome.ok) throw new Error(`${path}: ${outcome.message}`);
	return outcome.data;
}

describe("docs demo vault — instruction sets", () => {
	it.each([DOCS_INSTRUCTION_SET, DOCS_FAILING_SET])("%s passes Hashi's schema validator", (path) => {
		expect(validate(JSON.parse(text(path)))).toMatchObject({ ok: true });
	});

	it.each([DOCS_INSTRUCTION_SET, DOCS_FAILING_SET])("%s lives in the inbox and has a .md peer (the file menu shows on .md only)", (path) => {
		expect(path.startsWith(`${DOCS_INBOX}/`)).toBe(true);
		expect(path.endsWith("_instructions.json")).toBe(true);
		expect(typeof files[path.replace(/\.json$/, ".md")]).toBe("string");
		expect(instructionSet(path).action_count).toBe(instructionSet(path).actions.length);
	});

	it("the running set's targets exist (it applies cleanly) and it passes the gate hook's action kind", () => {
		const set = instructionSet(DOCS_INSTRUCTION_SET);
		for (const action of set.actions) {
			if (action.action === "link_to_moc") {
				const moc = text(action.target_moc_path ?? "");
				expect(moc).toContain(`## ${action.anchor.value ?? ""}`);
			}
			if (action.action === "edit_note_text") expect(text(action.path)).toContain(action.match);
		}
		expect(set.actions.some((a) => `before-${a.action}.cjs` === DOCS_GATE_HOOK.split("/").pop())).toBe(true);
	});

	it("the failing set targets a MOC the vault does not have (link_to_moc fails with 'MOC target missing')", () => {
		const set = instructionSet(DOCS_FAILING_SET);
		const links = set.actions.filter((a) => a.action === "link_to_moc");
		expect(links.length).toBeGreaterThan(0);
		for (const link of links) {
			if (link.action !== "link_to_moc") continue;
			expect(link.target_moc_path).toBeTruthy();
			expect(files[link.target_moc_path ?? ""]).toBeUndefined();
			expect(Object.keys(files).some((p) => p.endsWith(`/${link.target_moc}.md`))).toBe(false);
		}
	});
});

describe("docs demo vault — gate hook", () => {
	it("is a .cjs file in the seeded hooks directory (Electron treats .js as ESM)", () => {
		expect(DOCS_GATE_HOOK.endsWith(".cjs")).toBe(true);
		const settings = docsSettings({ bridge: BRIDGE });
		expect(DOCS_GATE_HOOK.startsWith(`${settings.hooksDir}/`)).toBe(true);
		expect(Object.keys(files).filter((p) => p.endsWith(".js"))).toEqual([]);
	});

	function loadHook(window: Record<string, unknown>): (ctx: unknown) => Promise<unknown> {
		const module = { exports: {} as unknown };
		vm.runInNewContext(text(DOCS_GATE_HOOK), { module, exports: module.exports, window, globalThis: window, setTimeout, Date });
		expect(typeof module.exports).toBe("function");
		return module.exports as (ctx: unknown) => Promise<unknown>;
	}

	it("passes straight through when no gate is held", async () => {
		await expect(loadHook({})({})).resolves.toBeUndefined();
	});

	it("blocks while the gate is held, reports that it was reached, and returns once released", async () => {
		const window: Record<string, unknown> = {};
		const evalIn = (snippet: string): unknown => vm.runInNewContext(snippet, { window });
		evalIn(holdDocGateSnippet());
		expect(evalIn(docGateReachedSnippet())).toBe(false);
		let done = false;
		const run = loadHook(window)({}).then(() => { done = true; });
		await new Promise((r) => setTimeout(r, 120));
		expect(done).toBe(false);
		expect(evalIn(docGateReachedSnippet())).toBe(true);
		evalIn(releaseDocGateSnippet());
		await run;
		expect(done).toBe(true);
		expect(DOCS_GATE_GLOBAL).toBe("__hashiDocGate");
	});

	it("gives up on its own before Hashi's 30 s hook timeout, so a forgotten gate never hangs a run", () => {
		expect(DOCS_GATE_TIMEOUT_MS).toBeLessThan(30_000);
		expect(text(DOCS_GATE_HOOK)).toContain(String(DOCS_GATE_TIMEOUT_MS));
	});

	it("returns on its own once DOCS_GATE_TIMEOUT_MS passed while the gate stays held", async () => {
		vi.useFakeTimers();
		try {
			const window: Record<string, unknown> = {};
			vm.runInNewContext(holdDocGateSnippet(), { window });
			// loadHook hands the (now fake) setTimeout and Date to the hook.
			let done = false;
			const run = loadHook(window)({}).then(() => { done = true; });
			await vi.advanceTimersByTimeAsync(DOCS_GATE_TIMEOUT_MS - 1_000);
			expect(done).toBe(false);
			await vi.advanceTimersByTimeAsync(1_100);
			expect(done).toBe(true);
			await run;
			expect((window[DOCS_GATE_GLOBAL] as { held: boolean }).held).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("docs demo vault — invented content only", () => {
	it("every path sits under the invented top-level allowlist (never the owner's QA vault layout)", () => {
		const outside = Object.keys(files).filter((p) => {
			const top = p.split("/")[0] ?? "";
			return !DOCS_ALLOWED_TOP_LEVEL.includes(top);
		});
		expect(outside).toEqual([]);
		// A denylist guard over a hand-written map, not proof that the content is invented: it catches the
		// recognisable leaks — the owner's numbered folders and Tomo's default layout ("100 Inbox",
		// "Atlas/200 Maps"), the QA vault path, host paths in file content — from a copied fixture.
		for (const p of Object.keys(files)) {
			expect(p).not.toMatch(/(^|\/)\d{3} /);
			expect(p).not.toMatch(/^Atlas\//);
			expect(p).not.toContain("test/Hashi");
		}
		for (const [p, content] of Object.entries(files)) {
			if (typeof content === "string") expect(content, p).not.toMatch(/test\/Hashi|\/Volumes\/|\/Users\//);
		}
	});

	it("seeds Hashi's data.json for the scenes: inbox, hooks enabled, run log always, no Docker instance", () => {
		const data = JSON.parse(text(DATA_JSON)) as Record<string, unknown>;
		expect(data).toMatchObject({
			tomoInboxFolder: DOCS_INBOX,
			hooksPolicy: "enabled",
			runLogRetention: "always",
			chosenInstanceName: null,
			ideBridgePort: BRIDGE,
		});
		const settings = docsSettings({ bridge: BRIDGE });
		for (const folder of [settings.suggestionsTemplateFolder, ...settings.suggestionsLocationFolders]) {
			expect(Object.keys(files).some((p) => p.startsWith(`${folder}/`)), folder).toBe(true);
		}
	});

	it("scene overrides reach data.json (e.g. hooksPolicy 'ask' for the hook-disclosure scene)", () => {
		const data = JSON.parse(text(DATA_JSON)) as Record<string, unknown>;
		expect(data.hooksPolicy).toBe("enabled");
		const asked = docsVault({ bridge: BRIDGE }, { hooksPolicy: "ask" });
		expect(JSON.parse(asked[DATA_JSON] as string)).toMatchObject({ hooksPolicy: "ask" });
	});
});

describe("docs demo vault — run-log fixture and frozen clock", () => {
	it("frozen timestamps are fixed literal values", () => {
		expect(DOCS_FROZEN_CLOCK).toBe("2026-03-14T09:30:00.000Z");
		expect(DOCS_RUN_LOG_STARTED).toEqual({ year: 2026, month: 3, day: 14, hour: 9, minute: 31, second: 5 });
		expect(DOCS_RUN_LOG_ENDED).toEqual({ year: 2026, month: 3, day: 14, hour: 9, minute: 31, second: 7 });
		expect(docsVault({ bridge: BRIDGE })).toEqual(files);
	});

	it("is byte-identical to what Hashi's RunLogWriter writes for the frozen times (format drift guard)", async () => {
		const local = (t: LocalTime): Date => new Date(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
		const written: Record<string, string> = {};
		const vault = {
			exists: async (path: string) => path in files && path !== DOCS_RUN_LOG,
			create: async (path: string, content: string) => { written[path] = content; },
		} as unknown as VaultFS;
		const writer = new RunLogWriter(vault);
		const set = instructionSet(DOCS_INSTRUCTION_SET);
		const startedAt = local(DOCS_RUN_LOG_STARTED);
		const path = await writer.start({ inboxFolder: DOCS_INBOX, startedAt, mode: "confirm", sources: [DOCS_INSTRUCTION_SET] });
		expect(path).toBe(DOCS_RUN_LOG);
		expect(DOCS_RUN_LOG).toBe(`${DOCS_INBOX}/${buildRunLogFilename(startedAt)}`);
		const summaries: Record<string, string> = {
			link_to_moc: "Birdwatching (MOC)",
			edit_note_text: "Notes/Spring migration.md (first)",
			skip: "Inbox/Blurry heron photo.md",
		};
		for (const action of set.actions) {
			const record: ActionRecord = {
				fileId: DOCS_INSTRUCTION_SET,
				id: action.id,
				kind: action.action,
				summary: summaries[action.action] ?? "",
				// The skip handler always reports applied.
				outcome: { kind: "applied" },
			};
			writer.appendRecord(record);
		}
		await writer.finalize(local(DOCS_RUN_LOG_ENDED), "always");
		expect(text(DOCS_RUN_LOG)).toBe(written[DOCS_RUN_LOG]);
	});
});

describe("docs demo vault — seeded on disk", () => {
	it("turns Obsidian's native menus off, so the 友 popover and file menu scenes find a DOM menu (macOS defaults to native)", async () => {
		const scratch = await mkdtemp(nodePath.join(tmpdir(), "hashi-docs-unit-"));
		try {
			const pluginDir = nodePath.join(scratch, "build");
			await mkdir(pluginDir);
			for (const name of ["main.js", "manifest.json", "styles.css"]) await writeFile(nodePath.join(pluginDir, name), "");
			const vault = await createTempVault(files, { pluginDir, tmpRoot: scratch });
			expect(JSON.parse(await readFile(nodePath.join(vault, ".obsidian", "app.json"), "utf8"))).toMatchObject({ nativeMenus: false });
		} finally {
			await rm(scratch, { recursive: true, force: true });
		}
	});
});

describe("docs demo vault — bridge port", () => {
	it("seeds the fixed docs port so the Port field repeats byte for byte between runs", () => {
		const seeded = JSON.parse(text(DATA_JSON)) as { ideBridgePort: number };
		const again = docsVault({ bridge: DOCS_BRIDGE_PORT });
		expect(DOCS_BRIDGE_PORT).toBe(23030);
		expect(JSON.parse(String(again[DATA_JSON])).ideBridgePort).toBe(23030);
		expect(seeded.ideBridgePort).toBe(BRIDGE);
	});

	it("is not a reserved port (23026 Kado, 23027 default)", () => {
		expect([23026, 23027]).not.toContain(DOCS_BRIDGE_PORT);
		expect(() => docsVault({ bridge: DOCS_BRIDGE_PORT })).not.toThrow();
	});
});
