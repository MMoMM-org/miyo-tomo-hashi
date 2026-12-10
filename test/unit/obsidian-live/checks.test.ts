// @vitest-environment node
/**
 * Pure check helpers of the live suites (spec 008 Phase 3, checks.ts): what a
 * check reads off the snippets' results — header hits among search results
 * (007 1.4), when a polled search has settled, whether a known query shows
 * Hashi's hit (the 1.4 anchor), sentence case (007 3.2).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hasHashiHit, headerSearchHits, HEADER_TAGLINE, searchSettler, sentenceCaseProblem } from "../../obsidian-live/checks";
import { HASHI_TAB_NAME, type SearchHits } from "../../obsidian-live/page";

const hits = (...list: [string, string][]): SearchHits => ({ via: "groups", hits: list.map(([tab, text]) => ({ tab, text })) });

describe("headerSearchHits (007 1.4)", () => {
	it("finds hits showing the header's name, tagline or Documentation link in Hashi's group or an unknown one", () => {
		expect(headerSearchHits(hits([HASHI_TAB_NAME, HASHI_TAB_NAME], ["", HEADER_TAGLINE], [HASHI_TAB_NAME, "Documentation"]))).toHaveLength(3);
	});

	it("ignores Hashi's own rows and another tab's Documentation hit", () => {
		expect(headerSearchHits(hits([HASHI_TAB_NAME, "Status"], ["Community plugins", "Documentation"], ["General", "Help"]))).toEqual([]);
	});

	it("guards the tagline against HeaderSection.ts", () => {
		const source = readFileSync(path.resolve(__dirname, "../../../src/settings/HeaderSection.ts"), "utf8");
		expect(source).toContain(JSON.stringify(HEADER_TAGLINE));
	});
});

describe("hasHashiHit (search anchor)", () => {
	it("matches a Hashi hit whose text contains the name, as a whole item text with its description", () => {
		expect(hasHashiHit(hits([HASHI_TAB_NAME, "Execution mode"]), "Execution mode")).toBe(true);
		expect(hasHashiHit(hits([HASHI_TAB_NAME, "Execution mode How the executor runs an instruction set"]), "Execution mode")).toBe(true);
		expect(hasHashiHit(hits([HASHI_TAB_NAME, "execution Mode"]), "Execution mode")).toBe(true);
	});

	it("matches a hit in a group the markup does not name (generic fallback)", () => {
		expect(hasHashiHit({ via: "generic", hits: [{ tab: "", text: "Execution mode" }] }, "Execution mode")).toBe(true);
	});

	it("rejects another tab's hit and hits without the name", () => {
		expect(hasHashiHit(hits(["Editor", "Execution mode"]), "Execution mode")).toBe(false);
		expect(hasHashiHit(hits([HASHI_TAB_NAME, "Port"]), "Execution mode")).toBe(false);
		expect(hasHashiHit({ via: "none", hits: [] }, "Execution mode")).toBe(false);
	});
});

describe("searchSettler (settings search waits)", () => {
	const state = (...texts: string[]): SearchHits => ({ via: texts.length > 0 ? "groups" : "none", hits: texts.map((text) => ({ tab: HASHI_TAB_NAME, text })) });
	const feed = (accept: (hits: SearchHits) => boolean, reads: SearchHits[]) => reads.map((r) => accept(r));

	it("settles on two equal reads in a row", () => {
		expect(feed(searchSettler({}), [state("Port"), state("Port")])).toEqual([false, true]);
		expect(feed(searchSettler({}), [state(), state("Port"), state("Port")])).toEqual([false, false, true]);
	});

	it("never settles on the state it must change from (search not re-rendered yet)", () => {
		const before = state("Execution mode");
		expect(feed(searchSettler({ changedFrom: before }), [before, before, before, state(), state()])).toEqual([false, false, false, false, true]);
	});

	it("waits until `accept` holds", () => {
		const accept = searchSettler({ accept: (h) => h.hits.some((x) => x.text === "Port") });
		expect(feed(accept, [state(), state(), state("Port"), state("Port")])).toEqual([false, false, false, true]);
	});
});

describe("sentenceCaseProblem (007 3.2)", () => {
	const NOUNS = ["Tomo", "Hashi"];

	it("accepts sentence case, proper nouns anywhere", () => {
		for (const h of ["Tomo chat", "Instruction executor", "Suggestions editor", "Ask Tomo now"]) expect(sentenceCaseProblem(h, NOUNS)).toBeNull();
	});

	it("names the offending word", () => {
		expect(sentenceCaseProblem("Instruction Executor", NOUNS)).toMatch(/"Executor"/);
		expect(sentenceCaseProblem("tomo chat", NOUNS)).toMatch(/first letter/);
		expect(sentenceCaseProblem("", NOUNS)).toMatch(/empty/);
	});
});
