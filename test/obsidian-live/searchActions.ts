/**
 * Driver-level helpers of the settings search checks (spec 008 T3.5; 007 1.4,
 * 8.1–8.26; ADR-11).
 *
 * Why this file exists: choosing a search hit and proving an ABSENCE among the
 * hits are the two search steps that need more than `driver.search`. Choosing
 * clicks the hit with real input and waits until Hashi's row is on screen;
 * an absence is read from the query's own results, anchored on a known query
 * first — otherwise "no such hit" could be read off a screen the search had not
 * re-rendered yet. Kept out of driver.ts (already over the size guideline);
 * unit-tested in test/unit/obsidian-live/searchActions.test.ts.
 */
import { hashiRowListed, searchSettler } from "./checks";
import { UI_TIMEOUT_MS, type Driver } from "./driver";
import { searchHitsSnippet, setSearchQuerySnippet, type SearchHits } from "./page";
import { rowInViewSnippet, type RowInView } from "./pageActions";

/** A query with a known Hashi hit: the search state every absence query must change from. */
export const SEARCH_ANCHOR = "Execution mode";

/**
 * Clicks the search hit for Hashi's row `name` and waits until Hashi's tab shows
 * that row on screen (007 8.26); returns where it is (incl. a highlight class, ADR-11).
 */
export async function openSearchHit(d: Pick<Driver, "clickSearchHit" | "eval" | "until">, name: string, timeoutMs = UI_TIMEOUT_MS): Promise<RowInView> {
	await d.clickSearchHit(name);
	return d.until(() => d.eval<RowInView>(rowInViewSnippet(name)), (r) => r.found && r.inView, `row "${name}" on screen in Hashi's tab after choosing its search hit`, timeoutMs);
}

/**
 * Searches `query` when the check expects something NOT to be listed: first the
 * anchor query (it must list its own row, else the search is not working and an
 * absence proves nothing), then `query`, settled only once its hits differ
 * from the anchor's.
 */
export async function searchAbsent(d: Pick<Driver, "search">, query: string): Promise<SearchHits> {
	const anchor = await d.search(SEARCH_ANCHOR, { accept: (h) => hashiRowListed(h, SEARCH_ANCHOR) });
	return d.search(query, { changedFrom: anchor });
}

/**
 * Empties the settings search and waits until two reads show the empty query
 * (PRD Rule 2: Obsidian may keep the last query when the settings reopen, and a
 * check must not start from another check's results — nor could `driver.search`
 * tell two queries with the same hits apart, e.g. 007 8.19 "IDE" and 8.20 "websocket").
 */
export async function clearSearch(d: Pick<Driver, "eval" | "until">): Promise<SearchHits> {
	if (!(await d.eval<boolean>(setSearchQuerySnippet("")))) throw new Error("No settings search input found");
	return d.until(() => d.eval<SearchHits>(searchHitsSnippet()), searchSettler({ query: "" }), "the settings search to clear");
}
