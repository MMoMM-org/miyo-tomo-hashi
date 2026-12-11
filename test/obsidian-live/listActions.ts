/**
 * Driver-level helpers of the settings-list checks (spec 008 T3.6; 007 9.1–9.18,
 * 9.20; ADR-11 drag discovery, PRD Rule 2).
 *
 * Why this file exists: every list check starts from a list it sets itself —
 * written into the loaded plugin and saved to data.json while the settings are
 * closed (setup, never the action a row tests) — and gets the previous list
 * written back once it finished, so no check sees another check's entries.
 * Lists and saves are compared by value (arrays never pass driver.untilSaved's
 * `===`), pickers are told apart by their placeholder (a suggest prompt has no
 * title), a lone entry is dragged in place (007 9.11) and the Suggestions editor
 * is opened on a seeded doc (007 9.20). Kept out of driver.ts (over the size
 * guideline).
 */
import { clientOf } from "./capture";
import { undoAfter, VITEST_ON_TEST_FINISHED, type OnTestFinished, type UndoSession } from "./checkHooks";
import { sameEntries, SUGGESTIONS_EDITOR, type ListSpec } from "./checks";
import { DRAG_SETTLE_MS, UI_TIMEOUT_MS, type Driver, type SavedSetting } from "./driver";
import { clickAt, ESCAPE, mouseDrag, pressKey, type DragOutcome, type DragWay } from "./input";
import type { ListState, ModalState } from "./page";
import {
	detachLeavesSnippet,
	html5DragSnippet,
	listEntryPointSnippet,
	openFileSnippet,
	setPluginSettingSnippet,
	suggestionCardButtonPointSnippet,
	suggestionsSubtabPointSnippet,
	updateSettingTabSnippet,
	type ActionPoint,
} from "./pageActions";
import { sleep } from "./wait";

/** How soon a list must show an add/delete/drop for "appears at once" (Hashi saves, then re-renders the tab). */
export const AT_ONCE_MS = 2_000;

/** What the list helpers need of the driver (a `Driver` fits). */
export type ListDriver = Pick<Driver, "main" | "lookup" | "eval" | "until" | "list" | "modals" | "savedSetting" | "settingsState" | "closeSettings" | "command">;

/** What `useList` / `openSuggestionsEditor` need of a live session (a `LiveSession` fits). */
export interface ListSession extends UndoSession {
	readonly driver: ListDriver;
}

const show = (value: unknown): string => JSON.stringify(value);

/**
 * Writes `entries` into Hashi's list setting (memory + data.json), waits until
 * both hold them, then re-runs Hashi's tab definitions so the tab shows them
 * when it is displayed next (`updateSettingTabSnippet`: without it the reopened
 * tab kept the list it was last built with — second host run, 9.2/9.8–9.18).
 */
async function writeList(d: ListDriver, spec: ListSpec, entries: readonly string[]): Promise<void> {
	if (!(await d.eval<boolean>(setPluginSettingSnippet(spec.key, [...entries])))) throw new Error(`Hashi is not loaded: cannot set ${spec.key}`);
	await untilListSaved(d, spec, entries);
	const via = await d.eval<string | null>(updateSettingTabSnippet());
	if (via === null) throw new Error(`Cannot find Hashi's settings tab to re-render "${spec.intro}" (app.setting.pluginTabs/settingTabs): the tab would show the old list`);
}

/**
 * Starts the check with list `spec` holding `entries`: closes open settings (an
 * open tab would keep showing the old list), writes the list, waits until it
 * is saved and has Hashi's tab re-read its definitions. The list read now is written back once the check finished — that
 * restore is registered first, so a failed set is undone as well. The check
 * opens the settings itself afterwards. `onFinished` is injectable for unit tests.
 */
export async function useList(s: ListSession, spec: ListSpec, entries: readonly string[], onFinished: OnTestFinished = VITEST_ON_TEST_FINISHED): Promise<void> {
	const start = (await s.driver.savedSetting(spec.key)).memory;
	if (!Array.isArray(start)) throw new Error(`${spec.key} is not a list: ${show(start)}`);
	const restore = start.map(String);
	undoAfter(
		s,
		`restoring "${spec.intro}" to ${show(restore)}`,
		async () => {
			const now = await s.driver.savedSetting(spec.key);
			if (sameEntries(now.memory, restore) && sameEntries(now.disk, restore)) return;
			await writeList(s.driver, spec, restore);
		},
		onFinished,
	);
	if ((await s.driver.settingsState()).open) await s.driver.closeSettings();
	await writeList(s.driver, spec, entries);
}

