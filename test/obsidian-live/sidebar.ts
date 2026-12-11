/**
 * The one settings-sidebar lookup of the live harness (spec 008 T5.2; 007 1.5,
 * 2.1, 2.2, 8.26) and the settings-search reset it depends on.
 *
 * Why this file exists: the second host run failed every sidebar action
 * although the discovery probe found the entries — the settings window still
 * showed the previous check's search query ("No settings found."), and while a
 * query is shown Obsidian replaces the sidebar entries with results, so they
 * have no box to click. Tab switches (`Driver.switchTab`) and sidebar review
 * shots (settings-layout 2.1/2.2) locate an entry here: point first, a
 * leftover query cleared, then a miss throws with the probe's diagnostics
 * (matches, sized, inSettings, query, viewport). Unit-tested in
 * test/unit/obsidian-live/sidebar.test.ts. Imports no driver values, so
 * driver.ts can use it.
 */
import { searchSettler } from "./checks";
import type { Driver } from "./driver";
import { searchHitsSnippet, setSearchQuerySnippet, type SearchHits } from "./page";
import { navItemPointSnippet, navItemProbeSnippet, type ActionPoint, type NavItemProbe } from "./pageActions";

type SidebarDriver = Pick<Driver, "eval" | "until">;

/**
 * Empties the settings search and waits until two reads show the empty query
 * (PRD Rule 2: Obsidian may keep the last query when the settings reopen, and a
 * check must not start from another check's results — nor could `driver.search`
 * tell two queries with the same hits apart, e.g. 007 8.19 "IDE" and 8.20 "websocket").
 */
export async function clearSearch(d: SidebarDriver): Promise<SearchHits> {
	if (!(await d.eval<boolean>(setSearchQuerySnippet("")))) throw new Error("No settings search input found");
	return d.until(() => d.eval<SearchHits>(searchHitsSnippet()), searchSettler({ query: "" }), "the settings search to clear");
}

const diagnostics = (p: NavItemProbe): string =>
	`matches=${p.matches} sized=${p.sized} inSettings=${p.inSettings} query=${JSON.stringify(p.query)} viewport=${p.viewport ?? "unknown"}`;

/**
 * Where to click the settings sidebar entry `name`. When it has no box and the
 * settings search shows a query, the search is cleared and the entry located
 * again; a miss throws naming the probe's diagnostics.
 */
export async function sidebarEntryPoint(d: SidebarDriver, name: string): Promise<ActionPoint> {
	const first = await d.eval<ActionPoint | null>(navItemPointSnippet(name));
	if (first !== null) return first;
	let probe = await d.eval<NavItemProbe>(navItemProbeSnippet(name));
	let cleared = "";
	if (probe.query !== null && probe.query !== "") {
		cleared = ` (after clearing the search ${JSON.stringify(probe.query)})`;
		await clearSearch(d);
		const again = await d.eval<ActionPoint | null>(navItemPointSnippet(name));
		if (again !== null) return again;
		probe = await d.eval<NavItemProbe>(navItemProbeSnippet(name));
	}
	throw new Error(`Cannot find the settings sidebar entry ${JSON.stringify(name)}${cleared}: ${diagnostics(probe)}`);
}
