/**
 * The stale-write guard walks (spec 009 T6.2, plan/phase-6.md "Walk checklist") in a real Obsidian.
 * Host only — skips where Obsidian is not installed (container, CI). One command gives the result:
 *
 *   npm run build && npm run test:obsidian -- test/obsidian-live/stale-write-guards.test.ts
 *
 * Why this file exists: the two KPIs of spec 009 — "0 user edits overwritten" and "0 needless
 * refusals" — hold in unit and integration tests on a fake vault. Whether they hold where notes are
 * really written (Obsidian's vault, its metadata cache, its dialogs, the Instruction Fixer leaf) is
 * what the owner's manual walk checked; these checks do that walk, on the invented vault of
 * guardWalkSeed.ts and — walk E, optional — on a real Tomo-built set.
 *
 *   A  no edit: every action applies, the run log says `refused: 0`.
 *   B  one edit per guarded kind (through `app.vault`, as an edit in Obsidian): each edited action is
 *      refused, the user's text is still on disk, the rest applies; summary, notice, status bar and
 *      run log name note and kind and carry no text or value.
 *   D  (same Obsidian as B) the Instruction Fixer: current text beside Tomo's proposal, Apply anyway,
 *      a note that changed again, Drop, Drop-only refusals, then the set once more.
 *   C  a target note renamed: a plain failure, nothing written at the old path.
 *   E  HASHI_LIVE_SET=<folder>: walk A on a copy of that folder. The folder is laid out like the
 *      vault it comes from — e.g. `100 Inbox/<stamp>_instructions.json` with its `.md` peer, the
 *      rendered notes and inbox sources beside it, and every folder the set's actions target
 *      (`Atlas/…`, `Calendar/…`). `.obsidian/`, `.trash/`, `*.zip` and `*.sh` are left out; the
 *      folder itself is never changed. Every schema_version 5 `*_instructions.json` in it is run;
 *      a refusal is a "needless refusal" and fails the walk with action id, kind and guard field.
 *      Note text, values, note paths and failure reasons of that set are never printed.
 *
 * How a run is started and read: `plugin.executor.execute({ kind: "single-file" })` — what Hashi's
 * command does — in confirm mode, Execute clicked in the preview with real input; outcomes come from
 * the executor's summary state, the notes and the run log from disk, the dialog, notice, status bar
 * and Fixer cards from the DOM. The Fixer's buttons and the dialogs' are clicked with real input.
 *
 * Each walk leaves one row in `guard-walks.md` of the run's output folder (guardWalkReport.ts), to be
 * pasted into plan/phase-6.md T6.2. vitest's own result is the authority: the row says PASS only
 * when the walk's assertions held and Obsidian logged no error meanwhile.
 *
 * Independence: A, C and E each get their own Obsidian. B and D share one on purpose (D decides what
 * B refused) and run in order; a D check says so when B did not get that far. Titles carry no
 * `[007 …]` prefix: these checks prove no spec 007 row.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { refusalReason, type GuardedKind } from "../../src/actions/guards/refusal";
import type { Action, InstructionSet } from "../../src/schema/types";
import { CHANGED_AGAIN_TEXT, DROPPED_TEXT } from "../../src/ui/instruction-fixer/refusalPanel";
import { unexpectedEntries } from "./checkHooks";
import type { Driver } from "./driver";
import {
	executorIndicatorSnippet,
	fixerButtonPointSnippet,
	fixerStateSnippet,
	frontmatterSnippet,
	indexedSnippet,
	modifyNoteSnippet,
	openFixerSnippet,
	releaseFinishedRunSnippet,
	renameNoteSnippet,
	runStateSnippet,
	startRunSnippet,
	uncachedSnippet,
	type ExecutorIndicator,
	type FixerButtonPoint,
	type FixerCard,
	type FixerState,
	type RunRecord,
	type RunSnapshot,
	type StartResult,
} from "./guardWalkPage";
import {
	countOutcomes,
	failureNote,
	needlessRefusals,
	otherFailures,
	readLiveSet,
	recordWalk,
	walkLine,
	type LiveSet,
	type WalkReport,
} from "./guardWalkReport";
import {
	changeMissing,
	changePaths,
	classifyOutcome,
	GUARD_FRONTMATTER,
	GUARD_SENTINELS,
	GUARD_SET,
	guardWalkNotes,
	guardWalkSet,
	guardWalkVault,
	WALK_A_NOTICE,
	WALK_A_OUTCOMES,
	WALK_B_EDITS,
	WALK_B_NOTICE,
	WALK_B_OUTCOMES,
	WALK_C_OUTCOMES,
	WALK_C_RENAME,
	WALK_D,
	WALK_D_RERUN_OUTCOMES,
	walkVault,
	type WalkOutcome,
} from "./guardWalkSeed";
import { installCheckHooks, launch, liveConfig, type LiveSession } from "./harness";
import { clickAt } from "./input";
import type { ModalState } from "./page";
import { setPluginSettingSnippet } from "./pageActions";
import { obsidianVersionLine } from "./runLog";
import { freePort } from "./standins";

const skipNote = liveConfig.available ? "" : ` — skipped: ${liveConfig.skipReason ?? "Obsidian unavailable"}`;

/** The folder of a real Tomo-built set for walk E; unset = walk E skips. */
const LIVE_SET_DIR = process.env["HASHI_LIVE_SET"] ?? "";
const skipNoteE = !liveConfig.available ? skipNote : LIVE_SET_DIR === "" ? " — skipped: HASHI_LIVE_SET is not set" : "";

