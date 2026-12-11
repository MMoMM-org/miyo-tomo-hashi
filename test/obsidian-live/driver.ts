// Ported from MMoMM-org/obsidian-manabi test/live/driver.ts (MIT). Changes: constructed from a CdpClient
// + a settings-window target lookup instead of the whole session; every action names its target (main vs
// settings window); Hashi settings-row/list/search/modal actions over pageActions.ts locators; bounded drag
// retry, clipboard save/restore with focus emulation, UI reset between checks, disk reads guarded to the
// temp vault, review shots; Manabi forms, notes, mobile emulation and vault writes dropped.
/**
 * High-level UI actions and waits of the live harness (spec 008, SDD component `driver`).
 *
 * Why this file exists: a live check reads like the 007 row it covers — open
 * the settings, type into "Port", wait for the description, drag a list entry —
 * while the multi-target details stay here. The rule for every action: locate
 * in the MAIN target (pageActions snippets reach the settings window's
 * document), then dispatch `Input.*` to the target that renders the element —
 * main, or the settings window's own client from the lookup when the element
 * is not in the main document. `closeSettingsSnippet` only ever runs in the
 * main target. Every wait is bounded and fails naming what it waited for, the
 * last value seen and the page state.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { clientFor, clientOf, evidenceShots, ReviewShots, settingsShownIn, shootRegion, shootWindow, type ReviewShotResult, type TargetLookup, type WindowName } from "./capture";
import { searchSettler, type SearchSettle } from "./checks";
import { BACKSPACE, boundedDrag, clickAt, ENTER, insertText, mouseDrag, pressKey, TAB, type DragOutcome, type DragWay, type Key } from "./input";
import {
	closeSettingsSnippet,
	listSnippet,
	lit,
	modalsSnippet,
	noticesSnippet,
	openSettingsSnippet,
	pageStateSnippet,
	searchHitsSnippet,
	setSearchQuerySnippet,
	settingRowSnippet,
	settingsStateSnippet,
	suggestionsSnippet,
	themeProbeSnippet,
	type ListState,
	type ModalState,
	type NoticesState,
	type SearchHits,
	type ControlState,
	type SettingRow,
	type SettingsState,
	type SuggestionsState,
} from "./page";
import {
	focusModalInputSnippet,
	focusRowInputSnippet,
	html5DragSnippet,
	listAddPointSnippet,
	listEntryPointSnippet,
	modalButtonPointSnippet,
	pickerItemPointSnippet,
	readClipboardSnippet,
	resetUiSnippet,
	dragSettleSnippet,
	rowPartPointSnippet,
	searchHitPointSnippet,
	selectOptionSnippet,
	writeClipboardSnippet,
	type ActionPoint,
	type ClipboardRead,
	type ResetResult,
	type RowPart,
	type SearchHitPoint,
	type SelectResult,
} from "./pageActions";
import type { Theme } from "./png";
import { sidebarEntryPoint } from "./sidebar";
import { ensureTheme, type DocumentTheme, type ShotTheme } from "./theme";
import { setToggle as setToggleByClick } from "./toggleActions";
import type { CdpClient } from "./types";
import { PLUGIN_ID, realPathInside, strictlyInside } from "./vault";
import { sleep, until } from "./wait";

/** Default wait for UI reactions (re-render, save, status change). */
export const UI_TIMEOUT_MS = 10_000;

/** How long a drop may take to show in the list: Hashi saves first, then re-renders it (src/settings/lists.ts). */
export const DRAG_SETTLE_MS = 2_000;

const show = (value: unknown): string => JSON.stringify(value)?.slice(0, 2000) ?? String(value);

export interface DriverOptions {
	/** The main window's CDP client (vault workspace). */
	main: CdpClient;
	/** Finds the settings window's own client (capture.ts SettingsWindowLookup). */
	lookup: TargetLookup;
	/** The temp vault; disk reads never leave it. */
	vaultDir: string;
	/** Review shots (off unless HASHI_OBSIDIAN_REVIEW_SHOTS=1). */
	reviewShots: ReviewShots;
	/** Called once the settings are open (harness: attach the console tap to a new settings window, ADR-7). */
	onSettingsOpened?: (state: SettingsState) => Promise<void>;
}

