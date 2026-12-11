/**
 * Live checks of value validation and the folder fields (spec 008 T3.3; spec 007
 * checklist rows 4.4 save on change, 5.1–5.7 inline messages, 5.8–5.12 folder
 * fields and their pickers). Host only — skips where Obsidian is not installed
 * (container, CI).
 *
 * Why this file exists: these rows type into Hashi's tab as a user does and read
 * the outcome three ways — the inline message at the row (ADR-11 fallback
 * element, page.ts `SettingRow.error`), the value saved in data.json on disk and
 * the value the loaded plugin holds in memory — and, for accepted values, the
 * value the tab shows after it was closed and opened again.
 *
 * Independence (PRD Rule 2), one launch on the standard seed for all rows:
 *   - every check reads its starting values when it starts (never the seed) and
 *     registers `keepSetting` before changing anything: once the check finished
 *     (after its failure evidence) the starting value is written back through
 *     the UI and awaited on disk, so no check sees another's values;
 *   - a check that needs a particular starting value (a non-empty folder to
 *     clear, a hooks directory other than the one it types) sets it itself;
 *   - every rejection check opens the settings fresh, so an inline message left
 *     by an earlier input cannot answer for this one.
 * The seed adds folders the pickers must offer (nested ones) and must not
 * (`.tomo-hashi/hooks`, `Projects/.cache`): Obsidian does not index hidden folders.
 *
 * Titles start `[007 x.y]` (ADR-6); the expected values are the checklist's
 * "Expected" column, the messages are checks.ts `INLINE_ERRORS`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoAfter } from "./checkHooks";
import { folderSuggestionProblems, INLINE_ERRORS, inlineMessageSettler, isHiddenPath, visibleFolders } from "./checks";
import type { Driver } from "./driver";
import { buildVault, type VaultFiles } from "./fixtures";
import { installCheckHooks, launch, liveConfig, type LiveSession } from "./harness";
import { settingsOutlineSnippet, type ControlState, type OutlineItem } from "./page";
import { freePort } from "./standins";
import { sleep } from "./wait";

/** Hidden and nested folders on top of the standard notes (5.10–5.12). */
const EXTRA: VaultFiles = {
	".tomo-hashi/hooks/README.md": "Hidden hooks folder of the live vault (none on purpose).\n",
	"Projects/.cache/state.md": "A hidden folder inside a visible one.\n",
	"Projects/Birdhouse/Plans.md": "# Plans\n",
};

/** The hidden hooks folder of 5.12 (also Hashi's default hooks directory). */
const HIDDEN_HOOKS = ".tomo-hashi/hooks";

/** How long a rejected value gets to (wrongly) reach data.json before "unchanged" is read. */
const UNCHANGED_SETTLE_MS = 1_000;

/** The folder rows and their settings keys. */
const INBOX = { row: "Tomo inbox folder", key: "tomoInboxFolder" } as const;
const HOOKS_DIR = { row: "Hooks directory", key: "hooksDir" } as const;
const TEMPLATE = { row: "Template folder", key: "suggestionsTemplateFolder" } as const;
const PORT = { row: "Port", key: "ideBridgePort" } as const;

interface Field {
	row: string;
	key: string;
}

const skipNote = liveConfig.available ? "" : ` — skipped: ${liveConfig.skipReason ?? "Obsidian unavailable"}`;

/** What a row's control shows for a saved value (number inputs hold text). */
const shown = (value: unknown): ControlState["value"] => (typeof value === "boolean" ? value : String(value));

/** Writes `value` into row `row` through the UI, by the row's control kind. */
async function writeThroughUi(d: Driver, row: string, value: unknown): Promise<void> {
	const kind = (await d.row(row))?.control.kind;
	if (kind === "toggle") await d.setToggle(row, value === true);
	else if (kind === "dropdown") await d.select(row, String(value));
	else if (value === "") await d.clear(row);
	else await d.type(row, String(value));
}