/** How long a whole run may take from Execute to the summary. */
const RUN_TIMEOUT_MS = 60_000;
/** Indexing a fresh vault and filling its metadata cache. */
const INDEX_TIMEOUT_MS = 45_000;
/** Obsidian shows a timed notice for a few seconds: the run-end notice is read right after the summary. */
const NOTICE_TIMEOUT_MS = 4_000;
/** Walk E runs every set of a real vault copy in one check. */
const LIVE_SET_TEST_TIMEOUT_MS = 600_000;

const NOTICE_START = "Hashi run complete";

// ── Disk ──────────────────────────────────────────────────────────────

/** The file's text on disk, null when it does not exist. */
async function disk(d: Driver, rel: string): Promise<string | null> {
	try {
		return await d.readDisk(rel);
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw err;
	}
}

const count = (text: string | null, part: string): number => (text === null ? 0 : text.split(part).length - 1);

/** Seeded note values, proposals and typed text found in `text` (must be none in anything Hashi reports). */
const leaked = (text: string): string[] => GUARD_SENTINELS.filter((s) => text.includes(s));

// ── Preparing a vault ─────────────────────────────────────────────────

/** Waits until Obsidian indexed `paths` and its metadata cache knows the notes among them. */
async function untilIndexed(d: Driver, paths: readonly string[]): Promise<void> {
	await d.until(() => d.eval<string[]>(indexedSnippet(paths)), (missing) => missing.length === 0, "Obsidian to index the vault's files", INDEX_TIMEOUT_MS);
	const notes = paths.filter((p) => /\.md$/i.test(p));
	await d.until(() => d.eval<string[]>(uncachedSnippet(notes)), (missing) => missing.length === 0, "the metadata cache to know every note", INDEX_TIMEOUT_MS);
}

/** The seeded vault ready for a run: indexed, and the guarded frontmatter value in the metadata cache. */
async function seededVaultReady(d: Driver): Promise<void> {
	await untilIndexed(d, [...Object.keys(guardWalkNotes()), GUARD_SET]);
	await untilFrontmatter(d, GUARD_FRONTMATTER.seeded);
}

async function untilFrontmatter(d: Driver, value: string): Promise<void> {
	const { path, property } = GUARD_FRONTMATTER;
	await d.until(() => d.eval<unknown>(frontmatterSnippet(path, property)), (v) => v === value, `the metadata cache to show ${property}: ${value} in ${path}`, INDEX_TIMEOUT_MS);
}

/** An edit as the user makes it in Obsidian (`app.vault.modify`); resolves once it is on disk. */
async function userEdits(d: Driver, path: string, content: string): Promise<void> {
	if (!(await d.eval<boolean>(modifyNoteSnippet(path, content)))) throw new Error(`${path} is not in the vault — cannot edit it`);
	await d.until(() => disk(d, path), (now) => now === content, `the edit of ${path} on disk`);
}

/** Every note walk B edits, with its content after the edit. */
function walkBContents(): Record<string, string> {
	const notes = guardWalkNotes();
	return Object.fromEntries(WALK_B_EDITS.map((e) => [e.path, e.edit(notes[e.path] ?? "")]));
}

// ── Running a set ─────────────────────────────────────────────────────

interface Run {
	summary: RunSnapshot;
	outcomes: Record<string, WalkOutcome>;
	/** The run-end notice, null when none was seen in time. */
	notice: string | null;
	/** The 橋 status-bar item right after the summary (its attention/error state lasts ~10 s). */
	indicator: ExecutorIndicator | null;
	/** The summary dialog. */
	dialog: ModalState;
	logPath: string;
	log: string;
	/** `refused: N` of the run log's frontmatter. */
	logRefused: number | null;
}

const isPreview = (m: ModalState): boolean => m.buttons.includes("Execute") && m.buttons.includes("Cancel");
const isSummary = (m: ModalState): boolean => m.buttons.includes("Close") && m.text.includes("✓");

const runState = (d: Driver): Promise<RunSnapshot> => d.eval<RunSnapshot>(runStateSnippet());

/** No run in flight and no finished run waiting: closes a summary left open, releases one whose dialog is gone. */
async function untilIdle(d: Driver): Promise<void> {
	if ((await d.modals()).some(isSummary)) await d.clickModalButton("Close");
	const released = await d.eval<string>(releaseFinishedRunSnippet());
	if (released === "released") console.warn("[guard-walks] a finished run had no dialog left — returned to idle before the next run");
	await d.until(() => runState(d), (st) => st.kind === "idle", "Hashi's executor to be idle");
}

/**
 * Runs one instruction set as the user does in confirm mode: start, Execute in the preview, wait for
 * the summary. The summary dialog stays open — the caller closes it (`closeSummary`) or leaves
 * through one of its buttons.
 */