export type Commit = "tab" | "enter" | "none";

const COMMIT_KEYS: Record<Exclude<Commit, "none">, Key> = { tab: TAB, enter: ENTER };

/** One setting as saved: in data.json on disk (undefined before the first save) and in the loaded plugin. */
export interface SavedSetting {
	disk: unknown;
	memory: unknown;
}

export type ClipboardSession<T> = { available: true; value: T } | { available: false; reason: string };

export class Driver {
	readonly main: CdpClient;
	readonly lookup: TargetLookup;
	readonly vaultDir: string;
	private readonly reviewShots: ReviewShots;
	private readonly onSettingsOpened: (state: SettingsState) => Promise<void>;

	constructor(options: DriverOptions) {
		this.main = options.main;
		this.lookup = options.lookup;
		this.vaultDir = options.vaultDir;
		this.reviewShots = options.reviewShots;
		this.onSettingsOpened = options.onSettingsOpened ?? (async () => undefined);
	}

	/** Evaluates in the MAIN target (snippets reach the settings window from there). */
	eval<T>(expression: string): Promise<T> {
		return this.main.evaluate<T>(expression);
	}

	/** Page + settings state for failure messages; a note when the renderer does not answer. */
	async diagnose(): Promise<unknown> {
		try {
			return { page: await this.eval<unknown>(pageStateSnippet()), settings: await this.settingsState() };
		} catch (err) {
			return `(no answer from the main window: ${err instanceof Error ? err.message : String(err)})`;
		}
	}

	/**
	 * Polls `probe` until `accept` holds and returns that value; the timeout error
	 * names `what`, the last value (or probe error) seen and the page state.
	 */
	async until<T>(probe: () => Promise<T>, accept: (value: T) => boolean, what: string, timeoutMs = UI_TIMEOUT_MS): Promise<T> {
		let last: unknown = "(never read)";
		try {
			const hit = await until(
				async () => {
					try {
						const value = await probe();
						last = value;
						return accept(value) ? { value } : null;
					} catch (err) {
						last = `error: ${err instanceof Error ? err.message : String(err)}`;
						return null;
					}
				},
				{ timeoutMs, intervalMs: 150, what },
			);
			return hit.value;
		} catch (err) {
			throw new Error(`${err instanceof Error ? err.message : String(err)}\nLast seen: ${show(last)}\nPage: ${show(await this.diagnose())}`);
		}
	}

	// ── Settings ───────────────────────────────────────────────────────

	settingsState(): Promise<SettingsState> {
		return this.eval<SettingsState>(settingsStateSnippet());
	}

	/** Opens Obsidian's settings (Hashi's tab via `openTabById`, or wherever they open) and waits for them. */
	async openSettings(tab: "hashi" | "first" = "hashi"): Promise<SettingsState> {
		if (!(await this.eval<boolean>(openSettingsSnippet(tab)))) throw new Error("app.setting is missing: cannot open the settings");
		const state = await this.until(() => this.settingsState(), (s) => s.open && (tab === "first" || s.hashiTab), tab === "hashi" ? "Hashi's settings tab" : "the settings");
		await this.onSettingsOpened(state);
		return state;
	}

	/** Clicks the sidebar entry `name` (sidebar.ts lookup) and waits until it is the active tab (007 1.5 switches away and back). */
	async switchTab(name: string): Promise<void> {
		const point = await sidebarEntryPoint(this, name);
		await clickAt(await this.targetOf(point.mainDocument), point);
		await this.until(() => this.settingsState(), (s) => s.activeTab === name, `the "${name}" tab to be active`);
	}

	/** Closes the settings — the snippet runs in the main target only — and drops the settings-window client. */
	async closeSettings(): Promise<void> {
		await this.main.evaluate(closeSettingsSnippet());
		this.lookup.release();
		await this.until(() => this.settingsState(), (s) => !s.open, "the settings to close");
	}

	row(name: string): Promise<SettingRow | null> {
		return this.eval<SettingRow | null>(settingRowSnippet(name));
	}