/** Waits until list `spec` is saved as exactly `entries`, in order, in data.json AND in memory. */
export function untilListSaved(d: Pick<ListDriver, "until" | "savedSetting">, spec: ListSpec, entries: readonly string[], timeoutMs = UI_TIMEOUT_MS): Promise<SavedSetting> {
	return d.until(
		() => d.savedSetting(spec.key),
		(v) => sameEntries(v.disk, entries) && sameEntries(v.memory, entries),
		`${spec.key} to be saved as ${show(entries)} (data.json and memory)`,
		timeoutMs,
	);
}

/** Waits until the open tab's list `spec` shows exactly `entries` (default: "at once", {@link AT_ONCE_MS}). */
export function untilEntries(d: Pick<ListDriver, "until" | "list">, spec: ListSpec, entries: readonly string[], timeoutMs = AT_ONCE_MS): Promise<ListState> {
	return d.until(
		() => d.list(spec.intro),
		(l): l is ListState => l !== null && sameEntries(l.entries, entries),
		`"${spec.intro}" to show ${show(entries)}`,
		timeoutMs,
	) as Promise<ListState>;
}

const isPicker = (placeholder: string) => (m: ModalState) => m.kind === "prompt" && m.input?.placeholder === placeholder;

/** Waits for the suggest prompt whose search field shows `placeholder` (pickers have no title) and returns it. */
export async function untilPicker(d: Pick<ListDriver, "until" | "modals">, placeholder: string): Promise<ModalState> {
	const all = await d.until(() => d.modals(), (ms) => ms.some(isPicker(placeholder)), `a picker with placeholder ${show(placeholder)}`);
	return all.filter(isPicker(placeholder)).pop() as ModalState;
}

/** Closes the picker `placeholder` the way a user does — Escape in the window showing it, never a pick — and waits until it is gone. */
export async function dismissPicker(d: Pick<ListDriver, "main" | "lookup" | "until" | "modals">, placeholder: string): Promise<void> {
	const shown = await untilPicker(d, placeholder);
	await pressKey(await clientOf(d.main, d.lookup, shown.mainDocument), ESCAPE);
	await d.until(() => d.modals(), (ms) => !ms.some(isPicker(placeholder)), `the picker ${show(placeholder)} to close after Escape`);
}

/** The synthetic way of {@link dragInPlace}: dispatched events, no real input. */
const HTML5_WAY = "html5-events";

/**
 * Drags the list's only entry `entry` in place (007 9.11: "no effect; the entry
 * stays"): a mouse drag from its handle to half a row below it, the same slow
 * with holds, then HTML5 drag events onto itself (ADR-11: mechanism unknown).
 * After each way the list gets `settleMs` to (wrongly) change.
 *
 * Outcome for a no-op drag: `ok` when at least one MOUSE way ran (real input;
 * the synthetic HTML5 events alone prove nothing when "unchanged" is expected)
 * and the list never changed; `via` names every way that ran, joined with "+"
 * (or the way after which the list changed); `tried` holds each failed way's
 * reason, the change seen, or why only the synthetic way counted. Never throws
 * for a way — only when `entry` is not listed. `attempts` counts the ways tried
 * (fewer than all when a way changed the list).
 */
