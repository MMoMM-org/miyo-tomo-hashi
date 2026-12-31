/**
 * Shared locators against Tomo's spec 052 guard vectors.
 *
 * Why this file exists: handler, guard and Fixer must agree on which line an
 * action is about (SDD ADR-3). The vectors under
 * test/fixtures/052-guard-vectors/ are byte-identical to Tomo's, so a locator
 * that passes them reads the same place Tomo read when it wrote the action's
 * expectation. The vectors carry raw content (CRLF included), which is what a
 * guard sees outside `processResolved`.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
	locateMarkerBlock,
	locateMarkerLine,
	locateTracker,
} from "../../../../src/actions/guards/locators.js";
import type { UpdateTrackerAction } from "../../../../src/schema/types.js";

const VECTORS = resolve(__dirname, "../../../fixtures/052-guard-vectors");

function loadVectors<T>(file: string): T {
	return JSON.parse(readFileSync(resolve(VECTORS, file), "utf8")) as T;
}

interface FindLineCase {
	readonly name: string;
	readonly content: string;
	readonly marker: string;
	readonly expected_line: string | null;
}

interface TrackerCase {
	readonly name: string;
	readonly content: string;
	readonly field: string;
	readonly syntax: UpdateTrackerAction["syntax"];
	readonly section: string | null;
	readonly expected: string | null;
}

const findLineCases = loadVectors<{ find_line: FindLineCase[] }>("lines.json").find_line;
const trackerCases = loadVectors<{ cases: TrackerCase[] }>("trackers.json").cases;

describe("locateMarkerLine — lines.json find_line", () => {
	it("runs every vector of the file", () => {
		expect(findLineCases).toHaveLength(32);
	});

	it.each(findLineCases)("$name", ({ content, marker, expected_line }) => {
		const loc = locateMarkerLine(content, marker);
		expect(loc === null ? null : loc.stripped).toBe(expected_line);
	});

	it("reports the line index, the callout prefix and the bullet token", () => {
		expect(locateMarkerLine("# Note\n>   *   up:: [[Alpha]]  \n", "up::")).toEqual({
			index: 1,
			stripped: "up:: [[Alpha]]",
			inCallout: true,
			bullet: "* ",
		});
		expect(locateMarkerLine("up:: [[Alpha]]", "up::")).toEqual({
			index: 0,
			stripped: "up:: [[Alpha]]",
			inCallout: false,
			bullet: "",
		});
	});
});

describe("locateTracker — trackers.json", () => {
	it("runs every vector of the file", () => {
		expect(trackerCases).toHaveLength(134);
	});

	it.each(trackerCases)("$name", ({ content, field, syntax, section, expected }) => {
		const loc = locateTracker(content, field, syntax, section);
		expect(loc.found ? loc.value : null).toBe(expected);
	});

	it("tells a missing section from a missing field", () => {
		expect(locateTracker("## Other\n> Sport:: 1\n", "Sport", "callout_body", "Habits")).toEqual({
			found: false,
			absent: "section",
		});
		expect(locateTracker("## Habits\ntext\n", "Sport", "callout_body", "Habits")).toEqual({
			found: false,
			absent: "field",
		});
	});

	it("gives line indexes that hold in the raw CRLF note", () => {
		const loc = locateTracker("# Day\r\nSport:: 7\r\n", "Sport", "inline_field");
		expect(loc).toMatchObject({ found: true, syntax: "inline_field", index: 1, value: "7" });
	});

	// String.replace reads `$$`, `$&`, `$1` and the like in a replacement string;
	// a tracker value is the user's text and must be written as it is.
	describe.each([
		["bracketed", "Run [Price:: 5] today", "Run [Price:: NEW] today"],
		["parenthesized", "Run (Price:: 5) today", "Run (Price:: NEW) today"],
	])("rewrites a %s field with $ patterns in the value literally", (_label, line, template) => {
		it.each(["$$7", "$&", "$1", "$`x$'", "a$<name>b"])("value %s", (value) => {
			const loc = locateTracker(line, "Price", "inline_field");
			expect(loc.found && loc.syntax === "inline_field").toBe(true);
			if (!loc.found || loc.syntax !== "inline_field") return;
			expect(loc.rewrite(line, value)).toBe(template.replace("NEW", () => value));
		});
	});

	it("lists every ticked and unticked box of a checkbox tracker", () => {
		const loc = locateTracker("- [ ] Sport\n- [x] Sport\n- [ ] Sport\n", "Sport", "checkbox");
		expect(loc).toEqual({
			found: true,
			syntax: "checkbox",
			value: "true",
			checked: [1],
			unchecked: [0, 2],
		});
	});
});

describe("locateMarkerBlock", () => {
	const START = "%% tomo:s1 %%";
	const END = "%% /tomo:s1 %%";

	it("finds the start and end marker lines", () => {
		const content = `# Week\n${START}\nold\n${END}\nmine\n`;
		expect(locateMarkerBlock(content, START, END)).toEqual({ found: true, start: 1, end: 3 });
	});

	it("matches a marker line with trailing whitespace, in a CRLF note too", () => {
		const content = `# Week\r\n${START}  \r\nold\r\n${END}\r\n`;
		expect(locateMarkerBlock(content, START, END)).toEqual({ found: true, start: 1, end: 3 });
	});

	it("ignores marker lines inside a fenced code block", () => {
		const content = `\`\`\`\n${START}\n${END}\n\`\`\`\n${START}\n${END}\n`;
		expect(locateMarkerBlock(content, START, END)).toEqual({ found: true, start: 4, end: 5 });
	});

	it.each([
		["start marker not found", `text\n${END}\n`],
		["start marker duplicated", `${START}\n${START}\n${END}\n`],
		["end marker missing", `${END}\n${START}\n`],
		["end marker duplicated or out of order", `${END}\n${START}\n${END}\n`],
	])("reports %s", (reason, content) => {
		expect(locateMarkerBlock(content, START, END)).toEqual({ found: false, reason });
	});

	it("holds the block to the scope heading's section", () => {
		const content = `## Mine\ntext\n## Review\n${START}\n${END}\n## Next\n`;
		expect(locateMarkerBlock(content, START, END, { heading: "Review", level: 2 })).toEqual({
			found: true,
			start: 3,
			end: 4,
		});
		expect(locateMarkerBlock(content, START, END, { heading: "Mine", level: 2 })).toEqual({
			found: false,
			reason: "markers outside scope",
		});
		expect(locateMarkerBlock(content, START, END, { heading: "Gone", level: 2 })).toEqual({
			found: false,
			reason: "scope heading not found",
		});
	});
});
