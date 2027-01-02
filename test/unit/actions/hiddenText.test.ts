/**
 * hiddenText — the lines Obsidian does not show as Markdown: `%% … %%`
 * comments and CommonMark HTML blocks, types 1 to 7 (#253). The expectations
 * of the comment cases were checked against the parser in Obsidian 1.15.0's
 * worker.js (#259).
 */

import { describe, expect, it } from "vitest";
import { hiddenLineMask } from "../../../src/actions/hiddenText.js";

/** The indexes of the hidden lines of `text`. */
const hidden = (text: string): number[] =>
	hiddenLineMask(text.split("\n")).flatMap((h, i) => (h ? [i] : []));

describe("hiddenLineMask — Obsidian comments", () => {
	it("hides a comment from its opening %% line to the line that closes it", () => {
		expect(hidden("a\n%%\n## X\n- b\n%%\nc")).toEqual([1, 2, 3, 4]);
	});

	it("a %% in prose opens no comment (#259)", () => {
		expect(hidden("text %% start\n## X\nend %% more\n## Y")).toEqual([]);
		expect(hidden("100 %% sure.\n\n## Topics\n\n- [[Old]]")).toEqual([]);
	});

	it("a %% opens a comment after up to three spaces, not after four or a tab", () => {
		expect(hidden("   %% x\n\n## X")).toEqual([0, 1, 2]);
		expect(hidden("    %% x\n\n## X")).toEqual([0]); // indented code, no comment
		expect(hidden("\t%% x\n\n## X")).toEqual([0]); // indented code, no comment
	});

	it("a further % on the opening line opens no comment", () => {
		expect(hidden("%% 5 % x\n\n## X")).toEqual([]);
		expect(hidden("%%% x\n\n## X")).toEqual([]);
		expect(hidden("%%x%% y\n\n## X")).toEqual([]);
	});

	it("a %% in a quote or after a list marker opens no comment across blocks", () => {
		expect(hidden("> %% x\n\n## X")).toEqual([]);
		expect(hidden("- %% x\n\n## X")).toEqual([]);
	});

	it("a %% line interrupts a paragraph and a list item", () => {
		expect(hidden("text\n%% x\n\n## X")).toEqual([1, 2, 3]);
		expect(hidden("- a\n%% x\n\n## X")).toEqual([1, 2, 3]);
	});

	it("a %% in prose is text, so the next %% line opens the comment (#259)", () => {
		expect(hidden("x %%\n\n%%\n\n## X")).toEqual([2, 3, 4]);
	});

	it("the closing %% may stand mid-line; the rest of that line opens nothing", () => {
		expect(hidden("%% a\nb %% c\n## X")).toEqual([0, 1]);
		expect(hidden("%% a\nb %% c %% d\n\n## X")).toEqual([0, 1]);
	});

	it("a comment opened and closed on one line hides nothing", () => {
		expect(hidden("a %% note %% b\n## X")).toEqual([]);
	});

	it("an unclosed comment hides to the end", () => {
		expect(hidden("%%\n## X\n## Y")).toEqual([0, 1, 2]);
	});

	it("ignores %% inside fenced code and the frontmatter; the fence counts as code", () => {
		expect(hidden("---\nx: '%%'\n---\n```\n%%\n```\n## X")).toEqual([3, 4, 5]);
	});

	it("a code fence inside a comment opens nothing: the next %% closes the comment", () => {
		expect(hidden("%%\n```\n%%\n## X")).toEqual([0, 1, 2]);
	});

	it("reads CRLF lines", () => {
		expect(hidden("%%\r\n## X\r\n%%\r\n## Y")).toEqual([0, 1, 2]);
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

	it("four spaces of indent open no block: the line is code", () => {
		expect(hidden("    <div>\n## X")).toEqual([0]);
	});

	it("a lone </pre> opens a block: the tag names are Obsidian's, not CommonMark's (#259)", () => {
		expect(hidden("para\n</pre>\n## X\n\n## Y")).toEqual([1, 2]);
	});

	it("no block starts inside a list item (#259)", () => {
		expect(hidden("- a\n<div>\n## X\n\n## Y")).toEqual([]);
		expect(hidden("- a\n  <div>\n## X")).toEqual([]);
		expect(hidden("- a\n\n<div>\n## X\n\n## Y")).toEqual([2, 3]);
	});

	it("a <div> inside a %% comment opens no block", () => {
		expect(hidden("%%\n<div>\n%%\n## X")).toEqual([0, 1, 2]);
	});

	it("a start line followed by --- or === is a setext heading, not a block (#259)", () => {
		expect(hidden("<div>\n---\n%%\n\n## X")).toEqual([2, 3, 4]);
		expect(hidden("<!-- a\n===\n%%\n\n## X")).toEqual([2, 3, 4]);
		expect(hidden("<div>\ntext\n---\n%%\n\n## X")).toEqual([0, 1, 2, 3]);
	});
});

describe("hiddenLineMask — code is not parsed (review of #254)", () => {
	it("a %% inside an inline code span opens no comment", () => {
		expect(hidden("Type `%%` to comment\n## X")).toEqual([]);
	});

	it("a code span of two backticks holds a single backtick and %%", () => {
		expect(hidden("``a ` %% b``\n## X")).toEqual([]);
	});

	it("a %% after an unclosed backtick run is prose: it opens nothing", () => {
		expect(hidden("a ` b %%\n## X\n%%")).toEqual([2]);
	});

	it("inside a comment a backtick does not protect the closing %%", () => {
		expect(hidden("%%\n`x %%` y\n## X")).toEqual([0, 1]);
	});

	it("a %% in an indented code block opens no comment", () => {
		expect(hidden("text\n\n    %%\n\n## X")).toEqual([2]);
	});

	it("an indented %% continuing a list item opens no comment across blocks", () => {
		expect(hidden("- item\n\n    %%\n## X\n%%")).toEqual([4]);
	});

	it("an indented %% right after a paragraph opens no comment", () => {
		expect(hidden("text\n    %%\n## X\n%%")).toEqual([3]);
	});
});

describe("hiddenLineMask — type 7 after a heading (review of #254)", () => {
	it("a complete tag right after a heading starts a block", () => {
		expect(hidden("# H\n<span>\n## X\n\n## Y")).toEqual([1, 2]);
	});

	it("a complete tag right after a list item continues it (lazy continuation): no block", () => {
		expect(hidden("- a\n<span>\n## X")).toEqual([]);
	});

	it("a complete tag right after a quote line continues it: no block", () => {
		expect(hidden("> a\n<span>\n## X")).toEqual([]);
	});
});

describe("hiddenLineMask — whichever opens first wins (review of #254)", () => {
	it("a %% inside an HTML comment opens no Obsidian comment", () => {
		expect(hidden("<!--\n%%\n-->\n## X\n## Y")).toEqual([0, 1, 2]);
	});

	it("a %% inside an HTML block opens no Obsidian comment", () => {
		expect(hidden("<div>\n%%\n</div>\n\n## X")).toEqual([0, 1, 2]);
	});
});

describe("hiddenLineMask — what a list is (review 3 of #260)", () => {
	it("a spaced divider is no list item: an HTML block below it starts", () => {
		expect(hidden("# N\n* * *\n<div>\n## Hidden\n</div>")).toEqual([2, 3, 4]);
		expect(hidden("# N\n- - -\n<div>\n## Hidden\n</div>")).toEqual([2, 3, 4]);
	});

	it("a spaced divider is no list item: an indented %% line below it opens a comment", () => {
		expect(hidden("# N\n* * *\n %%\n## Hidden\n%%")).toEqual([2, 3, 4]);
	});

	it("a list item inside a comment starts no list: an HTML block after the comment starts", () => {
		expect(hidden("# N\n%%\n- a\nb %%\n<div>\n## Hidden\n</div>")).toEqual([1, 2, 3, 4, 5, 6]);
	});

	it("a list item inside an HTML comment starts no list", () => {
		expect(hidden("# N\n<!--\n- a\nx -->\n<div>\n## Hidden\n</div>")).toEqual([1, 2, 3, 4, 5, 6]);
	});
});

describe("hiddenLineMask — a closer on an indented line (review 4 of #260)", () => {
	it("a %% on a four-space line after a blank line closes the comment", () => {
		expect(hidden("# N\n%%\n## Hidden\n\n    %%\n## Shown")).toEqual([1, 2, 3, 4]);
	});

	it("a --> on a four-space line after a blank line closes the HTML comment", () => {
		expect(hidden("# N\n<!--\n## Hidden\n\n    -->\n## Shown")).toEqual([1, 2, 3, 4]);
	});

	it("a </pre> on a four-space line after a blank line closes the block", () => {
		expect(hidden("# N\n<pre>\n## Hidden\n\n    </pre>\n## Shown")).toEqual([1, 2, 3, 4]);
	});

	it("after the comment closes, a four-space line after a blank line is code again", () => {
		expect(hidden("# N\n%%\nx\n%%\n\n    code\n## Shown")).toEqual([1, 2, 3, 5]);
	});
});
