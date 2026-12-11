// @vitest-environment node
/**
 * Driver-level helpers of the settings search checks (spec 008 T3.5,
 * searchActions.ts; 007 1.4, 8.25, 8.26) against a Driver over fake CDP
 * targets: choosing a hit clicks it with real input and waits until Hashi's
 * row is on screen; an absence search reads the query's own results, anchored
 * on a known query first.
 */
import { describe, expect, it } from "vitest";
import { ReviewShots } from "../../obsidian-live/capture";
import { Driver } from "../../obsidian-live/driver";
import { searchHitsSnippet, setSearchQuerySnippet, type SearchHits } from "../../obsidian-live/page";
import { rowInViewSnippet, searchHitPointSnippet, type RowInView } from "../../obsidian-live/pageActions";
import { clearSearch, openSearchHit, SEARCH_ANCHOR, searchAbsent } from "../../obsidian-live/searchActions";
import { fakeCdp, type FakeCdp } from "./fakeCdp";

const POINT = { x: 50, y: 60, rect: { x: 0, y: 50, width: 100, height: 20 }, mainDocument: true, via: "search-hit" };

function driverOn(main: FakeCdp): Driver {
	return new Driver({
		main,
		lookup: { settings: async () => null, release: () => undefined },
		vaultDir: "/tmp/vault",
		reviewShots: new ReviewShots({ enabled: false, dir: "/out/review", write: async () => undefined }),
	});
}

const pressed = (cdp: FakeCdp) => cdp.commands("Input.dispatchMouseEvent").filter((e) => (e as { type: string }).type === "mousePressed").length;

describe("openSearchHit (007 8.26)", () => {
	const view = (found: boolean, inView: boolean): RowInView => ({ found, inView, highlight: null, mainDocument: found ? true : null });

	it("clicks the hit with real input, then waits until the row is shown in Hashi's tab", async () => {
		const reads = [view(false, false), view(true, false), view(true, true)];
		const main = fakeCdp("main", {
			evaluate: (e) => (e === searchHitPointSnippet("Port") ? { point: POINT, seen: ["MiYo Tomo Hashi › Port"] } : e === rowInViewSnippet("Port") ? (reads.shift() ?? view(true, true)) : null),
		});
		await expect(openSearchHit(driverOn(main), "Port")).resolves.toEqual(view(true, true));
		expect(pressed(main)).toBe(1);
		expect(reads).toEqual([]);
	});

	it("fails naming the hits seen when there is no hit to choose", async () => {
		const main = fakeCdp("main", { evaluate: (e) => (e === searchHitPointSnippet("Port") ? { point: null, seen: ["General › Ports"] } : null) });
		await expect(openSearchHit(driverOn(main), "Port")).rejects.toThrow(/No settings search hit for "Port"; hits: General › Ports/);
		expect(pressed(main)).toBe(0);
	});

	it("fails when the row never comes into view", async () => {
		const main = fakeCdp("main", {
			evaluate: (e) => (e === searchHitPointSnippet("Port") ? { point: POINT, seen: [] } : e === rowInViewSnippet("Port") ? view(true, false) : null),
		});
		await expect(openSearchHit(driverOn(main), "Port", 400)).rejects.toThrow(/row "Port" on screen in Hashi's tab/);
	}, 10_000);
});

describe("searchAbsent (007 1.4, 8.25: the expected result is an absence)", () => {
	const shows = (query: string | null, ...texts: string[]): SearchHits => ({ via: texts.length > 0 ? "groups" : "none", query, hits: texts.map((text) => ({ tab: "MiYo Tomo Hashi", text })) });

	it("anchors on the known query, then returns the query's results once they differ from the anchor's", async () => {
		const anchor = shows(SEARCH_ANCHOR, SEARCH_ANCHOR);
		const reads = [shows(""), anchor, anchor, anchor, anchor, shows("quokka"), shows("quokka")];
		const main = fakeCdp("main", { evaluate: (e) => (e === searchHitsSnippet() ? (reads.shift() ?? shows("quokka")) : true) });
		await expect(searchAbsent(driverOn(main), "quokka")).resolves.toEqual(shows("quokka"));
		expect(reads).toEqual([]);
		const typed = main.evaluated.filter((e) => e === setSearchQuerySnippet(SEARCH_ANCHOR) || e === setSearchQuerySnippet("quokka"));
		expect(typed).toEqual([setSearchQuerySnippet(SEARCH_ANCHOR), setSearchQuerySnippet("quokka")]);
	});

	it("fails when the anchor query does not list its own row (search not working: an absence would prove nothing)", async () => {
		const main = fakeCdp("main", { evaluate: (e) => (e === searchHitsSnippet() ? shows(SEARCH_ANCHOR, "Debug logging") : true) });
		const d = driverOn(main);
		// Shorter timeout than the UI default, same polling.
		const until = d.until.bind(d);
		d.until = (probe, accept, what) => until(probe, accept, what, 400);
		await expect(searchAbsent(d, "quokka")).rejects.toThrow(/settings search hits for "Execution mode" to settle/);
	}, 10_000);
});

describe("clearSearch (each check starts from an empty search, PRD Rule 2)", () => {
	const shows = (query: string | null, ...texts: string[]): SearchHits => ({ via: texts.length > 0 ? "groups" : "none", query, hits: texts.map((text) => ({ tab: "MiYo Tomo Hashi", text })) });

	it("empties the search input and waits until two reads show the empty query", async () => {
		const reads = [shows("IDE", "Status"), shows("", "Status"), shows(""), shows("")];
		const main = fakeCdp("main", { evaluate: (e) => (e === searchHitsSnippet() ? (reads.shift() ?? shows("")) : e === setSearchQuerySnippet("") ? true : null) });
		await expect(clearSearch(driverOn(main))).resolves.toEqual(shows(""));
		expect(reads).toEqual([]);
		expect(main.evaluated[0]).toBe(setSearchQuerySnippet(""));
	});

	it("fails when the settings show no search input", async () => {
		const main = fakeCdp("main", { evaluate: () => false });
		await expect(clearSearch(driverOn(main))).rejects.toThrow(/No settings search input found/);
	});
});