describe.skipIf(!liveConfig.available)(`007 value validation and folder fields${skipNote}`, () => {
	let s: LiveSession;
	let folders: string[];

	beforeAll(async () => {
		const files = buildVault("standard", { bridge: await freePort() }, EXTRA);
		folders = visibleFolders(files);
		s = await launch({ label: "settings-values", files });
	});

	afterAll(async () => {
		await s?.close();
	});

	installCheckHooks(() => s);

	/**
	 * Reads `field`'s saved value now and writes it back through the UI once the
	 * check finished (only when it changed). Call before changing anything.
	 */
	const keepSetting = async (field: Field): Promise<unknown> => {
		const start = (await s.driver.savedSetting(field.key)).memory;
		// Never restore "undefined" into the field: no value in memory means Hashi is not loaded.
		if (start === undefined) throw new Error(`Cannot keep "${field.row}": ${field.key} has no value in memory (Hashi not loaded?)`);
		undoAfter(s, `restoring "${field.row}" to ${JSON.stringify(start)}`, async () => {
			const d = s.driver;
			const now = await d.savedSetting(field.key);
			if (now.memory === start && now.disk === start) return;
			await d.openSettings();
			await writeThroughUi(d, field.row, start);
			await d.untilSaved(field.key, start);
			await d.closeSettings();
		});
		return start;
	};

	/** Sets `value` through the UI in the open tab and waits until it is saved. */
	const setSaved = async (field: Field, value: unknown): Promise<void> => {
		await writeThroughUi(s.driver, field.row, value);
		await s.driver.untilSaved(field.key, value);
	};

	/** Closes and reopens the tab and expects the row to show `value` (read back from the UI). */
	const expectShownAfterReopen = async (fields: readonly { row: string; value: unknown }[]): Promise<void> => {
		const d = s.driver;
		await d.closeSettings();
		await d.openSettings();
		for (const { row, value } of fields) expect((await d.row(row))?.control.value, `"${row}" after reopening the tab`).toBe(shown(value));
	};

	/**
	 * Opens the tab fresh, types `text` into `field`, and expects an inline message
	 * at that row (`message` exact, or a pattern) while the saved value — on disk
	 * and in memory — stays `start`.
	 */
	/**
	 * Types `text` into `field`, expects an inline message (`message`; undefined: any non-empty one,
	 * Obsidian's own wording) read once it settled, and the saved value still `start`.
	 */
	const expectRejected = async (field: Field, start: unknown, text: string, message?: string | RegExp): Promise<string> => {
		const d = s.driver;
		await d.openSettings();
		expect((await d.row(field.row))?.error ?? null, `no inline message at "${field.row}" before typing`).toBeNull();
		await d.type(field.row, text);
		const row = await d.untilRow(field.row, inlineMessageSettler(), `a settled inline message at "${field.row}" after typing ${JSON.stringify(text)}`);
		const shown = row.error?.text ?? "";
		if (typeof message === "string") expect(shown, `message for ${JSON.stringify(text)}`).toBe(message);
		else if (message !== undefined) expect(shown, `message for ${JSON.stringify(text)}`).toMatch(message);
		await sleep(UNCHANGED_SETTLE_MS);
		expect(await d.savedSetting(field.key), `"${field.row}" saved value after ${JSON.stringify(text)}`).toEqual({ disk: start, memory: start });
		await d.closeSettings();
		return shown;
	};

	/** Types `value` into `field`, expects no inline message, the value saved and shown after reopening. */
	const expectAccepted = async (field: Field, value: string): Promise<void> => {
		const d = s.driver;
		await d.openSettings();
		await setSaved(field, value);
		expect((await d.row(field.row))?.error ?? null, `inline message at "${field.row}" for ${JSON.stringify(value)}`).toBeNull();
		await expectShownAfterReopen([{ row: field.row, value }]);
	};

	/** Port checks need the bridge stopped, so Port is editable (seed: Enable off). */
	const expectPortEditable = async (): Promise<void> => {
		const d = s.driver;
		await d.openSettings();
		await d.untilSettingDesc("Status", "Stopped");
		expect((await d.row(PORT.row))?.control.disabled, "Port locked although the bridge is stopped").toBe(false);
		await d.closeSettings();
	};

	/**
	 * 5.9/5.11: a non-empty folder field cleared to empty is saved as empty, without a message.
	 * `keep: false` when the check already keeps the field (one restore per field and check).
	 */
	const expectClearSaved = async (field: Field, keep = true): Promise<void> => {
		const d = s.driver;
		if (keep) await keepSetting(field);
		await d.openSettings();
		await setSaved(field, "Inbox"); // its own non-empty starting value
		await d.clear(field.row);
		await d.untilSaved(field.key, "");
		expect((await d.row(field.row))?.error ?? null, `inline message at "${field.row}" after clearing`).toBeNull();
		await expectShownAfterReopen([{ row: field.row, value: "" }]);
	};

	/** Empties `field` (from its own non-empty value) without committing and waits for its folder picker. */
	const openPicker = async (field: Field): Promise<string[]> => {
		const d = s.driver;
		await setSaved(field, "Inbox");
		await d.clear(field.row, "none");
		const popup = await d.until(() => d.suggestions(), (p) => p !== null && p.items.length > 0, `the folder picker of "${field.row}"`);
		return popup?.items ?? [];
	};

	/** 5.10/5.11: the picker offers only existing, non-hidden folders; the picked one is saved (`keep` as above). */
	const expectPickSaved = async (field: Field, keep = true): Promise<void> => {
		const d = s.driver;
		if (keep) await keepSetting(field);
		await d.openSettings();
		const items = await openPicker(field);
		expect(folderSuggestionProblems(items, folders), `picker of "${field.row}": ${JSON.stringify(items)}`).toEqual([]);
		const choice = items.find((i) => i !== "/" && i !== "Inbox");
		if (choice === undefined) throw new Error(`The picker of "${field.row}" offers no folder besides "Inbox": ${JSON.stringify(items)}`);
		await d.pick(choice);
		await d.commit(field.row, "tab");
		await d.untilSaved(field.key, choice);
		await expectShownAfterReopen([{ row: field.row, value: choice }]);
	};

	// ── 4.4 Saved on change ────────────────────────────────────────────

	it("[007 4.4] a text, toggle, dropdown and folder change is each saved at once, with no save button", async () => {
		const d = s.driver;
		const text = { row: "Container component", key: "containerComponent" };
		const toggle = { row: "Debug logging", key: "debugLogging" };
		const dropdown = { row: "Execution mode", key: "executionMode" };
		const starts = [await keepSetting(text), await keepSetting(toggle), await keepSetting(dropdown), await keepSetting(INBOX)];
		await d.openSettings();

		const rows = (await d.eval<OutlineItem[]>(settingsOutlineSnippet())).filter((i) => i.kind === "row");
		expect(rows.length, "rows in Hashi's tab").toBeGreaterThan(0);
		const saveButtons: string[] = [];
		for (const { name } of rows) {
			for (const b of (await d.row(name))?.buttons ?? []) if (/\bsave\b/i.test(b.label)) saveButtons.push(`"${name}": ${b.label}`);
		}
		expect(saveButtons, "save buttons in Hashi's tab").toEqual([]);

		const options = (await d.row(dropdown.row))?.control.options?.map((o) => o.value) ?? [];
		const nextOption = options.find((o) => o !== starts[2]);
		if (nextOption === undefined) throw new Error(`"${dropdown.row}" offers no other option than ${JSON.stringify(starts[2])}: ${JSON.stringify(options)}`);
		const changes = [
			{ field: text, value: starts[0] === "live-4-4" ? "live-4-4b" : "live-4-4" },
			{ field: toggle, value: starts[1] !== true },
			{ field: dropdown, value: nextOption },
			{ field: INBOX, value: starts[3] === "Inbox" ? "Projects" : "Inbox" },
		];
		// Each change on its own: saved (disk + memory) before the next control is touched.
		for (const { field, value } of changes) await setSaved(field, value);
		await expectShownAfterReopen(changes.map(({ field, value }) => ({ row: field.row, value })));
	});

	// ── 5.1–5.7 Inline messages ────────────────────────────────────────

	it("[007 5.1] /abs in Tomo inbox folder: inline Invalid path (absolute path); saved value unchanged", async () => {
		const start = await keepSetting(INBOX);
		await expectRejected(INBOX, start, "/abs", INLINE_ERRORS.absolutePath);
	});

	it("[007 5.2] C:\\x in Hooks directory: inline Invalid path (Windows drive letter); saved value unchanged", async () => {
		const start = await keepSetting(HOOKS_DIR);
		await expectRejected(HOOKS_DIR, start, "C:\\x", INLINE_ERRORS.driveLetter);
	});

	it("[007 5.3] a/../b and a//b in Tomo inbox folder: inline Invalid path (traversal or empty segment); saved value unchanged", async () => {
		const start = await keepSetting(INBOX);
		for (const text of ["a/../b", "a//b"]) await expectRejected(INBOX, start, text, INLINE_ERRORS.traversal);
	});

	it("[007 5.4] an unsafe path in Template folder is accepted without a path check", async () => {
		await keepSetting(TEMPLATE);
		await expectAccepted(TEMPLATE, "a/../b");
	});

	it("[007 5.5] bridge stopped, 80 in Port: inline validation message; saved port unchanged", async () => {
		const start = await keepSetting(PORT);
		await expectPortEditable();
		const shown = await expectRejected(PORT, start, "80");
		console.log(`[obsidian-live] 5.5 message for "80": ${JSON.stringify(shown)}`);
	});

	it("[007 5.6] 23026 in Port: inline Port 23026 is reserved for Kado; saved port unchanged", async () => {
		const start = await keepSetting(PORT);
		await expectPortEditable();
		await expectRejected(PORT, start, "23026", INLINE_ERRORS.portKado);
	});

	it("[007 5.7] abc and 12.5 in Port: inline validation message; saved port unchanged", async () => {
		const start = await keepSetting(PORT);
		await expectPortEditable();
		for (const text of ["abc", "12.5"]) {
			const shown = await expectRejected(PORT, start, text);
			console.log(`[obsidian-live] 5.7 message for ${JSON.stringify(text)}: ${JSON.stringify(shown)}`);
		}
	});

	// ── 5.8–5.12 Folder fields ─────────────────────────────────────────

	it("[007 5.8] an existing folder typed into Tomo inbox folder is accepted and saved", async () => {
		const start = await keepSetting(INBOX);
		await expectAccepted(INBOX, start === "Inbox" ? "Projects/Birdhouse" : "Inbox");
	});

	it("[007 5.9] Tomo inbox folder cleared to empty is accepted and saved as empty, no message", async () => {
		await expectClearSaved(INBOX);
	});

	it("[007 5.10] the Tomo inbox folder picker offers only existing, non-hidden folders and saves the pick", async () => {
		await expectPickSaved(INBOX);
	});

	it("[007 5.11] Hooks directory and Template folder: clearing to empty and picking work like Tomo inbox folder", async () => {
		// Kept once, at the start: a second keepSetting would read the cleared value and restore that.
		for (const field of [HOOKS_DIR, TEMPLATE]) await keepSetting(field);
		for (const field of [HOOKS_DIR, TEMPLATE]) {
			await expectClearSaved(field, false);
			await s.driver.closeSettings();
			await expectPickSaved(field, false);
			await s.driver.closeSettings();
		}
	});

	it("[007 5.12] Hooks directory: .tomo-hashi/hooks is not in the picker, but typing it is accepted and saved", async () => {
		const d = s.driver;
		await keepSetting(HOOKS_DIR);
		await d.openSettings();
		const all = await openPicker(HOOKS_DIR);
		expect(all.filter(isHiddenPath), `hidden folders in the picker: ${JSON.stringify(all)}`).toEqual([]);
		// Narrowed to the hidden folder's name: still nothing hidden offered (the popup may close instead).
		await d.type(HOOKS_DIR.row, ".tomo", "none");
		await sleep(UNCHANGED_SETTLE_MS);
		const narrowed = (await d.suggestions())?.items ?? [];
		expect(narrowed.filter(isHiddenPath), `hidden folders offered for ".tomo": ${JSON.stringify(narrowed)}`).toEqual([]);
		await setSaved(HOOKS_DIR, HIDDEN_HOOKS);
		expect((await d.row(HOOKS_DIR.row))?.error ?? null, `inline message for ${HIDDEN_HOOKS}`).toBeNull();
		await expectShownAfterReopen([{ row: HOOKS_DIR.row, value: HIDDEN_HOOKS }]);
	});
});