async function runSet(d: Driver, setPath: string): Promise<Run> {
	await untilIdle(d);
	const started = await d.eval<StartResult>(startRunSnippet(setPath));
	if (started !== "started") throw new Error(`Hashi's executor did not start (${started}): app.plugins.plugins["miyo-tomo-hashi"].executor`);

	const gate = await d.until(() => runState(d), (st) => st.kind === "previewing" || st.kind === "validation-failed" || st.kind === "summary", `the preview of ${setPath}`, 20_000);
	if (gate.kind === "validation-failed") throw new Error(`Hashi's validator refused ${setPath}: ${gate.failures.join("; ")}`);
	if (gate.kind === "previewing") {
		await d.until(() => d.modals(), (ms) => ms.some(isPreview), "the execution preview with its Execute button");
		await d.clickModalButton("Execute");
	}

	const summary = await d.until(() => runState(d), (st) => st.kind === "summary", "the run to end in its summary", RUN_TIMEOUT_MS);
	// Timed things first: the notice, then the status-bar state.
	const notice = await d
		.until(() => d.notices(), (n) => n.notices.some((x) => x.text.startsWith(NOTICE_START)), "the run-end notice", NOTICE_TIMEOUT_MS)
		.then((n) => n.notices.find((x) => x.text.startsWith(NOTICE_START))?.text ?? null)
		.catch(() => null);
	const indicator = await d.eval<ExecutorIndicator | null>(executorIndicatorSnippet());
	const dialogs = await d.until(() => d.modals(), (ms) => ms.some(isSummary), "the summary dialog");
	const dialog = dialogs.filter(isSummary).pop() as ModalState;

	if (summary.logFilePath === null) throw new Error("the summary names no run log (run log retention must be \"always\")");
	const log = await d.until(() => disk(d, summary.logFilePath ?? ""), (text) => text !== null, `the run log ${summary.logFilePath} on disk`);
	const refused = /^refused: (\d+)$/m.exec(log ?? "");
	return {
		summary,
		outcomes: Object.fromEntries(summary.records.map((r) => [r.id, classifyOutcome(r.outcome)])),
		notice,
		indicator,
		dialog,
		logPath: summary.logFilePath,
		log: log ?? "",
		logRefused: refused?.[1] === undefined ? null : Number(refused[1]),
	};
}

async function closeSummary(d: Driver): Promise<void> {
	await d.clickModalButton("Close");
	await d.until(() => runState(d), (st) => st.kind === "idle", "the executor idle after closing the summary");
}

const recordOf = (run: Run, id: string): RunRecord => {
	const record = run.summary.records.find((r) => r.id === id);
	if (record === undefined) throw new Error(`the run has no record for ${id}`);
	return record;
};

/** The set file on disk once its flags satisfy `accept` (they are written with the run's end). */
function untilSet(d: Driver, accept: (byId: Map<string, Action>) => boolean, what: string): Promise<InstructionSet> {
	return d.untilJson<InstructionSet>(GUARD_SET, (set) => accept(new Map(set.actions.map((a) => [a.id, a]))), what);
}

const flagged = (set: InstructionSet, flag: "applied" | "dropped"): string[] => set.actions.filter((a) => a[flag] === true).map((a) => a.id).sort();

/** Null when `action`'s change is in the vault exactly once; else what is wrong (guardWalkSeed `changeMissing`, on disk). */
async function missingOnDisk(d: Driver, action: Action): Promise<string | null> {
	const contents = new Map<string, string | null>();
	for (const path of changePaths(action)) contents.set(path, await disk(d, path));
	return changeMissing(action, (path) => contents.get(path) ?? null);
}

/** The buttons a summary must and must not offer (other buttons are not this walk's business). */
function expectButtons(dialog: ModalState, offered: readonly string[], absent: readonly string[]): void {
	for (const label of offered) expect(dialog.buttons, "summary buttons").toContain(label);
	for (const start of absent) expect(dialog.buttons.filter((b) => b.startsWith(start)), `no "${start}…" button`).toEqual([]);
}

/** The first line of `content` that starts with `marker` — what a refusal panel shows as the current text. */
const lineOf = (content: string, marker: string): string => content.split("\n").find((line) => line.startsWith(marker)) ?? "";

// ── The Instruction Fixer ─────────────────────────────────────────────

const cardOf = (state: FixerState, id: string): FixerCard => {
	const card = state.cards.find((c) => c.id === id);
	if (card === undefined) throw new Error(`the Instruction Fixer shows no card ${id} (cards: ${state.cards.map((c) => c.id).join(", ") || "none"})`);
	return card;
};

const currentPane = (card: FixerCard) => card.panes.find((p) => p.title === "Current in note");
const proposalPane = (card: FixerCard) => card.panes.find((p) => p.title === "Tomo proposes");

/** The Fixer on the seeded set, once `accept` holds for its cards. */
function untilFixer(d: Driver, accept: (state: FixerState) => boolean, what: string, timeoutMs = 20_000): Promise<FixerState> {
	return d.until(() => d.eval<FixerState>(fixerStateSnippet()), (st) => st.open && st.docPath === GUARD_SET && st.cards.length > 0 && accept(st), what, timeoutMs);
}

