// @vitest-environment node
/**
 * Discovery block of the live self-test (spec 008 T2.4, SDD ADR-11): the first
 * host run logs which fallback path every host-unknown took, as one
 * deterministic run.log block — a probe that failed or never ran reads
 * "unknown", it never crashes the block.
 */
import { describe, expect, it } from "vitest";
import {
	DISCOVERY_KEYS,
	DISCOVERY_PREFIX,
	discoveryBlock,
	isDiscoveryLine,
	runProbe,
	type DiscoveryResults,
} from "../../obsidian-live/discovery";

const FULL: DiscoveryResults = {
	"settings-window": { ok: true, value: { mode: "window", via: "app.setting.containerEl", mainDocument: false } },
	"search-classes": { ok: true, value: { via: "generic", hits: 3 } },
	"control-commit": { ok: true, value: { event: "tab", tried: ["enter: not saved"] } },
	drag: { ok: true, value: { via: "html5-events", attempts: 3, tried: ["mouse: order unchanged", "mouse-slow: order unchanged"] } },
	"inline-error": { ok: true, value: { via: "below:setting-item-description.mod-error" } },
	"executor-time-source": { ok: true, value: { source: "Date", frozen: true } },
	notices: { ok: true, value: { via: "notice-container" } },
	suggestions: { ok: true, value: { via: "suggestion-container" } },
	"list-entries": { ok: true, value: { via: "next-group", entriesVia: "setting-item", rawItems: 2 } },
	clipboard: { ok: true, value: { via: "electron" } },
	sidebar: { ok: true, value: { matches: 1, sized: 1, inSettings: 1, mainDocument: false, via: "nav-item" } },
};

describe("discoveryBlock", () => {
	it("lists every probe in a fixed order between begin and end markers", () => {
		const lines = discoveryBlock(FULL).split("\n");

		expect(lines[0]).toBe(`${DISCOVERY_PREFIX}begin`);
		expect(lines.at(-1)).toBe(`${DISCOVERY_PREFIX}end`);
		const keys = lines.slice(1, -1).map((line) => line.slice(DISCOVERY_PREFIX.length).split(":")[0]);
		expect(keys).toEqual([...DISCOVERY_KEYS]);
	});

	it("covers the ADR-11 unknowns plus the notice, suggest, list-entry, clipboard and sidebar markup", () => {
		expect(DISCOVERY_KEYS).toEqual([
			"settings-window",
			"search-classes",
			"control-commit",
			"drag",
			"inline-error",
			"executor-time-source",
			"notices",
			"suggestions",
			"list-entries",
			"clipboard",
			"sidebar",
		]);
	});

	it("writes each probe's fields as key=value, lists joined, strings with spaces quoted", () => {
		const block = discoveryBlock({
			...FULL,
			drag: { ok: true, value: { via: null, attempts: 3, tried: ["mouse: order unchanged", "x"] } },
		});

		expect(block).toContain(`${DISCOVERY_PREFIX}settings-window: mode=window via=app.setting.containerEl mainDocument=false`);
		expect(block).toContain(`${DISCOVERY_PREFIX}drag: via=null attempts=3 tried=["mouse: order unchanged","x"]`);
		expect(block).toContain(`${DISCOVERY_PREFIX}executor-time-source: source=Date frozen=true`);
	});

	it("is deterministic: identical input gives identical output", () => {
		const copy = JSON.parse(JSON.stringify(FULL)) as DiscoveryResults;
		expect(discoveryBlock(copy)).toBe(discoveryBlock(FULL));
	});

	it("reads 'unknown' for a failed probe and for one that never ran, without throwing", () => {
		const block = discoveryBlock({ drag: { ok: false, error: "entries vanished\nat line 2" } });

		expect(block).toContain(`${DISCOVERY_PREFIX}drag: unknown: entries vanished at line 2`);
		expect(block).toContain(`${DISCOVERY_PREFIX}clipboard: unknown: not probed`);
		expect(block).toContain(`${DISCOVERY_PREFIX}settings-window: unknown: not probed`);
	});

	it("keeps every line single-line even when a value contains a newline", () => {
		const block = discoveryBlock({ "inline-error": { ok: true, value: { via: "a\nb" } } });
		for (const line of block.split("\n")) expect(line.startsWith(DISCOVERY_PREFIX)).toBe(true);
	});
});

describe("isDiscoveryLine", () => {
	it("recognises the block's lines and nothing else", () => {
		expect(isDiscoveryLine(`${DISCOVERY_PREFIX}begin`)).toBe(true);
		expect(isDiscoveryLine("[obsidian-live] Obsidian version 1.14.4")).toBe(false);
	});
});

describe("runProbe", () => {
	it("returns the value of a probe that succeeds", async () => {
		await expect(runProbe(async () => ({ via: "x" }))).resolves.toEqual({ ok: true, value: { via: "x" } });
	});

	it("turns a throwing or rejecting probe into an error result, never a failure", async () => {
		await expect(
			runProbe(() => {
				throw new Error("boom");
			}),
		).resolves.toEqual({ ok: false, error: "boom" });
		await expect(runProbe(() => Promise.reject("plain"))).resolves.toEqual({ ok: false, error: "plain" });
	});

	it("treats a null answer as unknown (the element was not found)", async () => {
		await expect(runProbe(async () => null)).resolves.toEqual({ ok: false, error: "not found (null)" });
	});
});
