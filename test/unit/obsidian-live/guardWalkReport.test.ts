// @vitest-environment node
/**
 * The result file and the HASHI_LIVE_SET reader of the spec 009 guard walks
 * (test/obsidian-live/guardWalkReport.ts): the lines the owner pastes into plan/phase-6.md T6.2 say
 * pass or fail with counts and never carry a value, and a real set's folder is copied without
 * Obsidian's own folders.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import {
	countOutcomes,
	failureNote,
	needlessRefusals,
	otherFailures,
	readLiveSet,
	recordWalk,
	walkLine,
	WALKS_FILE,
} from "../../obsidian-live/guardWalkReport";

const tmp = mkdtempSync(path.join(tmpdir(), "hashi-guard-report-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("walk result lines", () => {
	it("counts outcomes: refusals apart from failures, every skip together", () => {
		expect(countOutcomes(["applied", "applied", "refused", "failed", "skipped-dependency", "skipped-already", "pending"])).toEqual({
			applied: 2,
			refused: 1,
			failed: 1,
			skipped: 2,
		});
	});

	it("renders one table row per walk", () => {
		expect(walkLine({ walk: "A", what: "no edits", pass: true, counts: { applied: 10, refused: 0, failed: 0, skipped: 0 }, notes: ["run log refused: 0"] })).toBe(
			"| A | no edits | PASS | 10 applied · 0 refused · 0 failed · 0 skipped | run log refused: 0 |",
		);
		expect(walkLine({ walk: "C", what: "rename", pass: false, notes: ["a | b", "second\nline"] })).toBe("| C | rename | FAIL | — | a \\| b; second line |");
	});

	it("escapes a backslash before a pipe so the pipe stays escaped", () => {
		expect(walkLine({ walk: "C", what: "rename", pass: true, notes: ["a\\|b"] })).toBe("| C | rename | PASS | — | a\\\\\\|b |");
	});

	it("keeps the first line of an error, shortened", () => {
		expect(failureNote(new Error("first\nsecond"))).toBe("first");
		expect(failureNote("x".repeat(400))).toHaveLength(300);
		expect(failureNote(undefined)).toBe("undefined");
	});

	it("writes the header once and appends a line per walk", async () => {
		const dir = path.join(tmp, "out");
		const file = await recordWalk(dir, { walk: "A", what: "no edits", pass: true, notes: [] }, "Obsidian 1.15.0");
		await recordWalk(dir, { walk: "B", what: "edits", pass: false, notes: ["boom"] }, "Obsidian 1.15.0");
		expect(file).toBe(path.join(dir, WALKS_FILE));
		expect(readFileSync(file, "utf8")).toBe(
			[
				"# Stale-write guard walks (spec 009 T6.2)",
				"",
				"Obsidian 1.15.0",
				"",
				"| Walk | What | Result | Counts | Notes |",
				"|---|---|---|---|---|",
				"| A | no edits | PASS | — |  |",
				"| B | edits | FAIL | — | boom |",
				"",
			].join("\n"),
		);
	});
});

describe("a real set's refusals", () => {
	const records = [
		{ id: "I01", kind: "move_note", fileId: "a", outcome: { kind: "applied", reason: null, refusal: null } },
		{ id: "I02", kind: "add_relationship", fileId: "a", outcome: { kind: "failed", reason: "secret reason", refusal: { field: "expected_line", path: "Private/Note.md" } } },
		{ id: "I03", kind: "link_to_moc", fileId: "a", outcome: { kind: "failed", reason: "anchor not found: secret heading", refusal: null } },
		{ id: "I04", kind: "skip", fileId: "a", outcome: null },
	];

	it("names a refusal by id, kind and field — no path, no reason", () => {
		expect(needlessRefusals(records)).toEqual(["I02 add_relationship expected_line"]);
		expect(otherFailures(records)).toEqual(["I03 link_to_moc"]);
		expect(JSON.stringify([needlessRefusals(records), otherFailures(records)])).not.toMatch(/secret|Private/);
	});
});

describe("readLiveSet", () => {
	const write = (rel: string, content: string | Uint8Array): void => {
		const file = path.join(tmp, "live", ...rel.split("/"));
		mkdirSync(path.dirname(file), { recursive: true });
		writeFileSync(file, content);
	};
	const set = (version: string): string => JSON.stringify({ schema_version: version, type: "tomo-instructions", actions: [] });

	it("copies the folder as a vault, without Obsidian's folders, and finds the sets by schema version", async () => {
		write("100 Inbox/2026-12-28_1000_instructions.json", set("5"));
		write("100 Inbox/2026-12-28_1000_instructions.md", "# peer\n");
		write("100 Inbox/2026-12-01_0900_instructions.json", set("4"));
		write("100 Inbox/broken_instructions.json", "{ not json");
		write("Atlas/Note.md", "# Note\n");
		write("Atlas/pic.png", new Uint8Array([0x89, 0x50, 0xff, 0x00]));
		write(".obsidian/app.json", "{}");
		write(".trash/Old.md", "old");
		write(".DS_Store", "x");
		write("Archive.zip", "zip");

		const live = await readLiveSet(path.join(tmp, "live"));

		expect(Object.keys(live.files).sort()).toEqual([
			"100 Inbox/2026-12-01_0900_instructions.json",
			"100 Inbox/2026-12-28_1000_instructions.json",
			"100 Inbox/2026-12-28_1000_instructions.md",
			"100 Inbox/broken_instructions.json",
			"Atlas/Note.md",
			"Atlas/pic.png",
		]);
		expect(live.files["Atlas/Note.md"]).toBe("# Note\n");
		expect(live.files["Atlas/pic.png"]).toEqual(new Uint8Array([0x89, 0x50, 0xff, 0x00]));
		expect(live.sets).toEqual([{ path: "100 Inbox/2026-12-28_1000_instructions.json", inbox: "100 Inbox" }]);
		expect(live.skipped).toEqual([
			{ path: "100 Inbox/2026-12-01_0900_instructions.json", why: "schema_version 4 (no guards)" },
			{ path: "100 Inbox/broken_instructions.json", why: "not JSON" },
		]);
	});

	it("fails with the reason for a missing folder", async () => {
		await expect(readLiveSet(path.join(tmp, "nope"))).rejects.toThrow(/HASHI_LIVE_SET.*not a folder/);
	});
});
