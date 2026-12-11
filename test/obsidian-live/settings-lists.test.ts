/**
 * Live checks of the two settings lists — Location folders and Tag filters
 * (spec 008 T3.6; spec 007 checklist rows 9.1–9.18 and 9.20; 9.19 lives in
 * settings-carryover.test.ts). Host only — skips where Obsidian is not
 * installed (container, CI).
 *
 * Why this file exists: these rows add entries through the folder picker and
 * the tag prompt (Add/Cancel and its hints), delete and drag entries, and read
 * the outcome where the user sees it — the open tab, at once — and where it is
 * kept: data.json on disk and the loaded plugin (listActions `untilListSaved`).
 * 9.20 opens the Suggestions editor on the pre-anonymised
 * `test/fixtures/suggestions/1115.json` plus an invented `.md` (ADR-5) and reads
 * what its Location and Tag pickers offer for the lists.
 *
 * Independence (PRD Rule 2), one launch on the standard seed for all rows:
 * every check starts with `useList`, which writes the list(s) it starts from
 * into the loaded plugin and data.json while the settings are closed, and
 * writes the previous list back once the check finished (after its failure
 * evidence). No check relies on entries another check added. That seeding is
 * setup through the plugin, never the action a row tests — adds, deletes and
 * drags go through the UI with real input.
 *
 * Drag checks (9.7, 9.11, 9.18) assert `DragOutcome.ok` and log `via`/`tried`.
 * For the lone entry of 9.11, `ok` means a real mouse drag ran and the list never changed
 * (listActions `dragInPlace`).
 *
 * Titles start `[007 x.y]` (ADR-6); the expected values are the checklist's
 * "Expected" column (checks.ts `LIST_COPY`, `TAG_PROMPT_COPY`).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { foldersUnder, LIST_COPY, PICKER_PLACEHOLDERS, seededTags, TAG_PROMPT_COPY, visibleFolders, withParentTags, type ListSpec } from "./checks";
import { REPO_ROOT } from "./config";
import type { Driver } from "./driver";
import { buildVault, type VaultFiles } from "./fixtures";
import { installCheckHooks, launch, liveConfig, type LiveSession } from "./harness";
import type { DragOutcome } from "./input";
import { clickCardButton, dismissPicker, dragInPlace, openSuggestionsEditor, untilEntries, untilListSaved, untilPicker, useList } from "./listActions";
import type { ModalState } from "./page";
import { selectorPointSnippet, type ActionPoint } from "./pageActions";
import { freePort } from "./standins";
import { sleep } from "./wait";

const FOLDERS = LIST_COPY.locations;
const TAGS = LIST_COPY.tags;
const DELETE = LIST_COPY.delete;
const PROMPT = TAG_PROMPT_COPY;

/** 007 9.20: the pre-anonymised suggestions run (ADR-5) and an invented courtesy `.md` beside it. */
const SUGGESTIONS_JSON = "Inbox/2026-07-06_1115_suggestions.json";
const SUGGESTIONS_MD = "Inbox/2026-07-06_1115_suggestions.md";
/** The fixture's only worthy card — the one with Location and "＋ tag" buttons. */
const WORTHY_CARD = "S07";
const ADD_TAG = "＋ tag";

/** A nested folder (9.20: a limited picker keeps the entry's subfolders) and the suggestions doc. */
const EXTRA: VaultFiles = {
	"Projects/Birdhouse/Plans.md": "# Plans\n\nMeasure the roof panels.\n",
	[SUGGESTIONS_JSON]: readFileSync(path.join(REPO_ROOT, "test", "fixtures", "suggestions", "1115.json"), "utf8"),
	[SUGGESTIONS_MD]: "---\ntomo:\n  doc_type: suggestions\n---\n\n# Suggestions (invented for the live checks)\n\n- [ ] Approved\n",
};

/** How long a refused or cancelled add gets to (wrongly) change the list or data.json before "unchanged" is read. */
const UNCHANGED_SETTLE_MS = 1_000;

const skipNote = liveConfig.available ? "" : ` — skipped: ${liveConfig.skipReason ?? "Obsidian unavailable"}`;