/** Opens the Fixer on the seeded set when a check finds it closed (walk B leaves it open through the summary's button). */
async function fixerOpen(d: Driver): Promise<void> {
	await untilIdle(d);
	const state = await d.eval<FixerState>(fixerStateSnippet());
	if (!state.open || state.docPath !== GUARD_SET) await d.eval(openFixerSnippet(GUARD_SET));
	await untilFixer(d, () => true, "the Instruction Fixer on the seeded set");
}

/** The card shows the note's current text (not "Reading the note…"), so Apply anyway can be pressed. */
const hasRead = (state: FixerState, id: string): boolean => {
	const card = state.cards.find((c) => c.id === id);
	const pane = card === undefined ? undefined : currentPane(card);
	return pane !== undefined && !pane.placeholder;
};

/** A real click on a decision button of a card. */
async function clickDecision(d: Driver, actionId: string, label: "Apply anyway" | "Drop"): Promise<void> {
	const point = await d.until(
		() => d.eval<FixerButtonPoint | null>(fixerButtonPointSnippet(actionId, label)),
		(p) => p !== null && !p.disabled && p.hits !== false,
		`an enabled, reachable "${label}" button on card ${actionId}`,
	);
	await clickAt(d.main, point as FixerButtonPoint);
}

/** Apply anyway on a card, then Confirm in the dialog it opens. */
async function applyAnyway(d: Driver, actionId: string): Promise<void> {
	await clickDecision(d, actionId, "Apply anyway");
	const dialog = await d.untilModal("Apply anyway");
	expect(dialog.buttons).toContain("Confirm");
	await d.clickModalButton("Confirm", "Apply anyway");
}

// ── Result rows ───────────────────────────────────────────────────────

type Notes = Pick<WalkReport, "counts" | "notes">;

/**
 * Runs a walk's body and leaves its row in guard-walks.md: PASS only when the body held and Obsidian
 * logged no error meanwhile (the per-check hooks fail the check for the same console entries).
 */
async function walk(s: LiveSession, id: string, what: string, body: (report: Notes) => Promise<void>): Promise<void> {
	const report: WalkReport = { walk: id, what, pass: false, notes: [] };
	const mark = s.console.mark();
	try {
		await body(report);
		await s.console.collect();
		const errors = unexpectedEntries(s.console.since(mark));
		if (errors.length > 0) throw new Error(`${errors.length} console error(s) in Obsidian during the walk (see run.log)`);
		report.pass = true;
	} catch (error) {
		report.notes.unshift(failureNote(error));
		throw error;
	} finally {
		try {
			const file = await recordWalk(s.outputDir, report, obsidianVersionLine(s.appVersion));
			console.log(`[guard-walks] ${walkLine(report)}\n[guard-walks] result file: ${file}`);
		} catch (error) {
			console.warn(`[guard-walks] the result row of walk ${id} could not be written: ${failureNote(error)}`);
		}
	}
}

const seededLaunch = async (label: string): Promise<LiveSession> => launch({ label, files: guardWalkVault({ bridge: await freePort() }) });

// ══ Walk A ════════════════════════════════════════════════════════════

describe.skipIf(!liveConfig.available)(`009 guard walk A: no edits${skipNote}`, () => {
	let s: LiveSession;

	beforeAll(async () => {
		s = await seededLaunch("guard-walk-a");
	});

	afterAll(async () => {
		await s?.close();
	});

	installCheckHooks(() => s);

	it("walk A: with no note edited every action applies and nothing is refused (0 needless refusals)", async () => {
		await walk(s, "A", "no edits", async (report) => {
			const d = s.driver;
			await seededVaultReady(d);

			const run = await runSet(d, GUARD_SET);
			report.counts = countOutcomes(Object.values(run.outcomes));
			report.notes.push(`run log refused: ${String(run.logRefused)}`);

			expect(run.outcomes).toEqual(WALK_A_OUTCOMES);
			expect(run.summary.records.filter((r) => r.outcome?.refusal !== null && r.outcome?.refusal !== undefined)).toEqual([]);
			expect(run.logRefused).toBe(0);

			// The summary: no ⚠, nothing to decide, nothing to fix.
			expect(run.dialog.text).not.toContain("⚠");
			expectButtons(run.dialog, ["Close"], ["Open instruction fixer", "View errors"]);
			expect(run.notice).toBe(WALK_A_NOTICE);
			expect(run.indicator?.classes ?? []).not.toContain("is-attention");
			expect(run.indicator?.classes ?? []).not.toContain("is-error");

			// Every change is in the vault, and the set says so.
			const set = await untilSet(d, (byId) => [...byId.values()].every((a) => a.applied === true), "every action of the set flagged applied");
			expect(flagged(set, "applied")).toEqual(Object.keys(WALK_A_OUTCOMES).sort());
			const missing: string[] = [];
			for (const action of guardWalkSet().actions) {
				const problem = await missingOnDisk(d, action);
				if (problem !== null) missing.push(problem);
			}
			expect(missing).toEqual([]);

			// No note text or value in what Hashi reports.
			expect(leaked(run.log), "run log").toEqual([]);
			expect(leaked(run.notice ?? ""), "notice").toEqual([]);
			expect(leaked(run.dialog.text), "summary").toEqual([]);

			await closeSummary(d);
		});
	});
});