	/** The controls of rows `names` (null for a row not shown), keyed by row name — checks.ts `controlMismatches` input. */
	async controls(names: readonly string[]): Promise<Record<string, ControlState | null>> {
		const read: Record<string, ControlState | null> = {};
		for (const name of names) read[name] = (await this.row(name))?.control ?? null;
		return read;
	}

	untilRow(name: string, accept: (row: SettingRow) => boolean, what: string, timeoutMs = UI_TIMEOUT_MS): Promise<SettingRow> {
		return this.until(() => this.row(name), (r): r is SettingRow => r !== null && accept(r), what, timeoutMs) as Promise<SettingRow>;
	}

	/** Waits until row `name`'s description is `expected` (exact text or pattern) — 007 status rows. */
	untilSettingDesc(name: string, expected: string | RegExp, timeoutMs = UI_TIMEOUT_MS): Promise<SettingRow> {
		const matches = (desc: string) => (typeof expected === "string" ? desc === expected : expected.test(desc));
		return this.untilRow(name, (r) => matches(r.desc), `the description of "${name}" to be ${String(expected)}`, timeoutMs);
	}

	// ── Input on settings rows ─────────────────────────────────────────

	/** Locates in main, returns the point and the target that renders it. */
	private async locate(snippet: string, what: string): Promise<{ point: ActionPoint; target: CdpClient }> {
		const point = await this.eval<ActionPoint | null>(snippet);
		if (point === null) throw new Error(`Cannot find ${what} to act on.\nPage: ${show(await this.diagnose())}`);
		return { point, target: await this.targetOf(point.mainDocument) };
	}

	/** The target holding an element: main, or the settings window's own (never main as a stand-in). */
	private targetOf(mainDocument: boolean): Promise<CdpClient> {
		return clientOf(this.main, this.lookup, mainDocument);
	}

	private async clickPoint(snippet: string, what: string): Promise<ActionPoint> {
		const { point, target } = await this.locate(snippet, what);
		await clickAt(target, point);
		return point;
	}

	/** Clicks part of row `name` (a button by label, the toggle, the input, the row). */
	clickRow(name: string, part: RowPart): Promise<ActionPoint> {
		return this.clickPoint(rowPartPointSnippet(name, part), `${part.kind}${part.kind === "button" ? ` "${part.label}"` : ""} of row "${name}"`);
	}

	/** Clicks button `label` of row `name` (Connect, Copy, Regenerate). */
	clickButton(name: string, label: string): Promise<ActionPoint> {
		return this.clickRow(name, { kind: "button", label });
	}

	/** Sets row `name`'s toggle with real clicks (only when it differs) and waits for the new state (toggleActions.ts). */
	setToggle(name: string, on: boolean, savedKey?: string): Promise<SettingRow> {
		return setToggleByClick(this, name, on, savedKey === undefined ? {} : { savedKey });
	}

	/**
	 * Replaces row `name`'s text/number value as typed: a real click on the input,
	 * its text selected, `Input.insertText` in its window, then the commit key
	 * (ADR-11: the declarative commit event is unknown — Tab blurs, Enter submits).
	 */
	async type(name: string, text: string, commit: Commit = "tab"): Promise<void> {
		const target = await this.clickAndSelect(name, "typing");
		await insertText(target, text);
		if (commit !== "none") await pressKey(target, COMMIT_KEYS[commit]);
	}

	/**
	 * Empties row `name`'s input as a user does: a real click, its text selected,
	 * Backspace, then the commit key (007 5.9/5.11). With `commit: "none"` the
	 * input keeps the focus — the emptied folder field opens its picker (5.10–5.12).
	 */
	async clear(name: string, commit: Commit = "tab"): Promise<void> {
		const target = await this.clickAndSelect(name, "clearing it");
		await pressKey(target, BACKSPACE);
		if (commit !== "none") await pressKey(target, COMMIT_KEYS[commit]);
	}

	/** Presses the commit key in row `name`'s input without changing its text (after a picker pick, 007 5.10). */
	async commit(name: string, commit: Exclude<Commit, "none">): Promise<void> {
		const focused = await this.eval<{ mainDocument: boolean } | null>(focusRowInputSnippet(name));
		if (focused === null) throw new Error(`Cannot find the input of row "${name}" to commit.\nPage: ${show(await this.diagnose())}`);
		await pressKey(await this.targetOf(focused.mainDocument), COMMIT_KEYS[commit]);
	}

