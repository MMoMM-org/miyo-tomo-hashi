// @vitest-environment node
/**
 * The one settings-sidebar lookup of the live harness (sidebar.ts; 007 1.5,
 * 2.1, 2.2, 8.26): tab switches and sidebar review shots locate an entry the
 * same way; a leftover settings search that hides the sidebar is cleared
 * first; a miss throws with the probe's diagnostics (matches, sized, the
 * search query, the viewport) so it explains itself in run.log.
 */
import { describe, expect, it } from "vitest";
import { ReviewShots } from "../../obsidian-live/capture";
import { Driver } from "../../obsidian-live/driver";
import { searchHitsSnippet, setSearchQuerySnippet, settingsStateSnippet, type SearchHits } from "../../obsidian-live/page";
import { navItemPointSnippet, navItemProbeSnippet, type ActionPoint, type NavItemProbe } from "../../obsidian-live/pageActions";
import { sidebarEntryPoint } from "../../obsidian-live/sidebar";
import { fakeCdp, type FakeCdp } from "./fakeCdp";

const POINT: ActionPoint = { x: 60, y: 50, rect: { x: 10, y: 40, width: 100, height: 20 }, mainDocument: false, via: "nav-item" };

const probe = (over: Partial<NavItemProbe> = {}): NavItemProbe => ({ matches: 1, sized: 0, inSettings: 1, mainDocument: null, via: null, query: "", viewport: "900x700", ...over });

const shows = (query: string): SearchHits => ({ via: "none", query, hits: [] });

function driverOn(main: FakeCdp, settings: FakeCdp | null = null): Driver {
	return new Driver({
		main,
		lookup: { settings: async () => settings, release: () => undefined },
		vaultDir: "/tmp/vault",
		reviewShots: new ReviewShots({ enabled: false, dir: "/out/review", write: async () => undefined }),
	});
}

/** A settings window whose search holds `query` until it is set to "" (then the entry gets its box). */
function sidebarWith(initialQuery: string, opts: { boxAfterClear?: boolean } = {}) {
	let query = initialQuery;
	const boxed = () => query === "" && opts.boxAfterClear !== false;
	let active = "MiYo Tomo Hashi";
	return {
		evaluate: (e: string): unknown => {
			if (e === navItemPointSnippet("General")) return boxed() ? POINT : null;
			if (e === navItemProbeSnippet("General")) return probe({ query, sized: boxed() ? 1 : 0 });
			if (e === setSearchQuerySnippet("")) {
				query = "";
				return true;
			}
			if (e === searchHitsSnippet()) return shows(query);
			if (e === settingsStateSnippet()) return { open: true, mode: "window", via: "app.setting.modalEl", mainDocument: false, activeTab: active, hashiTab: active === "MiYo Tomo Hashi" };
			return null;
		},
		activate: (name: string) => void (active = name),
	};
}

const pressed = (cdp: FakeCdp) => cdp.commands("Input.dispatchMouseEvent").filter((e) => (e as { type: string }).type === "mousePressed").length;

describe("sidebarEntryPoint", () => {
	it("returns the entry's point at once when the sidebar shows it, without touching the search", async () => {
		const page = sidebarWith("");
		const main = fakeCdp("main", { evaluate: page.evaluate });
		await expect(sidebarEntryPoint(driverOn(main), "General")).resolves.toEqual(POINT);
		expect(main.evaluated).toEqual([navItemPointSnippet("General")]);
	});

	it("clears a leftover settings search that hides the sidebar, then finds the entry (second host run: 1.5, 2.1, 8.26)", async () => {
		const page = sidebarWith("quokka");
		const main = fakeCdp("main", { evaluate: page.evaluate });
		await expect(sidebarEntryPoint(driverOn(main), "General")).resolves.toEqual(POINT);
		expect(main.evaluated).toContain(setSearchQuerySnippet(""));
	});

	it("a miss throws with the probe's diagnostics: matches, sized, inSettings, the search query and the viewport", async () => {
		const main = fakeCdp("main", { evaluate: (e) => (e === navItemProbeSnippet("General") ? probe({ matches: 2, sized: 0, inSettings: 1, query: "" }) : null) });
		await expect(sidebarEntryPoint(driverOn(main), "General")).rejects.toThrow(
			/^Cannot find the settings sidebar entry "General": matches=2 sized=0 inSettings=1 query="" viewport=900x700/,
		);
		expect(main.evaluated).not.toContain(setSearchQuerySnippet(""));
	});

	it("a miss after clearing the search says so and reports the diagnostics read after clearing", async () => {
		const page = sidebarWith("quokka", { boxAfterClear: false });
		const main = fakeCdp("main", { evaluate: page.evaluate });
		await expect(sidebarEntryPoint(driverOn(main), "General")).rejects.toThrow(/"General" \(after clearing the search "quokka"\): matches=1 sized=0 inSettings=1 query="" viewport=900x700/);
	});
});

describe("Driver.switchTab uses the shared sidebar lookup", () => {
	it("clears a leftover search, clicks the entry in the settings window and waits until its tab is active", async () => {
		const page = sidebarWith("quokka");
		const settings = fakeCdp("settings", {
			send: (method, params) => {
				if (method === "Input.dispatchMouseEvent" && (params as { type: string }).type === "mouseReleased") page.activate("General");
				return {};
			},
		});
		const main = fakeCdp("main", { evaluate: page.evaluate });
		await driverOn(main, settings).switchTab("General");
		expect(pressed(settings)).toBe(1);
		expect(pressed(main)).toBe(0);
	});

	it("names the diagnostics when the entry cannot be found", async () => {
		const main = fakeCdp("main", { evaluate: (e) => (e === navItemProbeSnippet("General") ? probe() : null) });
		await expect(driverOn(main).switchTab("General")).rejects.toThrow(/Cannot find the settings sidebar entry "General": matches=1 sized=0/);
	});
});
