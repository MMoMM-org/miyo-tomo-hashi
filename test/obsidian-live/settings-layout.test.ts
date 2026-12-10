/**
 * Live checks of the Hashi settings tab's layout (spec 008 T3.1; spec 007 checklist
 * rows 1.1–1.5 header, 2.1–2.3 sidebar icon, 3.1–3.6 groups and order, 10.1 manifest).
 * Host only — skips where Obsidian is not installed (container, CI).
 *
 * Why this file exists: these rows read what the tab shows and never change a
 * setting, so one launch on the standard seed serves them all. Every check opens
 * the settings itself; the per-check hooks close them again (PRD Rule 2). The
 * three checks that change Obsidian itself — the theme (2.1, 2.2) and Hashi's
 * enabled state (2.3) — undo it in `onTestFinished`, after the failure evidence
 * was taken, and fail when undoing it logs a console error.
 *
 * Titles start `[007 x.y]` (ADR-6): rows.ts maps them to the checklist, and the
 * expected values are the checklist's "Expected" column.
 */
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { unexpectedEntries } from "./checkHooks";
import { formatConsole } from "./evidence";
import { buildVault } from "./fixtures";
import { installCheckHooks, launch, liveConfig, type LiveSession } from "./harness";
import { PLUGIN_READY } from "./lifecycle";
import {
	HASHI_TAB_NAME,
	HEADER_TAGLINE,
	headerSearchHits,
	headerSnippet,
	lit,
	navItemsSnippet,
	sentenceCaseProblem,
	settingsOutlineSnippet,
	themeProbeSnippet,
	type BorderSide,
	type HeaderState,
	type NavItemState,
	type OutlineItem,
	type SearchHits,
} from "./page";
import { groupPointSnippet, navItemPointSnippet, selectorPointSnippet, type ActionPoint } from "./pageActions";
import type { Theme } from "./png";
import { freePort } from "./standins";
import type { DocumentTheme } from "./theme";
import { PLUGIN_ID } from "./vault";

const MANIFEST_JSON = `.obsidian/plugins/${PLUGIN_ID}/manifest.json`;

/** 007 3.1: the group headings after the header, in order. */
const GROUPS = ["Tomo chat", "Tomo context", "Instruction executor", "Suggestions editor"];

/** 007 3.3: the rows of each group, in order. */
const GROUP_ROWS: Record<string, string[]> = {
	"Tomo chat": ["Container component", "Connection"],
	"Tomo context": ["Status", "Enable", "Port", "Auth token"],
	"Instruction executor": ["Tomo inbox folder", "Execution mode", "Run log retention", "Clean up after full apply", "Hooks directory", "Hooks", "Debug logging"],
	"Suggestions editor": ["Template folder"],
};

/** 007 3.4: the list intros below the Suggestions editor group. */
const LIST_INTROS = [
	{ name: "Location folders", desc: "Limit the location picker to these folders (subfolders included). Empty = all folders." },
	{ name: "Tag filters", desc: "Limit the tag picker to these tag prefixes (e.g. topic/). Empty = all tags." },
];

/** 007 3.6: each dropdown's option labels. */
const DROPDOWNS: Record<string, string[]> = {
	"Execution mode": ["Confirm before run", "Auto-run with preview", "Silent"],
	"Run log retention": ["Always keep", "Only after failed runs"],
	Hooks: ["Enabled", "Disabled", "Ask"],
};

/** Words a sentence-case heading may capitalise (product names). */
const PROPER_NOUNS = ["Tomo", "Hashi", "Kado", "Obsidian"];

/** A query with a known Hashi hit: the search state every 1.4 query must change from. */
const SEARCH_ANCHOR = "Execution mode";

/** 007 1.5: open/switch/back/close cycles. */
const CYCLES = 10;

const skipNote = liveConfig.available ? "" : ` — skipped: ${liveConfig.skipReason ?? "Obsidian unavailable"}`;

const noLine = (side: BorderSide): boolean => side.style === "none" || side.style === "hidden" || Number.parseFloat(side.width) === 0;