export async function dragInPlace(d: ListDriver, spec: ListSpec, entry: string, settleMs = DRAG_SETTLE_MS): Promise<DragOutcome> {
	const before = (await d.list(spec.intro))?.entries ?? [];
	if (!before.includes(entry)) throw new Error(`Cannot drag ${show(entry)}: it is not listed in "${spec.intro}" (${show(before)})`);
	const mouseWay = (name: string, steps: number, holdMs: number): DragWay => ({
		name,
		run: async () => {
			const handle = await d.eval<ActionPoint | null>(listEntryPointSnippet(spec.intro, entry, { kind: "handle" }));
			if (handle === null) throw new Error(`no drag handle for ${show(entry)}`);
			// Measured without scrolling: a second scroll would move the handle away from `handle`'s point.
			const row = (await d.eval<ActionPoint | null>(listEntryPointSnippet(spec.intro, entry, { kind: "entry" }, { scroll: false }))) ?? handle;
			const target = await clientOf(d.main, d.lookup, handle.mainDocument);
			await mouseDrag(target, handle, { x: handle.x, y: row.rect.y + row.rect.height * 1.5 }, { steps, holdMs });
		},
	});
	const ways: DragWay[] = [
		mouseWay("mouse", 10, 50),
		mouseWay("mouse-slow", 25, 400),
		{
			name: HTML5_WAY,
			run: async () => {
				if (!(await d.eval<boolean>(html5DragSnippet(spec.intro, entry, entry)))) throw new Error(`entry ${show(entry)} vanished`);
			},
		},
	];
	const ran: string[] = [];
	const tried: string[] = [];
	let attempts = 0;
	for (const way of ways) {
		attempts++;
		try {
			await way.run();
		} catch (err) {
			tried.push(`${way.name}: ${err instanceof Error ? err.message : String(err)}`);
			continue;
		}
		ran.push(way.name);
		await sleep(settleMs);
		const after = (await d.list(spec.intro))?.entries ?? [];
		if (!sameEntries(after, before)) {
			tried.push(`${way.name}: list changed to ${show(after)}`);
			return { ok: false, via: way.name, attempts, tried };
		}
	}
	const via = ran.length > 0 ? ran.join("+") : null;
	// "Unchanged" is the expected result, so a drag counts only when real mouse input reached the DOM.
	const mouseRan = ran.some((name) => name !== HTML5_WAY);
	if (!mouseRan && via !== null) tried.push(`no mouse drag ran: only synthetic ${HTML5_WAY} reached the list`);
	return { ok: mouseRan, via, attempts, tried };
}

/** Clicks button `label` of the Suggestions editor's card `suggestionId` (a field label or the button's text) in its window. */
export async function clickCardButton(d: Pick<ListDriver, "main" | "lookup" | "eval">, suggestionId: string, label: string): Promise<void> {
	const point = await d.eval<ActionPoint | null>(suggestionCardButtonPointSnippet(suggestionId, label));
	if (point === null) throw new Error(`Cannot find button ${show(label)} of card ${suggestionId} in the Suggestions editor`);
	await clickAt(await clientOf(d.main, d.lookup, point.mainDocument), point);
}

/**
 * Opens the Suggestions editor as a user does (007 9.20): the doc's `.md` made
 * the active file, then Hashi's "Open Tomo editor" command, then a click on its
 * "Suggestions" sub-tab (the editor opens on Daily; cards of other sub-tabs are
 * not rendered — first host run); waits until card `suggestionId` shows its
 * Location button. The editor leaf is closed once the check finished
 * (registered first). `onFinished` is injectable for unit tests.
 */
export async function openSuggestionsEditor(s: ListSession, mdPath: string, suggestionId: string, onFinished: OnTestFinished = VITEST_ON_TEST_FINISHED): Promise<void> {
	undoAfter(s, "closing the Suggestions editor", async () => void (await s.driver.eval<number>(detachLeavesSnippet(SUGGESTIONS_EDITOR.viewType))), onFinished);
	const d = s.driver;
	if (!(await d.eval<boolean>(openFileSnippet(mdPath)))) throw new Error(`Cannot open ${mdPath}: not in the vault`);
	await d.command(SUGGESTIONS_EDITOR.command);
	const subtab = (await d.until(
		() => d.eval<ActionPoint | null>(suggestionsSubtabPointSnippet(SUGGESTIONS_EDITOR.subtab)),
		(p): p is ActionPoint => p !== null,
		`the Suggestions editor's "${SUGGESTIONS_EDITOR.subtab}" sub-tab`,
	)) as ActionPoint;
	if (subtab.via !== "subtab:active") await clickAt(await clientOf(d.main, d.lookup, subtab.mainDocument), subtab);
	await d.until(
		() => d.eval<ActionPoint | null>(suggestionCardButtonPointSnippet(suggestionId, "Location")),
		(p) => p !== null,
		`the Suggestions editor to show card ${suggestionId}`,
	);
}