// ══ Walks B and D ═════════════════════════════════════════════════════

describe.skipIf(!liveConfig.available)(`009 guard walks B and D: user edits, then the Instruction Fixer${skipNote}`, () => {
	let s: LiveSession;
	/** Walk B reached its summary: there are refusals for walk D to decide. */
	let refusalsWaiting = false;
	/** The Seed list note after walk D changed it again (D.3), else as walk B left it. */
	let seedList = walkBContents()[WALK_D.changedAgain.path] ?? "";

	beforeAll(async () => {
		s = await seededLaunch("guard-walk-b-d");
	});

	afterAll(async () => {
		await s?.close();
	});

	installCheckHooks(() => s);

	const needsWalkB = (): void => {
		if (!refusalsWaiting) throw new Error("walk B did not reach its summary in this Obsidian — walk D has no refusal to decide");
	};

	/** What every note walk B edited must still hold: the user's version, except where walk D changed it on purpose. */
	const userContents = (except: readonly string[] = []): Record<string, string> => {
		const contents: Record<string, string> = { ...walkBContents(), [WALK_D.changedAgain.path]: seedList };
		for (const path of except) delete contents[path];
		return contents;
	};

	async function expectUserTextKept(d: Driver, except: readonly string[] = []): Promise<void> {
		for (const [path, content] of Object.entries(userContents(except))) expect(await disk(d, path), `${path} must hold the user's text`).toBe(content);
	}

	it("walk B: one edit per guarded kind is refused, the user's text stays on disk, the rest applies (0 user edits overwritten)", async () => {
		await walk(s, "B", "one edit per guarded kind", async (report) => {
			const d = s.driver;
			await seededVaultReady(d);

			// The user edits seven notes after Tomo read them.
			for (const [path, content] of Object.entries(walkBContents())) await userEdits(d, path, content);
			await untilFrontmatter(d, GUARD_FRONTMATTER.edited);

			const run = await runSet(d, GUARD_SET);
			refusalsWaiting = true;
			report.counts = countOutcomes(Object.values(run.outcomes));
			report.notes.push(`run log refused: ${String(run.logRefused)}`);

			// Each edited action is refused, with the fixed reason naming kind, field and note.
			expect(run.outcomes).toEqual(WALK_B_OUTCOMES);
			for (const edit of WALK_B_EDITS) {
				expect(recordOf(run, edit.actionId).outcome, `${edit.actionId} ${edit.kind}`).toEqual({
					kind: "failed",
					reason: refusalReason(edit.kind as GuardedKind, edit.field as never, edit.path),
					refusal: { field: edit.field, path: edit.path },
				});
			}

			// The user's text is unchanged on disk; the unedited actions applied.
			await expectUserTextKept(d);
			for (const edit of WALK_B_EDITS) {
				const now = (await disk(d, edit.path)) ?? "";
				for (const text of edit.userTexts) expect(now, `${edit.path} keeps what the user typed`).toContain(text);
			}
			const set = await untilSet(d, (byId) => byId.get("I01")?.applied === true && byId.get("I02")?.applied === true, "the two applied actions flagged in the set");
			expect(flagged(set, "applied")).toEqual(["I01", "I02"]);
			for (const action of guardWalkSet().actions) {
				if (WALK_B_OUTCOMES[action.id] === "applied") expect(await missingOnDisk(d, action)).toBeNull();
			}
			expect(await disk(d, WALK_D.dropDependentSource), "the source whose deletion waits is kept").not.toBeNull();

			// Run log, notice, status bar, summary.
			expect(run.logRefused).toBe(7);
			for (const edit of WALK_B_EDITS) expect(run.log).toContain(refusalReason(edit.kind as GuardedKind, edit.field as never, edit.path));
			expect(run.notice).toBe(WALK_B_NOTICE);
			expect(run.indicator?.classes ?? [], "the 橋 item within its ~10 s attention window").toContain("is-attention");
			expect(run.indicator?.label).toBe("Hashi: 7 changes need a decision");
			expect(run.dialog.text).toContain("⚠ 7");
			expect(run.dialog.text).toContain("7 changes were refused");
			for (const edit of WALK_B_EDITS) expect(run.dialog.text).toContain(`${edit.actionId} ${edit.kind} — ${edit.path} · ${edit.field}`);
			expectButtons(run.dialog, ["Open instruction fixer (7 refused)", "Close"], ["View errors"]);

			// None of it carries note text or a value.
			expect(leaked(run.log), "run log").toEqual([]);
			expect(leaked(run.notice ?? ""), "notice").toEqual([]);
			expect(leaked(run.dialog.text), "summary").toEqual([]);
			expect(leaked(run.indicator?.label ?? ""), "status bar").toEqual([]);

			// On to walk D, the way the summary offers it.
			await d.clickModalButton("Open instruction fixer (7 refused)");
			await untilFixer(d, (st) => st.cards.length === guardWalkSet().actions.length, "the Instruction Fixer opened from the summary, one card per action");
			await d.until(() => runState(d), (st) => st.kind === "idle", "the executor idle after leaving the summary");
		});
	});

	it("walk D.1: a refused card shows the note's current text beside Tomo's proposal; frontmatter and absent-marker refusals offer Drop only", async () => {
		await walk(s, "D.1", "Fixer cards of the refused changes", async (report) => {
			needsWalkB();
			const d = s.driver;
			await fixerOpen(d);
			const showsText = (id: string): boolean => !(WALK_D.dropOnly as readonly string[]).includes(id) || (WALK_D.dropOnlyWithCurrentText as readonly string[]).includes(id);
			const reads = WALK_B_EDITS.map((e) => e.actionId).filter(showsText);
			const state = await untilFixer(d, (st) => reads.every((id) => hasRead(st, id)), "every refused card to show the note's current text");

			for (const edit of WALK_B_EDITS) {
				expect(cardOf(state, edit.actionId), `${edit.actionId} ${edit.kind}`).toMatchObject({ section: "Needs repair", badge: "refused", tag: "needs your decision", readOnly: false });
			}

			// Current in note | Tomo proposes, with Apply anyway and Drop.
			const card = cardOf(state, WALK_D.applyAnyway);
			expect(card.panes.map((p) => p.title)).toEqual(["Current in note", "Tomo proposes"]);
			expect(currentPane(card)?.text).toBe(lineOf(walkBContents()[WALK_D.applied.path] ?? "", "up::"));
			expect(currentPane(card)?.text).toContain("Shed plans");
			expect(proposalPane(card)?.text).toBe(WALK_D.applied.text);
			for (const id of [WALK_D.applyAnyway, WALK_D.changedAgain.actionId, WALK_D.drop, "I05", "I09"]) {
				expect(cardOf(state, id).buttons, id).toEqual([{ label: "Apply anyway", disabled: false }, { label: "Drop", disabled: false }]);
			}

			// Drop only: nothing could be applied "anyway" there.
			for (const id of WALK_D.dropOnly) {
				const dropOnly = cardOf(state, id);
				expect(dropOnly.buttons, id).toEqual([{ label: "Drop", disabled: false }]);
				expect(currentPane(dropOnly) !== undefined, `${id} shows the note's current text`).toBe(showsText(id));
			}
			for (const id of WALK_D.dropOnlyWithCurrentText) {
				const edit = WALK_B_EDITS.find((e) => e.actionId === id);
				expect(currentPane(cardOf(state, id))?.text, id).toBe(edit?.userTexts[0]);
			}

			report.notes.push(`${WALK_B_EDITS.length} refused cards; Drop only on ${WALK_D.dropOnly.join(", ")}`);
		});
	});

	it("walk D.2: Apply anyway, confirmed, writes only that change", async () => {
		await walk(s, "D.2", "Apply anyway", async (report) => {
			needsWalkB();
			const d = s.driver;
			await fixerOpen(d);
			await untilFixer(d, (st) => hasRead(st, WALK_D.applyAnyway), `card ${WALK_D.applyAnyway} to show the note's current text`);

			await applyAnyway(d, WALK_D.applyAnyway);

			const { path, text } = WALK_D.applied;
			const written = await d.until(() => disk(d, path), (now) => now !== null && now.includes(text), `Tomo's line in ${path}`, 20_000);
			expect(count(written, text)).toBe(1);
			expect(written).not.toContain("Shed plans");

			// Only that change: every other note still holds the user's text, and only I07 became applied.
			await expectUserTextKept(d, [path]);
			const set = await untilSet(d, (byId) => byId.get(WALK_D.applyAnyway)?.applied === true, `${WALK_D.applyAnyway} flagged applied`);
			expect(flagged(set, "applied")).toEqual(["I01", "I02", WALK_D.applyAnyway].sort());
			expect(flagged(set, "dropped")).toEqual([]);
			const state = await untilFixer(d, (st) => st.cards.some((c) => c.id === WALK_D.applyAnyway && c.section === "Applied"), `card ${WALK_D.applyAnyway} listed under Applied`);
			expect(cardOf(state, WALK_D.applyAnyway).buttons).toEqual([]);

			report.notes.push(`${WALK_D.applyAnyway} applied; the other edited notes unchanged`);
		});
	});

	it("walk D.3: when the note changed again after the panel showed it, Apply anyway writes nothing", async () => {
		await walk(s, "D.3", "note changed again", async (report) => {
			needsWalkB();
			const d = s.driver;
			const { actionId, path, edit, userTexts } = WALK_D.changedAgain;
			await fixerOpen(d);
			await untilFixer(d, (st) => hasRead(st, actionId), `card ${actionId} to show the note's current text`);
			const before = await d.readJson<InstructionSet>(GUARD_SET);

			// The user edits the note again; the panel still shows the earlier text.
			const again = edit(seedList);
			await userEdits(d, path, again);
			seedList = again;

			await applyAnyway(d, actionId);

			const state = await untilFixer(d, (st) => st.cards.some((c) => c.id === actionId && c.status !== null), `card ${actionId} to say what happened`);
			expect(cardOf(state, actionId).status).toBe(CHANGED_AGAIN_TEXT);
			expect(await disk(d, path)).toBe(again);
			for (const text of userTexts) expect(again).toContain(text);
			await expectUserTextKept(d, [WALK_D.applied.path]);
			// Nothing written: not the note, and no new expectation in the set either.
			expect(await d.readJson<InstructionSet>(GUARD_SET)).toEqual(before);

			report.notes.push(`${actionId}: "${CHANGED_AGAIN_TEXT}"`);
		});
	});

	it("walk D.4: Drop turns the card muted and marks the change as dropped", async () => {
		await walk(s, "D.4", "Drop", async (report) => {
			needsWalkB();
			const d = s.driver;
			await fixerOpen(d);
			await untilFixer(d, (st) => st.cards.some((c) => c.id === WALK_D.drop && c.buttons.some((b) => b.label === "Drop")), `card ${WALK_D.drop} with its Drop button`);

			await clickDecision(d, WALK_D.drop, "Drop");

			const state = await untilFixer(d, (st) => st.cards.some((c) => c.id === WALK_D.drop && c.section === "Dropped"), `card ${WALK_D.drop} listed under Dropped`);
			expect(cardOf(state, WALK_D.drop)).toMatchObject({ badge: "dropped", dropped: DROPPED_TEXT, readOnly: true, buttons: [], panes: [] });
			for (const id of WALK_D.dropDependents) expect(cardOf(state, id).skipped).toBe(`Skipped in every run: it depends on ${WALK_D.drop}, which you dropped.`);
			const set = await untilSet(d, (byId) => byId.get(WALK_D.drop)?.dropped === true, `${WALK_D.drop} flagged dropped`);
			expect(flagged(set, "dropped")).toEqual([WALK_D.drop]);
			await expectUserTextKept(d, [WALK_D.applied.path]);

			report.notes.push(`${WALK_D.drop} dropped; ${WALK_D.dropDependents.join(", ")} withheld`);
		});
	});

	it("walk D.5: applying the set again enters nothing twice, does not try the dropped change and skips its dependents", async () => {
		await walk(s, "D.5", "the set applied again", async (report) => {
			needsWalkB();
			const d = s.driver;
			const before = await d.readJson<InstructionSet>(GUARD_SET);
			expect(flagged(before, "dropped"), "walk D.4 dropped a change").toEqual([WALK_D.drop]);
			expect(flagged(before, "applied"), "walk D.2 applied a change").toContain(WALK_D.applyAnyway);

			const run = await runSet(d, GUARD_SET);
			report.counts = countOutcomes(Object.values(run.outcomes));
			report.notes.push(`run log refused: ${String(run.logRefused)}`);

			// Applied and dropped actions are not attempted; the dropped one's dependent waits.
			expect(run.outcomes).toEqual(WALK_D_RERUN_OUTCOMES);
			expect(run.logRefused).toBe(5);
			expect(run.log).not.toContain(`| ${WALK_D.drop} |`);

			// Nothing entered twice; the user's notes as they were; the withheld deletion's source kept.
			for (const once of WALK_D.enteredOnce) expect(count(await disk(d, once.path), once.text), `${once.text} in ${once.path}`).toBe(1);
			await expectUserTextKept(d, [WALK_D.applied.path]);
			expect(await disk(d, WALK_D.dropDependentSource)).not.toBeNull();
			const after = await d.readJson<InstructionSet>(GUARD_SET);
			expect(flagged(after, "applied")).toEqual(flagged(before, "applied"));
			expect(flagged(after, "dropped")).toEqual([WALK_D.drop]);

			expectButtons(run.dialog, ["Open instruction fixer (5 refused)", "Close"], ["View errors"]);
			expect(leaked(run.log), "run log").toEqual([]);
			expect(leaked(run.notice ?? ""), "notice").toEqual([]);
			expect(leaked(run.dialog.text), "summary").toEqual([]);
			// Every run log of this vault, the single-action log of Apply anyway included.
			for (const file of await d.eval<string[]>(`app.vault.getFiles().map((f) => f.path).filter((p) => p.includes("tomo-hashi-run-log"))`)) {
				expect(leaked((await disk(d, file)) ?? ""), file).toEqual([]);
			}

			await closeSummary(d);
		});
	});
});