	/** Real click on row `name`'s input, its text selected; returns the target that renders it. */
	private async clickAndSelect(name: string, before: string): Promise<CdpClient> {
		const { point, target } = await this.locate(rowPartPointSnippet(name, { kind: "input" }), `the input of row "${name}"`);
		await clickAt(target, point);
		if ((await this.eval<unknown>(focusRowInputSnippet(name))) === null) throw new Error(`The input of row "${name}" vanished before ${before}`);
		return target;
	}

	/** Chooses option `value` of row `name`'s dropdown (change event in its window). */
	async select(name: string, value: string): Promise<void> {
		const result = await this.eval<SelectResult | null>(selectOptionSnippet(name, value));
		if (result === null) throw new Error(`Row "${name}" has no dropdown`);
		if (!result.ok) throw new Error(`Row "${name}" offers no option ${JSON.stringify(value)}; options: ${result.options.join(", ")}`);
	}

	// ── Settings search ────────────────────────────────────────────────

	/**
	 * Types `query` into the settings search (in its own window) and returns the hits
	 * once they settle (checks.ts `searchSettler`): the input shows `query` and the
	 * hits differ from `changedFrom` — by default the hits read before typing, so a
	 * debounced search cannot settle on the old screen. When the expected result may
	 * equal that screen — "no such hit" (007 1.4, 8.25) — search a known query first
	 * and pass its hits; a query whose hits equal the previous query's times out.
	 */
	async search(query: string, settle: SearchSettle = {}): Promise<SearchHits> {
		const changedFrom = settle.changedFrom ?? (await this.eval<SearchHits>(searchHitsSnippet()));
		if (!(await this.eval<boolean>(setSearchQuerySnippet(query)))) throw new Error("No settings search input found");
		return this.until(
			() => this.eval<SearchHits>(searchHitsSnippet()),
			searchSettler({ ...settle, changedFrom, query }),
			`settings search hits for ${JSON.stringify(query)} to settle`,
		);
	}

	/** Clicks the search hit for `name` with real input (007 8.26). */
	async clickSearchHit(name: string): Promise<void> {
		const hit = await this.eval<SearchHitPoint>(searchHitPointSnippet(name));
		if (hit.point === null) throw new Error(`No settings search hit for ${JSON.stringify(name)}; hits: ${hit.seen.join(" | ") || "(none)"}`);
		await clickAt(await this.targetOf(hit.point.mainDocument), hit.point);
	}

	// ── Dialogs, pickers, notices ──────────────────────────────────────

	modals(): Promise<ModalState[]> {
		return this.eval<ModalState[]>(modalsSnippet());
	}

	async untilModal(title: string | RegExp, timeoutMs = UI_TIMEOUT_MS): Promise<ModalState> {
		const matches = (m: ModalState) => (typeof title === "string" ? m.title === title : title.test(m.title));
		const all = await this.until(() => this.modals(), (ms) => ms.some(matches), `a dialog titled ${String(title)}`, timeoutMs);
		return all.filter(matches).pop() as ModalState;
	}

	clickModalButton(label: string, title: string | null = null): Promise<ActionPoint> {
		return this.clickPoint(modalButtonPointSnippet(label, title), `button "${label}" of the ${title === null ? "top" : `"${title}"`} dialog`);
	}

	/** Types into the topmost dialog's input (a picker's search field). */
	async typeInModal(text: string, title: string | null = null): Promise<void> {
		const focused = await this.eval<{ mainDocument: boolean } | null>(focusModalInputSnippet(title));
		if (focused === null) throw new Error(`No input in the ${title === null ? "top" : `"${title}"`} dialog`);
		await insertText(await this.targetOf(focused.mainDocument), text);
	}

	/** Clicks a picker item (suggest prompt, else the inline suggest popup). */
	pick(text: string): Promise<ActionPoint> {
		return this.clickPoint(pickerItemPointSnippet(text), `the picker item ${JSON.stringify(text)}`);
	}

