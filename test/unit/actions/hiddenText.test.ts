/**
 * hiddenText — the lines Obsidian does not show as Markdown: `%% … %%`
 * comments and CommonMark HTML blocks, types 1 to 7 (#253).
 */

import { describe, expect, it } from "vitest";
import { hiddenLineMask } from "../../../src/actions/hiddenText.js";

/** The indexes of the hidden lines of `text`. */
const hidden = (text: string): number[] =>
	hiddenLineMask(text.split("\n")).flatMap((h, i) => (h ? [i] : []));

describe("hiddenLineMask — Obsidian comments", () => {
	it("hides the lines between two %% lines, not the markers' own lines", () => {
		expect(hidden("a\n%%\n## X\n- b\n%%\nc")).toEqual([2, 3, 4]);
	});

	it("hides a comment opened mid-line until the line that closes it", () => {
		expect(hidden("text %% start\n## X\nend %% more\n## Y")).toEqual([1, 2]);
	});

	it("a comment opened and closed on one line hides nothing", () => {
		expect(hidden("a %% note %% b\n## X")).toEqual([]);
	});

	it("an unclosed comment hides to the end", () => {
		expect(hidden("%%\n## X\n## Y")).toEqual([1, 2]);
	});

	it("ignores %% inside fenced code and the frontmatter", () => {
		expect(hidden("---\nx: '%%'\n---\n```\n%%\n```\n## X")).toEqual([]);
	});

	it("reads CRLF lines", () => {
		expect(hidden("%%\r\n## X\r\n%%\r\n## Y")).toEqual([1, 2]);
	});
});

describe("hiddenLineMask — HTML blocks", () => {
	it("type 1: <pre> to </pre>, across blank lines", () => {
		expect(hidden("<pre>\n\n## X\n</pre>\n## Y")).toEqual([0, 1, 2, 3]);
	});

	it("type 2: <!-- to -->, across blank lines", () => {
		expect(hidden("<!--\n\n## X\n-->\n## Y")).toEqual([0, 1, 2, 3]);
	});

	it("type 2 ends at --> only, as CommonMark has it: --!> does not end it", () => {
		expect(hidden("<!--\n--!>\n## X\n-->\n## Y")).toEqual([0, 1, 2, 3]);
	});

	it("type 2 on one line hides that line only", () => {
		expect(hidden("<!-- ## X -->\n## Y")).toEqual([0]);
	});

	it("type 3: <? to ?>", () => {
		expect(hidden("<?php\n## X\n?>\n## Y")).toEqual([0, 1, 2]);
	});

	it("type 4: <!X to >", () => {
		expect(hidden("<!DOCTYPE\n## X\n>\n## Y")).toEqual([0, 1, 2]);
	});

	it("type 5: <![CDATA[ to ]]>", () => {
		expect(hidden("<![CDATA[\n## X\n]]>\n## Y")).toEqual([0, 1, 2]);
	});

	it("type 6: a block tag runs to the next blank line", () => {
		expect(hidden("<div>\n## X\n</div>\n\n## Y")).toEqual([0, 1, 2]);
	});

	it("type 6 interrupts a paragraph", () => {
		expect(hidden("para\n<div>\n## X\n\n## Y")).toEqual([1, 2]);
	});

	it("type 7: a complete tag alone on its line runs to the next blank line", () => {
		expect(hidden('<span class="a">\n## X\n\n## Y')).toEqual([0, 1]);
	});

	it("type 7 does not interrupt a paragraph", () => {
		expect(hidden("para\n<span>\n## X")).toEqual([]);
	});

	it("an inline tag inside text opens no block", () => {
		expect(hidden("<span>a</span> text\n## X")).toEqual([]);
	});

	it("four spaces of indent open no block", () => {
		expect(hidden("    <div>\n## X")).toEqual([]);
	});

	it("a <div> inside a %% comment opens no block", () => {
		expect(hidden("%%\n<div>\n%%\n## X")).toEqual([1, 2]);
	});
});