// ══ Walk C ════════════════════════════════════════════════════════════

describe.skipIf(!liveConfig.available)(`009 guard walk C: a target note renamed${skipNote}`, () => {
	let s: LiveSession;

	beforeAll(async () => {
		s = await seededLaunch("guard-walk-c");
	});

	afterAll(async () => {
		await s?.close();
	});

	installCheckHooks(() => s);

	it("walk C: a renamed target is a plain failure, not a refusal, and nothing is written at the old path", async () => {
		await walk(s, "C", "one target note renamed", async (report) => {
			const d = s.driver;
			const { actionId, from, to, dependents, entry } = WALK_C_RENAME;
			await seededVaultReady(d);
			const moc = guardWalkNotes()[from] ?? "";

			// The user renames the MOC in Obsidian.
			if (!(await d.eval<boolean>(renameNoteSnippet(from, to)))) throw new Error(`${from} is not in the vault — cannot rename it`);
			await d.until(() => disk(d, to), (now) => now === moc, `${to} on disk after the rename`);
			await untilIndexed(d, [to]);

			const run = await runSet(d, GUARD_SET);
			report.counts = countOutcomes(Object.values(run.outcomes));
			report.notes.push(`${actionId} failed without a refusal marker; run log refused: ${String(run.logRefused)}`);

			expect(run.outcomes).toEqual(WALK_C_OUTCOMES);
			const failure = recordOf(run, actionId).outcome;
			expect(failure).toMatchObject({ kind: "failed", refusal: null });
			expect(failure?.reason ?? "").not.toContain("refused");
			for (const id of dependents) expect(run.outcomes[id]).toBe("skipped-dependency");
			expect(run.logRefused).toBe(0);

			// No overwrite, no file created at the old path, the renamed note untouched.
			expect(await disk(d, from), `${from} must not exist`).toBeNull();
			expect(await disk(d, to)).toBe(moc);
			expect(count(await disk(d, to), entry)).toBe(0);
			expect(await d.eval<string[]>(indexedSnippet([from]))).toEqual([from]);

			// A failure, not something to decide: no ⚠, no attention state.
			expect(run.dialog.text).not.toContain("⚠");
			expectButtons(run.dialog, ["View errors", "Open instruction fixer", "Close"], ["Open instruction fixer ("]);
			expect(run.indicator?.classes ?? []).toContain("is-error");
			expect(run.indicator?.classes ?? []).not.toContain("is-attention");
			expect(leaked(run.log), "run log").toEqual([]);

			await closeSummary(d);
		});
	});
});

