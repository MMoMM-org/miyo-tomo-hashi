/**
 * textAtTop — the port of Tomo's `text_at_top.py` decides every one of Tomo's
 * shared vectors as Tomo does (#257). Names that begin with `lost` or
 * `kept without need` are known limits of the rule and are kept as they are.
 */

import { describe, expect, it } from "vitest";
import { hasTextAtTop, linesBetweenFences } from "../../../../src/actions/guards/textAtTop.js";
import vectors from "../../../fixtures/052-guard-vectors/text-at-top.json";

describe("hasTextAtTop — Tomo's shared vectors", () => {
	it("has the 130 cases Tomo sent", () => {
		expect(vectors.cases).toHaveLength(130);
	});

	for (const c of vectors.cases) {
		it(`${c.name} → ${String(c.text_at_top)}`, () => {
			expect(hasTextAtTop(c.content)).toBe(c.text_at_top);
		});
	}
});

describe("hasTextAtTop — a note without frontmatter", () => {
	it("is false for a note with no fence", () => {
		expect(hasTextAtTop("Just a note\n")).toBe(false);
	});

	it("is false when the first fence is never closed", () => {
		expect(hasTextAtTop("---\nA paragraph\n")).toBe(false);
	});
});

describe("linesBetweenFences", () => {
	it("returns the raw lines, CRLF ends kept", () => {
		expect(linesBetweenFences("---\r\na: 1\r\ntext\r\n---\r\nbody")).toEqual(["a: 1\r", "text\r"]);
	});

	it("drops one leading U+FEFF", () => {
		expect(linesBetweenFences("\uFEFF---\ntext\n---\n")).toEqual(["text"]);
	});

	it("does not take `--- ` as a fence", () => {
		expect(linesBetweenFences("--- \ntext\n---\n")).toEqual([]);
	});
});