describe.skipIf(!liveConfig.available)(`007 settings layout, header, icon and manifest${skipNote}`, () => {
	let s: LiveSession;

	beforeAll(async () => {
		s = await launch({ label: "settings-layout", files: buildVault("standard", { bridge: await freePort() }) });
	});

	afterAll(async () => {
		await s?.close();
	});

	installCheckHooks(() => s);

	const header = () => s.driver.eval<HeaderState | null>(headerSnippet());
	const outline = () => s.driver.eval<OutlineItem[]>(settingsOutlineSnippet());
	const navItems = () => s.driver.eval<NavItemState[]>(navItemsSnippet());
	const point = async (snippet: string, what: string): Promise<ActionPoint> => {
		const p = await s.driver.eval<ActionPoint | null>(snippet);
		if (p === null) throw new Error(`Cannot find ${what} for its review shot`);
		return p;
	};

	/**
	 * Runs `undo` once the check finished (after its evidence), with the console
	 * watched: an error raised while undoing fails this check, not the next one.
	 */
	const undoAfter = (what: string, undo: () => Promise<void>): void => {
		onTestFinished(async () => {
			const mark = s.console.mark();
			await undo();
			await s.syncWindows();
			await s.console.collect();
			const raised = unexpectedEntries(s.console.since(mark));
			if (raised.length > 0) throw new Error(`Unexpected console entries while ${what}:\n${formatConsole(raised)}`);
		});
	};

	/** Switches to `theme` and restores the current one after the check. */
	const useTheme = async (theme: Theme): Promise<void> => {
		const docs = await s.driver.eval<DocumentTheme[]>(themeProbeSnippet());
		const before = docs.find((d) => d.mainDocument)?.theme ?? "";
		if (before === "light" || before === "dark") undoAfter(`restoring the ${before} theme`, async () => void (await s.driver.setTheme(before)));
		await s.driver.setTheme(theme);
	};

	/** Hashi's sidebar entry and a reference entry (another, inactive one with an icon) — settings opened on their first tab. */
	const icons = async (): Promise<{ hashi: NavItemState; reference: NavItemState }> => {
		await s.driver.openSettings("first");
		const items = await navItems();
		const hashi = items.find((i) => i.name === HASHI_TAB_NAME);
		const reference = items.find((i) => i.name !== HASHI_TAB_NAME && !i.active && i.iconClasses.length > 0);
		if (hashi === undefined) throw new Error(`No Hashi entry in the settings sidebar: ${items.map((i) => i.name).join(", ")}`);
		if (reference === undefined) throw new Error(`No other inactive sidebar entry with an icon to compare the theme icon colour with: ${JSON.stringify(items)}`);
		return { hashi, reference };
	};

	// ── 1. Header ──────────────────────────────────────────────────────

	it("[007 1.1] the first row is the brand header: name, version, author, Documentation link, tagline, hanko", async () => {
		const manifest = await s.driver.readJson<{ name: string; version: string; author: string }>(MANIFEST_JSON);
		await s.driver.openSettings();
		const h = await header();
		expect(h, "Hashi's header row").not.toBeNull();
		if (h === null) return;
		expect(h.first, "the header is the tab's first row").toBe(true);
		expect((await outline())[0]?.kind, "no group heading above the header").toBe("header");
		expect(h.identity).toContain(manifest.name);
		expect(h.identity).toContain(`v${manifest.version}`);
		expect(h.identity).toContain(manifest.author);
		const docs = h.links.find((l) => l.text === "Documentation");
		expect(docs, `a "Documentation" link among ${JSON.stringify(h.links)}`).toBeDefined();
		expect(docs?.href).toMatch(/^https:\/\//);
		expect(h.tagline).toBe(HEADER_TAGLINE);
		expect(h.hankoAlt, "the hanko image").not.toBeNull();
		await s.driver.reviewShot("1.1", "header", { region: await point(selectorPointSnippet(".hashi-settings-header"), "the header row") });
	});

	it("[007 1.2] exactly one header; the plugin name is not repeated as a row title or description", async () => {
		await s.driver.openSettings();
		const h = await header();
		expect(h?.count).toBe(1);
		expect(h?.nameRepeated).toBe(false);
	});

	it("[007 1.3] the header row has no top border or divider line", async () => {
		await s.driver.openSettings();
		const border = (await header())?.border ?? null;
		expect(border, "the header row's computed border").not.toBeNull();
		if (border === null) return;
		expect(noLine(border.top), `top border ${JSON.stringify(border.top)}`).toBe(true);
		expect(noLine(border.bottom), `bottom border ${JSON.stringify(border.bottom)}`).toBe(true);
	});

	it("[007 1.4] settings search for Documentation or the tagline does not list the header", async () => {
		const d = s.driver;
		await d.openSettings();
		for (const query of ["Documentation", HEADER_TAGLINE]) {
			// Anchor on a known hit first, so "no header hit" is read from this query's results, not the pre-query screen.
			const anchor = await d.search(SEARCH_ANCHOR, { accept: (h) => h.hits.some((hit) => hit.text === SEARCH_ANCHOR) });
			const hits: SearchHits = await d.search(query, { changedFrom: anchor });
			expect(headerSearchHits(hits), `header among the hits for ${JSON.stringify(query)}: ${JSON.stringify(hits)}`).toEqual([]);
		}
	});

	it(
		"[007 1.5] 10 open, switch tab, back, close cycles: one header each time, no console errors",
		async () => {
			const d = s.driver;
			await d.openSettings();
			const other = (await navItems()).find((i) => i.name !== HASHI_TAB_NAME)?.name;
			await d.closeSettings();
			if (other === undefined) throw new Error("No other settings tab to switch to");
			const oneHeader = async (cycle: number, when: string) => {
				const h = await d.until(header, (v) => v !== null, `the header (cycle ${cycle}, ${when})`);
				expect(h?.count, `header count, cycle ${cycle}, ${when}`).toBe(1);
			};
			for (let cycle = 1; cycle <= CYCLES; cycle++) {
				const mark = s.console.mark();
				await d.openSettings();
				await oneHeader(cycle, "after opening");
				await d.switchTab(other);
				await d.switchTab(HASHI_TAB_NAME);
				await oneHeader(cycle, `after switching to "${other}" and back`);
				await d.closeSettings();
				await s.syncWindows();
				await s.console.collect();
				const raised = unexpectedEntries(s.console.since(mark));
				expect(raised, `console errors in cycle ${cycle}:\n${formatConsole(raised)}`).toEqual([]);
			}
		},
		240_000,
	);

	// ── 2. Sidebar icon ────────────────────────────────────────────────

	it("[007 2.1] light theme: the 橋 glyph shows next to the Hashi entry in the theme icon colour", async () => {
		await useTheme("light");
		const { hashi, reference } = await icons();
		expect(hashi.hashiGlyph, "the 橋 glyph").toBe(true);
		expect(hashi.iconColor, `icon colour like "${reference.name}"`).toBe(reference.iconColor);
		await s.driver.reviewShot("2.1", "sidebar-icon", { region: await point(navItemPointSnippet(HASHI_TAB_NAME), "the Hashi sidebar entry"), pad: 8 });
	});

	it("[007 2.2] dark theme: the glyph is still visible, in the dark theme icon colour", async () => {
		await useTheme("light");
		const light = (await icons()).hashi.iconColor;
		await s.driver.closeSettings();
		await s.driver.setTheme("dark");
		const { hashi, reference } = await icons();
		expect(hashi.hashiGlyph, "the 橋 glyph").toBe(true);
		expect(hashi.iconColor, `icon colour like "${reference.name}"`).toBe(reference.iconColor);
		expect(hashi.iconColor, "the dark colour differs from the light one").not.toBe(light);
		await s.driver.reviewShot("2.2", "sidebar-icon", { region: await point(navItemPointSnippet(HASHI_TAB_NAME), "the Hashi sidebar entry"), pad: 8 });
	});

	it("[007 2.3] with Hashi disabled the sidebar has no Hashi entry or icon; other icons are unchanged", async () => {
		const d = s.driver;
		await d.openSettings("first");
		const others = (items: NavItemState[]) => items.filter((i) => i.name !== HASHI_TAB_NAME).map(({ name, iconClasses }) => ({ name, iconClasses }));
		const before = others(await navItems());
		await d.closeSettings();
		// Plugin API, not the Community plugins toggle: same disable, without the toggle saving it to community-plugins.json.
		undoAfter("re-enabling Hashi", async () => {
			await d.eval(`app.plugins.enablePlugin(${lit(PLUGIN_ID)}).then(() => true)`);
			await d.until(() => d.eval<boolean>(PLUGIN_READY), (ready) => ready === true, "Hashi to load again after re-enabling it", 30_000);
		});
		await d.eval(`app.plugins.disablePlugin(${lit(PLUGIN_ID)}).then(() => true)`);
		await d.until(() => d.eval<boolean>(`app.plugins.plugins[${lit(PLUGIN_ID)}] === undefined`), (gone) => gone, "Hashi to unload");
		await d.openSettings("first");
		const after = await navItems();
		expect(after.map((i) => i.name)).not.toContain(HASHI_TAB_NAME);
		expect(after.filter((i) => i.hashiGlyph), "no 橋 glyph anywhere in the sidebar").toEqual([]);
		expect(others(after)).toEqual(before);
	});

	// ── 3. Groups and order ────────────────────────────────────────────

	it("[007 3.1] after the header the headings are Tomo chat, Tomo context, Instruction executor, Suggestions editor", async () => {
		await s.driver.openSettings();
		const items = await outline();
		expect(items[0]?.kind).toBe("header");
		expect(items.filter((i) => i.kind === "heading").map((i) => i.name)).toEqual(GROUPS);
		for (const group of GROUPS) {
			await s.driver.reviewShot("3.1", `group ${group}`, { region: await point(groupPointSnippet(group), `the "${group}" group`) });
		}
	});

	it("[007 3.2] every heading is sentence case and none contains the word settings", async () => {
		await s.driver.openSettings();
		const headings = (await outline()).filter((i) => i.kind === "heading").map((i) => i.name);
		expect(headings.length).toBeGreaterThan(0);
		expect(headings.map((h) => sentenceCaseProblem(h, PROPER_NOUNS)).filter((p) => p !== null)).toEqual([]);
		expect(headings.filter((h) => /settings/i.test(h))).toEqual([]);
	});

	it("[007 3.3] each group holds its rows in order", async () => {
		const d = s.driver;
		await d.openSettings();
		// Order: heading, then its rows, up to the next heading (list intros follow the last group).
		const expected = GROUPS.flatMap((g) => [{ kind: "heading", name: g }, ...(GROUP_ROWS[g] ?? []).map((name) => ({ kind: "row", name }))]);
		const items = (await outline()).slice(1, 1 + expected.length).map(({ kind, name }) => ({ kind, name }));
		expect(items).toEqual(expected);
		// Membership: each row sits in its heading's settings group.
		for (const [group, rows] of Object.entries(GROUP_ROWS)) {
			for (const name of rows) expect((await d.row(name))?.group ?? null, `group of "${name}"`).toBe(group);
		}
	});

	it("[007 3.4] Location folders and Tag filters follow the Suggestions editor group with their descriptions and lists", async () => {
		const d = s.driver;
		await d.openSettings();
		const names = (await outline()).map((i) => i.name);
		let previous = names.indexOf("Template folder");
		expect(previous, "Template folder row").toBeGreaterThan(-1);
		for (const intro of LIST_INTROS) {
			const at = names.indexOf(intro.name);
			expect(at, `"${intro.name}" below the previous row`).toBeGreaterThan(previous);
			previous = at;
			const row = await d.row(intro.name);
			expect(row?.desc).toBe(intro.desc);
			expect(row?.desc ?? "").not.toMatch(/one per line/i);
			expect(row?.group ?? null, `"${intro.name}" sits outside the Suggestions editor group`).toBeNull();
			expect(await d.list(intro.name), `the list after "${intro.name}"`).not.toBeNull();
		}
	});

	it("[007 3.5] the Port description", async () => {
		await s.driver.openSettings();
		expect((await s.driver.row("Port"))?.desc).toBe("1024–65535, not 23026 (Kado). Locked while the bridge is running.");
	});

	it("[007 3.6] the Execution mode, Run log retention and Hooks dropdown options", async () => {
		await s.driver.openSettings();
		for (const [name, labels] of Object.entries(DROPDOWNS)) {
			const control = (await s.driver.row(name))?.control;
			expect(control?.kind, `"${name}" is a dropdown`).toBe("dropdown");
			expect(control?.options?.map((o) => o.label), `options of "${name}"`).toEqual(labels);
		}
	});

	// ── 10. Manifest ───────────────────────────────────────────────────

	it("[007 10.1] the deployed manifest.json has minAppVersion 1.14.4", async () => {
		const manifest = await s.driver.readJson<{ minAppVersion?: string }>(MANIFEST_JSON);
		expect(manifest.minAppVersion).toBe("1.14.4");
	});
});