// ══ Walk E (optional): a real Tomo-built set ══════════════════════════

describe.skipIf(!liveConfig.available || LIVE_SET_DIR === "")(`009 guard walk E: a real set, no edits${skipNoteE}`, () => {
	let s: LiveSession;
	let live: LiveSet;

	beforeAll(async () => {
		live = await readLiveSet(LIVE_SET_DIR);
		// Launched even without a v5 set, so the check itself can say so (and leave its row).
		s = await launch({ label: "guard-walk-e", files: walkVault(live.files, { bridge: await freePort() }, { tomoInboxFolder: live.sets[0]?.inbox ?? "" }) });
	});

	afterAll(async () => {
		await s?.close();
	});

	installCheckHooks(() => s);

	it(
		"walk E: an unedited real Tomo-built set applies without a single refusal",
		async () => {
			await walk(s, "E", "real set (HASHI_LIVE_SET), no edits", async (report) => {
				const d = s.driver;
				if (live.sets.length === 0) {
					const why = live.skipped.map((x) => x.why).join(", ") || "no *_instructions.json in the folder";
					throw new Error(`HASHI_LIVE_SET holds no schema_version 5 instruction set (${why}) — the guards cannot be walked on it`);
				}
				// A real vault may hold a note Obsidian never caches: say so and go on (a frontmatter edit read before
				// its note is cached would be refused, which the row then explains).
				await untilIndexed(d, Object.keys(live.files).filter((p) => /\.(md|json)$/i.test(p))).catch((error: unknown) => {
					report.notes.push(`ran although the vault was not fully indexed: ${failureNote(error)}`);
				});

				const outcomes: WalkOutcome[] = [];
				const refusals: string[] = [];
				const failures: string[] = [];
				for (const [index, set] of live.sets.entries()) {
					if (set.inbox !== live.sets[0]?.inbox) await d.eval(setPluginSettingSnippet("tomoInboxFolder", set.inbox));
					const run = await runSet(d, set.path);
					outcomes.push(...Object.values(run.outcomes));
					// By id, kind and guard field only: no path, no reason, no value.
					refusals.push(...needlessRefusals(run.summary.records).map((r) => `set ${index + 1}: ${r}`));
					failures.push(...otherFailures(run.summary.records).map((r) => `set ${index + 1}: ${r}`));
					await closeSummary(d);
				}

				report.counts = countOutcomes(outcomes);
				report.notes.push(`${live.sets.length} v5 set(s), ${outcomes.length} open action(s)`);
				if (live.skipped.length > 0) report.notes.push(`${live.skipped.length} set file(s) not run: ${[...new Set(live.skipped.map((x) => x.why))].join(", ")}`);
				if (failures.length > 0) report.notes.push(`failed without a refusal (reasons are in the vault's run log; rerun with HASHI_OBSIDIAN_KEEP=1): ${failures.join(", ")}`);

				if (outcomes.length === 0) throw new Error("the set(s) under HASHI_LIVE_SET have no open action (all applied or dropped) — copy a set Hashi has not run yet");
				if (refusals.length > 0) throw new Error(`needless refusal on an unedited set: ${refusals.join(", ")}`);
			});
		},
		LIVE_SET_TEST_TIMEOUT_MS,
	);
});