/** The drag outcome in the run log (Phase 3 key decision: log `via`/`tried`). */
function logDrag(row: string, outcome: DragOutcome): void {
	console.log(`[obsidian-live] ${row} drag: ok=${outcome.ok} via=${outcome.via ?? "none"} attempts=${outcome.attempts} tried=${JSON.stringify(outcome.tried)}`);
}

describe.skipIf(!liveConfig.available)(`007 settings lists${skipNote}`, () => {
	let s: LiveSession;
	let files: VaultFiles;
	let folders: string[];

	beforeAll(async () => {
		files = buildVault("standard", { bridge: await freePort() }, EXTRA);
		folders = visibleFolders(files);
		s = await launch({ label: "settings-lists", files });
	});

	afterAll(async () => {
		await s?.close();
	});

	installCheckHooks(() => s);

	/** Sets the list(s) the check starts from, then opens Hashi's tab. */
	const startWith = async (lists: [ListSpec, string[]][]): Promise<Driver> => {
		for (const [spec, entries] of lists) await useList(s, spec, entries);
		await s.driver.openSettings();
		await untilEntries(s.driver, lists[0]?.[0] ?? FOLDERS, lists[0]?.[1] ?? []);
		return s.driver;
	};

	/** Reads list `spec` after a refused/cancelled change: still `entries` in the tab, in data.json and in memory. */
	const expectUnchanged = async (spec: ListSpec, entries: string[]): Promise<void> => {
		await sleep(UNCHANGED_SETTLE_MS);
		expect((await s.driver.list(spec.intro))?.entries, `"${spec.intro}" in the tab`).toEqual(entries);
		const saved = await s.driver.savedSetting(spec.key);
		expect(saved.disk, `${spec.key} in data.json`).toEqual(entries);
		expect(saved.memory, `${spec.key} in memory`).toEqual(entries);
	};

	/** Presses the folder list's `+` and picks `folder` in the picker. */
	const addFolder = async (d: Driver, folder: string): Promise<void> => {
		await d.listAdd(FOLDERS.intro);
		await untilPicker(d, PICKER_PLACEHOLDERS.location);
		await d.pick(folder);
	};

	/**
	 * Waits until the open picker `placeholder` offers exactly `expected` (any order) and returns its items sorted.
	 * Two waits on purpose: the outer 3 s `until` re-reads the picker while its items fill in (each read waits for the
	 * picker itself to be open); when the items never match, the `.catch` reads the picker once more and returns what it
	 * offers, so the caller's `toEqual` fails with the actual items instead of a bare timeout.
	 */
	const pickerItems = async (placeholder: string, expected: string[]): Promise<string[]> => {
		const sorted = [...expected].sort();
		const shown = await s.driver
			.until(
				() => untilPicker(s.driver, placeholder),
				(m) => JSON.stringify([...m.items].sort()) === JSON.stringify(sorted),
				`the picker ${JSON.stringify(placeholder)} to offer ${JSON.stringify(sorted)}`,
				3_000,
			)
			.catch(() => untilPicker(s.driver, placeholder));
		return [...shown.items].sort();
	};

	// ── Tag prompt ────────────────────────────────────────────────────

	const openTagPrompt = async (d: Driver): Promise<ModalState> => {
		await d.listAdd(TAGS.intro);
		return d.untilModal(PROMPT.title);
	};

	const tagPrompt = (ms: ModalState[]): ModalState | undefined => ms.find((m) => m.title === PROMPT.title);

	const untilPromptClosed = (d: Driver) => d.until(() => d.modals(), (ms) => tagPrompt(ms) === undefined, `the "${PROMPT.title}" dialog to close`);

	const untilHint = (d: Driver, hint: string) =>
		d.until(() => d.modals(), (ms) => tagPrompt(ms)?.hints.includes(hint) === true, `the hint ${JSON.stringify(hint)} in the "${PROMPT.title}" dialog`);

	/** Types `text` into the open tag prompt (replacing its value) and presses Add. */
	const submitTag = async (d: Driver, text: string): Promise<void> => {
		await d.typeInModal(text, PROMPT.title);
		await d.until(() => d.modals(), (ms) => tagPrompt(ms)?.input?.value === text, `the tag prompt's input to read ${JSON.stringify(text)}`);
		await d.clickModalButton(PROMPT.add, PROMPT.title);
	};

	// ── Empty states and the + buttons ──────────────────────────────

	it("[007 9.1] with empty lists both show their empty state", async () => {
		const d = await startWith([
			[FOLDERS, []],
			[TAGS, []],
		]);
		const folders = await d.list(FOLDERS.intro);
		// ADR-11: how the empty state was recognised (1.15.0 markup inferred) — confirmed by this line in run.log.
		console.log(`[obsidian-live] 9.1 empty state: emptyVia=${folders?.emptyVia ?? "none"} rawItems=${folders?.rawItems ?? "none"}`);
		expect(folders).toMatchObject({ entries: [], empty: FOLDERS.empty });
		expect(await d.list(TAGS.intro)).toMatchObject({ entries: [], empty: TAGS.empty });
	});

	it("[007 9.2] each list has a + button labelled Add folder / Add tag filter", async () => {
		const d = await startWith([
			[FOLDERS, ["Projects"]],
			[TAGS, ["area/"]],
		]);
		expect((await d.list(FOLDERS.intro))?.addLabel).toBe(FOLDERS.add);
		expect((await d.list(TAGS.intro))?.addLabel).toBe(TAGS.add);
	});

	// ── Location folders ────────────────────────────────────────────

	it("[007 9.3] + on Location folders opens a picker offering the existing vault folders only", async () => {
		const d = await startWith([[FOLDERS, []]]);
		await d.listAdd(FOLDERS.intro);
		const items = await pickerItems(PICKER_PLACEHOLDERS.location, ["/", ...folders]);
		expect(items).toEqual(["/", ...folders].sort());
		await dismissPicker(d, PICKER_PLACEHOLDERS.location);
	});

	it("[007 9.4] a picked folder appears in the open tab at once and is saved", async () => {
		const d = await startWith([[FOLDERS, []]]);
		await addFolder(d, "Projects");
		await untilEntries(d, FOLDERS, ["Projects"]);
		await untilListSaved(d, FOLDERS, ["Projects"]);
	});

	it("[007 9.5] adding a listed folder again does not add it twice", async () => {
		const d = await startWith([[FOLDERS, ["Projects"]]]);
		await addFolder(d, "Projects");
		await d.until(() => d.modals(), (ms) => !ms.some((m) => m.input?.placeholder === PICKER_PLACEHOLDERS.location), "the folder picker to close after the pick");
		await expectUnchanged(FOLDERS, ["Projects"]);
	});

	it("[007 9.6] a second and third folder appear in saved order, each at once", async () => {
		const d = await startWith([[FOLDERS, ["Projects"]]]);
		await addFolder(d, "Areas");
		await untilEntries(d, FOLDERS, ["Projects", "Areas"]);
		await addFolder(d, "Inbox");
		await untilEntries(d, FOLDERS, ["Projects", "Areas", "Inbox"]);
		await untilListSaved(d, FOLDERS, ["Projects", "Areas", "Inbox"]);
	});

	it("[007 9.7] dragging the third entry to the top shows at once and after closing and reopening the tab", async () => {
		const d = await startWith([[FOLDERS, ["Projects", "Areas", "Inbox"]]]);
		const outcome = await d.dragListEntry(FOLDERS.intro, "Inbox", "Projects");
		logDrag("9.7", outcome);
		expect(outcome.ok, `drag failed: ${outcome.tried.join("; ")}`).toBe(true);
		const reordered = ["Inbox", "Projects", "Areas"];
		await untilEntries(d, FOLDERS, reordered);
		await untilListSaved(d, FOLDERS, reordered);
		await d.closeSettings();
		await d.openSettings();
		expect((await d.list(FOLDERS.intro))?.entries).toEqual(reordered);
	});

	it("[007 9.8] deleting the middle entry removes exactly it and keeps the order, at once", async () => {
		const d = await startWith([[FOLDERS, ["Projects", "Areas", "Inbox"]]]);
		await d.listEntryButton(FOLDERS.intro, "Areas", DELETE);
		await untilEntries(d, FOLDERS, ["Projects", "Inbox"]);
		await untilListSaved(d, FOLDERS, ["Projects", "Inbox"]);
	});

	it("[007 9.9] two quick deletes in a row each remove the entry clicked, not a neighbour", async () => {
		const d = await startWith([[FOLDERS, ["Projects", "Areas", "Inbox", "Templates"]]]);
		// No wait between the clicks: the second is located (fresh) and clicked while the first may still be saving.
		await d.listEntryButton(FOLDERS.intro, "Areas", DELETE);
		await d.listEntryButton(FOLDERS.intro, "Inbox", DELETE);
		await untilEntries(d, FOLDERS, ["Projects", "Templates"]);
		await untilListSaved(d, FOLDERS, ["Projects", "Templates"]);
	});

	it("[007 9.10] deleting the last entry shows the empty state again", async () => {
		const d = await startWith([[FOLDERS, ["Projects"]]]);
		await d.listEntryButton(FOLDERS.intro, "Projects", DELETE);
		expect(await untilEntries(d, FOLDERS, [])).toMatchObject({ empty: FOLDERS.empty });
		await untilListSaved(d, FOLDERS, []);
	});

	it("[007 9.11] dragging the only entry has no effect; the entry stays", async () => {
		const d = await startWith([[FOLDERS, ["Projects"]]]);
		const outcome = await dragInPlace(d, FOLDERS, "Projects");
		logDrag("9.11", outcome);
		expect(outcome.ok, `drag in place failed: ${outcome.tried.join("; ")}`).toBe(true);
		await expectUnchanged(FOLDERS, ["Projects"]);
	});

	// ── Tag filters ─────────────────────────────────────────────────

	it("[007 9.12] + on Tag filters opens the Add tag filter prompt with placeholder topic/ and Add / Cancel", async () => {
		const d = await startWith([[TAGS, []]]);
		const prompt = await openTagPrompt(d);
		expect(prompt.input?.placeholder).toBe(PROMPT.placeholder);
		expect(prompt.buttons).toEqual(expect.arrayContaining([PROMPT.add, PROMPT.cancel]));
		const region = await d.eval<ActionPoint | null>(selectorPointSnippet(".modal-container .modal:not(.mod-settings)"));
		if (region === null) throw new Error("Cannot find the tag-filter prompt for its review shot");
		await d.reviewShot("9.12", "tag-filter-prompt", { region });
		await d.clickModalButton(PROMPT.cancel, PROMPT.title);
		await untilPromptClosed(d);
	});

	it("[007 9.13] Add with an empty input shows 'Enter a value.', keeps the prompt open and adds nothing", async () => {
		const d = await startWith([[TAGS, []]]);
		await openTagPrompt(d);
		await d.clickModalButton(PROMPT.add, PROMPT.title);
		await untilHint(d, PROMPT.emptyHint);
		await expectUnchanged(TAGS, []);
		expect(tagPrompt(await d.modals()), "the prompt stays open").toBeDefined();
	});

	it("[007 9.14] Add with topic/ lists it in the open tab at once and saves it", async () => {
		const d = await startWith([[TAGS, []]]);
		await openTagPrompt(d);
		await submitTag(d, "topic/");
		await untilPromptClosed(d);
		await untilEntries(d, TAGS, ["topic/"]);
		await untilListSaved(d, TAGS, ["topic/"]);
	});

	it("[007 9.15] a listed tag, also with spaces around it, shows 'Already in the list.' and adds nothing", async () => {
		const d = await startWith([[TAGS, ["topic/"]]]);
		await openTagPrompt(d);
		await submitTag(d, "topic/");
		await untilHint(d, PROMPT.duplicateHint);
		// Typing hides the hint, so the second hint is the answer to the second Add.
		await submitTag(d, "  topic/  ");
		await untilHint(d, PROMPT.duplicateHint);
		await expectUnchanged(TAGS, ["topic/"]);
	});

	it("[007 9.16] '  work/  ' is saved trimmed as work/", async () => {
		const d = await startWith([[TAGS, []]]);
		await openTagPrompt(d);
		await submitTag(d, "  work/  ");
		await untilPromptClosed(d);
		await untilEntries(d, TAGS, ["work/"]);
		await untilListSaved(d, TAGS, ["work/"]);
	});

	it("[007 9.17] Cancel closes the prompt and leaves the list unchanged", async () => {
		const d = await startWith([[TAGS, ["topic/"]]]);
		await openTagPrompt(d);
		await d.clickModalButton(PROMPT.cancel, PROMPT.title);
		await untilPromptClosed(d);
		await expectUnchanged(TAGS, ["topic/"]);
	});

	it("[007 9.18] tag filters reorder and delete with the same at-once redraw; empty state when empty", async () => {
		const d = await startWith([[TAGS, ["a/", "b/", "c/"]]]);
		const outcome = await d.dragListEntry(TAGS.intro, "c/", "a/");
		logDrag("9.18", outcome);
		expect(outcome.ok, `drag failed: ${outcome.tried.join("; ")}`).toBe(true);
		await untilEntries(d, TAGS, ["c/", "a/", "b/"]);
		await untilListSaved(d, TAGS, ["c/", "a/", "b/"]);
		await d.listEntryButton(TAGS.intro, "a/", DELETE);
		await untilEntries(d, TAGS, ["c/", "b/"]);
		await d.listEntryButton(TAGS.intro, "c/", DELETE);
		await untilEntries(d, TAGS, ["b/"]);
		await d.listEntryButton(TAGS.intro, "b/", DELETE);
		expect(await untilEntries(d, TAGS, [])).toMatchObject({ empty: TAGS.empty });
		await untilListSaved(d, TAGS, []);
	});

	// ── The lists in the Suggestions editor ─────────────────────────

	/** Closes the settings, opens the editor on the seeded doc and reads what both pickers of the worthy card offer. */
	const editorPickers = async (expected: { locations: string[]; tags: string[] }): Promise<{ locations: string[]; tags: string[] }> => {
		const d = s.driver;
		if ((await d.settingsState()).open) await d.closeSettings();
		await openSuggestionsEditor(s, SUGGESTIONS_MD, WORTHY_CARD);
		await clickCardButton(d, WORTHY_CARD, "Location");
		const locations = await pickerItems(PICKER_PLACEHOLDERS.location, expected.locations);
		await dismissPicker(d, PICKER_PLACEHOLDERS.location);
		await clickCardButton(d, WORTHY_CARD, ADD_TAG);
		const tags = await pickerItems(PICKER_PLACEHOLDERS.tag, expected.tags);
		await dismissPicker(d, PICKER_PLACEHOLDERS.tag);
		return { locations, tags };
	};

	it("[007 9.20] the Suggestions editor's location and tag pickers are limited to the list entries", async () => {
		await useList(s, FOLDERS, ["Projects"]);
		await useList(s, TAGS, ["area/"]);
		const expected = { locations: foldersUnder(folders, ["Projects"]), tags: seededTags(files).filter((t) => t.startsWith("#area/")) };
		expect(expected.locations, "the seed has a nested folder under the entry").toEqual(["Projects", "Projects/Birdhouse"]);
		expect(expected.tags.length, "the seed has a tag under the entry").toBeGreaterThan(0);
		const offered = await editorPickers(expected);
		expect(offered, `pickers offered ${JSON.stringify(offered)}, expected ${JSON.stringify(expected)}`).toEqual(expected);
	});

	it("[007 9.20] with empty lists the Suggestions editor's pickers offer all folders and tags", async () => {
		await useList(s, FOLDERS, []);
		await useList(s, TAGS, []);
		// Parent tags included (#area for #area/garden): owner decision after the third host run.
		const expected = { locations: ["/", ...folders].sort(), tags: withParentTags(seededTags(files)) };
		// Second host run: vitest folded both objects to "{ …(2) }"; the message shows them in full.
		const offered = await editorPickers(expected);
		expect(offered, `pickers offered ${JSON.stringify(offered)}, expected ${JSON.stringify(expected)}`).toEqual(expected);
	});
});
