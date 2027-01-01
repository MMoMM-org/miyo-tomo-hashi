/**
 * sectionPlacement — where a `link_to_moc` entry with `new_section` lands.
 *
 * The heading match (text without `#`s, trimmed, `toLowerCase()`) is computed
 * by Hashi alone; Tomo's shared vectors do not cover it, so the non-ASCII and
 * level cases are pinned here.
 *
 * [ref: spec 009 SDD/ADR-9; Tomo SDD 052 ADR-4; PRD/F5-AC6]
 */

import { describe, expect, it } from "vitest";
import { entryIndex, findHeadingSection } from "../../../src/actions/sectionPlacement.js";

const lines = (text: string): string[] => text.split("\n");

describe("findHeadingSection — heading match", () => {
	for (let level = 1; level <= 6; level++) {
		it(`finds a level-${level} heading by its text`, () => {
			const doc = lines(`intro\n${"#".repeat(level)} Topics\n- a`);

			expect(findHeadingSection(doc, "Topics")).toEqual({ headingLine: 1, level, end: 3 });
		});
	}

	it("ignores case on both sides", () => {
		expect(findHeadingSection(lines("## TOPICS"), "topics")?.headingLine).toBe(0);
		expect(findHeadingSection(lines("## topics"), "Topics")?.headingLine).toBe(0);
	});

	it("trims the wanted text and the heading text", () => {
		expect(findHeadingSection(lines("##   Topics   "), "  Topics ")?.headingLine).toBe(0);
	});

	it("ignores closing #s of the heading", () => {
		expect(findHeadingSection(lines("## Topics ##"), "Topics")?.headingLine).toBe(0);
	});

	it("uses toLowerCase only: Straße and straße match", () => {
		expect(findHeadingSection(lines("## Straße"), "straße")?.headingLine).toBe(0);
	});

	it("uses toLowerCase only: STRASSE does not match Straße", () => {
		expect(findHeadingSection(lines("## Straße"), "STRASSE")).toBeNull();
		expect(findHeadingSection(lines("## STRASSE"), "Straße")).toBeNull();
	});

	it("takes the first matching heading", () => {
		const doc = lines("### Topics\n- a\n## Topics\n- b");

		expect(findHeadingSection(doc, "Topics")).toEqual({ headingLine: 0, level: 3, end: 2 });
	});

	it("returns null when no heading has the text", () => {
		expect(findHeadingSection(lines("# MOC\n## Other\nTopics"), "Topics")).toBeNull();
	});

	it("does not take a heading inside a code fence or the frontmatter", () => {
		const doc = lines("---\n# Topics\n---\n```\n## Topics\n```\ntext");

		expect(findHeadingSection(doc, "Topics")).toBeNull();
	});

	it("finds a heading whose line ends in a carriage return", () => {
		expect(findHeadingSection(["## Topics\r", "- a\r"], "Topics")?.headingLine).toBe(0);
	});
});

describe("findHeadingSection — section end", () => {
	it("ends before the next heading of the same level", () => {
		const doc = lines("## Topics\n- a\n### Sub\n- b\n## Next\n- c");

		expect(findHeadingSection(doc, "Topics")?.end).toBe(4);
	});

	it("ends before the next heading of a higher level", () => {
		const doc = lines("### Topics\n- a\n# Top\n- c");

		expect(findHeadingSection(doc, "Topics")?.end).toBe(2);
	});

	it("runs to the end of the note when no such heading follows", () => {
		const doc = lines("## Topics\n- a\n### Sub\n- b");

		expect(findHeadingSection(doc, "Topics")?.end).toBe(4);
	});

	it("does not count the empty string after a final line break as a line", () => {
		expect(findHeadingSection(lines("## Topics\n- a\n"), "Topics")?.end).toBe(2);
	});
});

describe("entryIndex — position of the entry under the heading", () => {
	const at = (text: string): number => {
		const doc = lines(text);
		return entryIndex(doc, findHeadingSection(doc, "Topics")!);
	};

	it("after the last list item directly below the heading", () => {
		expect(at("## Topics\n- a\n- b\n\ntext\n## Next")).toBe(3);
	});

	it("after the last list item even when text stands between the lists", () => {
		expect(at("## Topics\n- a\n\ntext\n\n- b\n\n## Next")).toBe(6);
	});

	it("a spaced divider after the list is no list item: the entry goes before it", () => {
		expect(at("## Topics\n- a\n- - -\n* * *\n")).toBe(2);
	});

	it("before a sub-heading: list items under it do not count", () => {
		expect(at("## Topics\n- a\n\n### Sub\n- b")).toBe(2);
	});

	it("before a callout: list items in or after it do not count", () => {
		expect(at("## Topics\n- a\n\n> [!info] Footer\n> - b\n\n- c")).toBe(2);
	});

	it("counts numbered, starred and nested items", () => {
		expect(at("## Topics\n1. a\n* b\n  - c\ntext")).toBe(4);
	});

	it("keeps the indented continuation lines of the last item together", () => {
		expect(at("## Topics\n- a\n  more of a\ntext")).toBe(3);
	});

	it("does not take a list item inside a code fence", () => {
		expect(at("## Topics\n- a\n```\n- b\n```\ntext")).toBe(2);
	});

	it("no list: directly under the heading", () => {
		expect(at("## Topics\n\ntext\n## Next")).toBe(1);
	});

	it("no list before the sub-heading: directly under the heading", () => {
		expect(at("## Topics\n### Sub\n- b")).toBe(1);
	});

	it("heading on the last line: directly under it", () => {
		expect(at("# MOC\n## Topics")).toBe(2);
	});
});

describe("findHeadingSection — hidden headings (#253)", () => {
	it("skips a heading inside a %% comment and finds the visible one", () => {
		expect(findHeadingSection(lines("%%\n## Topics\n%%\n## Topics\n- a"), "Topics")?.headingLine).toBe(3);
	});

	it("returns null when the only heading is inside an HTML block", () => {
		expect(findHeadingSection(lines("<details>\n## Topics\n</details>"), "Topics")).toBeNull();
	});
});

describe("findHeadingSection — the visible heading text (review of #254)", () => {
	it("compares without an inline %% comment", () => {
		expect(findHeadingSection(lines("## Topics %%note%%\n- a"), "Topics")?.headingLine).toBe(0);
	});

	it("a lone %% is part of the heading text: a heading opens no comment (#259)", () => {
		expect(findHeadingSection(lines("## Topics %%\nshown\n%%"), "Topics")).toBeNull();
		expect(findHeadingSection(lines("## Topics %%\nshown\n%%"), "Topics %%")?.headingLine).toBe(0);
	});
});