	/** The open inline suggest popup (a folder field's picker), null when none is open. */
	suggestions(): Promise<SuggestionsState | null> {
		return this.eval<SuggestionsState | null>(suggestionsSnippet());
	}

	notices(): Promise<NoticesState> {
		return this.eval<NoticesState>(noticesSnippet());
	}

	/**
	 * Between checks (harness afterEach): removes notices, closes dialogs and
	 * suggest popups in every document, then closes the settings (main target only).
	 */
	async resetUi(): Promise<ResetResult> {
		const result = await this.eval<ResetResult>(resetUiSnippet());
		if ((await this.settingsState()).open) await this.closeSettings();
		else this.lookup.release();
		return result;
	}

	// ── Lists ──────────────────────────────────────────────────────────

	list(introName: string): Promise<ListState | null> {
		return this.eval<ListState | null>(listSnippet(introName));
	}

	listAdd(introName: string): Promise<ActionPoint> {
		return this.clickPoint(listAddPointSnippet(introName), `the + of the list after "${introName}"`);
	}

	listEntryButton(introName: string, entry: string, label: string): Promise<ActionPoint> {
		return this.clickPoint(listEntryPointSnippet(introName, entry, { kind: "button", label }), `button "${label}" of entry ${JSON.stringify(entry)}`);
	}

	/**
	 * Drags entry `from` onto entry `to` (007 9.7/9.11) with bounded retries: a
	 * real mouse drag, a slow mouse drag with holds, then HTML5 drag events
	 * (ADR-11: mechanism unknown). Verified by `from` taking `to`'s place within
	 * {@link DRAG_SETTLE_MS} of each try, before the next way runs.
	 * Returns the outcome (way used, attempts, what failed) — the check decides.
	 */
	async dragListEntry(introName: string, from: string, to: string): Promise<DragOutcome> {
		const before = (await this.list(introName))?.entries ?? [];
		const target = before.indexOf(to);
		if (before.indexOf(from) === -1 || target === -1) throw new Error(`Cannot drag ${JSON.stringify(from)} onto ${JSON.stringify(to)}: entries are ${show(before)}`);
		const mouseWay = (name: string, steps: number, holdMs: number): DragWay => ({
			name,
			run: async () => {
				// Scroll once (the handle into view), then measure both points where they are now: a second
				// scrolling read would move the list under the first point (second host run, 9.7).
				await this.locate(listEntryPointSnippet(introName, from, { kind: "handle" }), `the drag handle of ${JSON.stringify(from)}`);
				const drop = await this.eval<ActionPoint | null>(listEntryPointSnippet(introName, to, { kind: "entry" }, { scroll: false }));
				if (drop === null) throw new Error(`entry ${JSON.stringify(to)} vanished`);
				const handle = await this.locate(listEntryPointSnippet(introName, from, { kind: "handle" }, { scroll: false }), `the drag handle of ${JSON.stringify(from)}`);
				const end = { x: drop.x, y: drop.y + drop.rect.height / 4 };
				await mouseDrag(handle.target, handle.point, end, { steps, holdMs });
				return `handle ${Math.round(handle.point.x)},${Math.round(handle.point.y)} -> drop ${Math.round(end.x)},${Math.round(end.y)}`;
			},
		});
		const ways: DragWay[] = [
			mouseWay("mouse", 10, 50),
			mouseWay("mouse-slow", 25, 400),
			{
				name: "html5-events",
				run: async () => {
					if (!(await this.eval<boolean>(html5DragSnippet(introName, from, to)))) throw new Error("entries vanished");
				},
			},
		];
		// Polled, bounded: one early read would call a slow save's drop "order unchanged" and drag again.
		const verify = async () => {
			const deadline = Date.now() + DRAG_SETTLE_MS;
			for (;;) {
				await sleep(150);
				const entries = (await this.list(introName))?.entries ?? [];
				if (entries.indexOf(from) === target) return true;
				if (Date.now() >= deadline) return false;
			}
		};
		const outcome = await boundedDrag(ways, verify);
		// The dropped entry stays hidden (clicks fall through) while its ghost animates into place (9.18, third host run).
		if (outcome.ok) await this.until(() => this.eval<number>(dragSettleSnippet()), (n) => n === 0, "the dropped entry to settle (drop animation)");
		return outcome;
	}

