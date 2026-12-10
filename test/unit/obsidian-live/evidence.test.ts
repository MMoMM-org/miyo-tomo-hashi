// @vitest-environment node
/**
 * Failure evidence of the live harness (spec 008 T1.6, SDD ADR-7, PRD F4 AC1):
 * a failed check gets `failures/<row>-<slug>/` with one screenshot per window,
 * the check's console slice and a state dump — even when a capture throws, and
 * never overwriting another check's folder.
 */
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ConsoleEntry } from "../../obsidian-live/consoleTap";
import { formatConsole, writeEvidence } from "../../obsidian-live/evidence";
import { failureDirName } from "../../obsidian-live/rows";

const TITLE = "[007 1.5, 7.9] Settings tab shows the bridge section";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

let outputDir: string;

beforeEach(async () => {
	outputDir = await mkdtemp(path.join(tmpdir(), "hashi-evidence-unit-"));
});

afterEach(async () => {
	await rm(outputDir, { recursive: true, force: true });
});

const entry = (text: string, window = "main"): ConsoleEntry => ({ window, kind: "error", text, at: 0 });

describe("writeEvidence", () => {
	it("writes screenshots, console.txt and state.json into failures/<row>-<slug>/", async () => {
		const result = await writeEvidence({
			outputDir,
			title: TITLE,
			screenshots: { main: () => Promise.resolve(PNG), settings: () => Promise.resolve(PNG) },
			console: [entry("boom"), entry("settings broke", "settings")],
			state: () => ({ connection: "idle" }),
		});

		expect(result.dir).toBe(path.join(outputDir, "failures", failureDirName(TITLE)));
		expect((await readdir(result.dir)).sort()).toEqual(["console.txt", "main.png", "settings.png", "state.json"]);
		expect(await readFile(path.join(result.dir, "main.png"))).toEqual(PNG);
		const consoleTxt = await readFile(path.join(result.dir, "console.txt"), "utf8");
		expect(consoleTxt).toContain("main error: boom");
		expect(consoleTxt).toContain("settings error: settings broke");
		const state = JSON.parse(await readFile(path.join(result.dir, "state.json"), "utf8")) as Record<string, unknown>;
		expect(state).toMatchObject({ title: TITLE, state: { connection: "idle" }, captureErrors: [] });
		expect(result.errors).toEqual([]);
	});

	it("survives a screenshot capture that throws and records why", async () => {
		const result = await writeEvidence({
			outputDir,
			title: TITLE,
			screenshots: {
				main: () => Promise.resolve(PNG),
				settings: () => Promise.reject(new Error("target closed")),
			},
			console: [],
			state: () => ({ ok: true }),
		});

		const files = await readdir(result.dir);
		expect(files).toContain("main.png");
		expect(files).not.toContain("settings.png");
		expect(files).toContain("console.txt");
		expect(result.errors).toEqual(["screenshot settings: target closed"]);
		const state = JSON.parse(await readFile(path.join(result.dir, "state.json"), "utf8")) as Record<string, unknown>;
		expect(state.captureErrors).toEqual(["screenshot settings: target closed"]);
	});

	it("survives a state capture that throws", async () => {
		const result = await writeEvidence({
			outputDir,
			title: TITLE,
			screenshots: {},
			console: [],
			state: () => {
				throw new Error("app not ready");
			},
		});

		const state = JSON.parse(await readFile(path.join(result.dir, "state.json"), "utf8")) as Record<string, unknown>;
		expect(state.state).toBeNull();
		expect(state.captureErrors).toEqual(["state: app not ready"]);
		expect(await readFile(path.join(result.dir, "console.txt"), "utf8")).toContain("no console entries");
	});

	it("still writes state.json when the state cannot be serialised (circular)", async () => {
		const circular: Record<string, unknown> = { name: "loop" };
		circular.self = circular;
		const result = await writeEvidence({
			outputDir,
			title: TITLE,
			screenshots: { main: () => Promise.resolve(PNG) },
			console: [],
			state: () => circular,
		});

		const state = JSON.parse(await readFile(path.join(result.dir, "state.json"), "utf8")) as Record<string, unknown>;
		expect(state.state).toBeNull();
		expect(state.title).toBe(TITLE);
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toMatch(/^state: /);
		expect(state.captureErrors).toEqual(result.errors);
		expect(await readdir(result.dir)).toContain("main.png");
	});

	it("keeps screenshot files inside the evidence folder whatever the window label", async () => {
		const result = await writeEvidence({
			outputDir,
			title: TITLE,
			screenshots: { "../escape/main": () => Promise.resolve(PNG) },
			console: [],
			state: () => ({}),
		});

		const files = await readdir(result.dir);
		const png = files.filter((f) => f.endsWith(".png"));
		expect(png).toHaveLength(1);
		expect(png[0]).not.toMatch(/[/\\]/);
		expect(await readdir(path.join(outputDir, "failures"))).toEqual([path.basename(result.dir)]);
	});

	it("never overwrites: a second check with the same folder name gets a -2 suffix", async () => {
		const input = { outputDir, title: TITLE, screenshots: {}, console: [], state: () => ({}) };
		const first = await writeEvidence(input);
		const second = await writeEvidence(input);
		const third = await writeEvidence(input);

		expect(first.relDir).toBe(path.join("failures", failureDirName(TITLE)));
		expect(second.relDir).toBe(`${first.relDir}-2`);
		expect(second.dir).toBe(`${first.dir}-2`);
		expect(third.dir).toBe(`${first.dir}-3`);
	});
});

describe("formatConsole", () => {
	it("prints one line per entry with timestamp, window and kind", () => {
		expect(formatConsole([{ window: "main", kind: "warn", text: "careful", at: 0 }])).toBe(
			"1970-01-01T00:00:00.000Z main warn: careful\n",
		);
	});
});