	// ── Clipboard (007 7.6) ────────────────────────────────────────────

	readClipboard(): Promise<ClipboardRead> {
		return this.eval<ClipboardRead>(readClipboardSnippet());
	}

	/**
	 * Runs `body` with the owner's clipboard saved and restored afterwards (even
	 * when it throws), and focus emulation on the window that will copy — by
	 * default the window showing the settings (their own, else main), or the
	 * named `window` (throws for "settings" without a window of their own). The
	 * save and the restore run in that same focus-emulated target, since
	 * `navigator.clipboard` rejects in an unfocused document. Resolves
	 * `available: false` with the reason (the check skips, PRD Edge Cases) when the
	 * clipboard cannot be read. A failed restore throws after a passing body; after
	 * a throwing body, the body's error wins and the restore failure is warned.
	 */
	async withClipboard<T>(body: () => Promise<T>, window?: WindowName): Promise<ClipboardSession<T>> {
		const target = window === undefined ? await settingsShownIn(this.main, this.lookup) : await clientFor(this.main, this.lookup, window);
		await target.send("Emulation.setFocusEmulationEnabled", { enabled: true });
		try {
			const saved = await target.evaluate<ClipboardRead>(readClipboardSnippet());
			if (saved.via === null || saved.text === null) return { available: false, reason: `clipboard not readable: ${saved.error ?? "unknown"}` };
			let outcome: { ok: true; value: T } | { ok: false; error: unknown };
			try {
				outcome = { ok: true, value: await body() };
			} catch (error) {
				outcome = { ok: false, error };
			}
			const restoreFailure = await restoreClipboard(target, saved.text);
			if (!outcome.ok) {
				// The body's error is the check's verdict; the lost clipboard still has to reach the run log.
				if (restoreFailure !== null) console.warn(`[obsidian-live] ${restoreFailure}`);
				throw outcome.error;
			}
			if (restoreFailure !== null) throw new Error(restoreFailure);
			return { available: true, value: outcome.value };
		} finally {
			await target.send("Emulation.setFocusEmulationEnabled", { enabled: false });
		}
	}

	// ── Commands, theme ────────────────────────────────────────────────

	/** Runs an Obsidian command by id; throws naming Hashi's commands when it did not run. */
	async command(id: string): Promise<void> {
		if ((await this.eval<boolean>(`app.commands.executeCommandById(${lit(id)})`)) === true) return;
		const ids = await this.eval<string[]>(`Object.keys(app.commands.commands).filter((id) => id.startsWith(${lit(`${PLUGIN_ID}:`)}))`).catch(() => []);
		throw new Error(`Command ${id} did not run (missing, or unavailable here). Hashi commands: ${ids.join(", ") || "(none)"}`);
	}

	/** Switches the theme and waits until every window shows it (rows 2.1/2.2); returns the API used. */
	setTheme(theme: Theme): Promise<string> {
		return ensureTheme(this.main, theme);
	}

	// ── Screenshots ────────────────────────────────────────────────────

	screenshot(window: WindowName = "main"): Promise<Buffer> {
		return shootWindow(this.main, this.lookup, window);
	}

	regionShot(at: ActionPoint, pad = 0): Promise<Buffer> {
		return shootRegion(this.main, this.lookup, at, pad);
	}

	/** Captures for evidence.ts (main + settings window). */
	evidenceShots(): Record<string, () => Promise<Buffer>> {
		return evidenceShots(this.main, this.lookup);
	}

	/**
	 * Review screenshot named after its 007 row (PRD F5): a no-op — no CDP call at
	 * all — unless HASHI_OBSIDIAN_REVIEW_SHOTS=1; otherwise the region (or the
	 * window) in the current theme, saved only once its pixels show that theme.
	 */
	async reviewShot(row: string, name: string, options: { region?: ActionPoint; window?: WindowName; pad?: number } = {}): Promise<ReviewShotResult> {
		if (!this.reviewShots.enabled) return { status: "off" };
		const docs = await this.eval<DocumentTheme[]>(themeProbeSnippet());
		const shown = docs.find((d) => d.mainDocument)?.theme ?? "";
		const theme: ShotTheme = shown === "dark" || shown === "light" ? shown : "unknown";
		const shooter = options.region !== undefined ? null : options.window === undefined ? await this.reviewWindow() : await clientFor(this.main, this.lookup, options.window);
		return this.reviewShots.take(row, name, theme, {
			prepare: async () => {
				await (shooter ?? this.main).evaluate(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`).catch(() => undefined);
			},
			take: () => (options.region === undefined ? (shooter as CdpClient).screenshot() : this.regionShot(options.region, options.pad ?? 8)),
			retry: () => sleep(300),
		});
	}

	/** The window a review shot shows by default: the settings' when they are open (their own, else main), else main. */
	private async reviewWindow(): Promise<CdpClient> {
		return (await this.settingsState()).open ? settingsShownIn(this.main, this.lookup) : this.main;
	}

	// ── Disk (temp vault) ──────────────────────────────────────────────

	/**
	 * Absolute path of vault-relative `rel`; throws when it lexically leaves the temp vault (vault.ts
	 * confinement, shared with the restart writer). `readDisk` also checks the real path (symlinks).
	 */
	diskPath(rel: string): string {
		const abs = path.resolve(this.vaultDir, ...rel.split("/"));
		if (!strictlyInside(this.vaultDir, abs)) throw new Error(`Refusing to read ${JSON.stringify(rel)}: outside the temp vault`);
		return abs;
	}

	async readDisk(rel: string): Promise<string> {
		const abs = this.diskPath(rel);
		if (!(await realPathInside(this.vaultDir, abs))) throw new Error(`Refusing to read ${JSON.stringify(rel)}: outside the temp vault (a symlink leads out)`);
		return readFile(abs, "utf8");
	}

	async readJson<T = unknown>(rel: string): Promise<T> {
		return JSON.parse(await this.readDisk(rel)) as T;
	}

	/** Hashi's saved settings (`.obsidian/plugins/<id>/data.json`), null when not written yet. */
	pluginData<T = Record<string, unknown>>(): Promise<T | null> {
		return this.readJson<T>(`.obsidian/plugins/${PLUGIN_ID}/data.json`).catch((err: unknown) => {
			if ((err as { code?: string }).code === "ENOENT") return null;
			throw err;
		});
	}

	/** Setting `key` as saved on disk (data.json) and as the loaded plugin holds it in memory. */
	async savedSetting(key: string): Promise<SavedSetting> {
		const memory = await this.eval<unknown>(`(() => { const p = app.plugins.plugins[${lit(PLUGIN_ID)}]; return p && p.settings ? p.settings[${lit(key)}] : undefined; })()`);
		const data = await this.pluginData();
		return { disk: data === null ? undefined : data[key], memory };
	}

	/** Waits until setting `key` is `value` both on disk and in memory (the write is async). */
	untilSaved(key: string, value: unknown, timeoutMs = UI_TIMEOUT_MS): Promise<SavedSetting> {
		return this.until(() => this.savedSetting(key), (v) => v.disk === value && v.memory === value, `${key} to be saved as ${JSON.stringify(value)} (data.json and memory)`, timeoutMs);
	}

	/** Waits until the parsed JSON at `rel` satisfies `accept` (settings saves are debounced). */
	untilJson<T>(rel: string, accept: (value: T) => boolean, what: string, timeoutMs = UI_TIMEOUT_MS): Promise<T> {
		return this.until(() => this.readJson<T>(rel), accept, what, timeoutMs);
	}
}

/** Writes `text` back to the clipboard through `target`; the failure message, or null once restored. */
async function restoreClipboard(target: CdpClient, text: string): Promise<string | null> {
	try {
		const via = await target.evaluate<string | null>(writeClipboardSnippet(text));
		return via === null ? "The owner's clipboard was not restored: no clipboard API could write it" : null;
	} catch (err) {
		return `The owner's clipboard was not restored: ${err instanceof Error ? err.message : String(err)}`;
	}
}
