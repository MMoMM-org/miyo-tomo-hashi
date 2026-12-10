/**
 * Per-check hooks of the live harness (spec 008 T2.3, SDD ADR-7, PRD F3 AC4, F4 AC1). New — not in manabi.
 *
 * Why this file exists: every live check must (1) fail when Obsidian logged an
 * unexpected error while it ran, attributed to that check and its window, and
 * (2) leave failure evidence that shows the screen as the check left it. The
 * order is the whole point, so it lives here, unit-tested with fakes:
 *
 *   beforeEach: console.mark()
 *   afterEach:  attach new windows → await collect() → since(mark)
 *               → evidence (failed check OR unexpected console entries)
 *               → driver.resetUi() (notices, dialogs, settings)
 *               → await collect() → since(mark) again (errors raised while resetting)
 *               → fail on error/exception/log-error entries (warn = evidence only),
 *                 except the ones the check declared with `expectConsole`
 *
 * Reset-time errors (PRD F3 AC4 names "an error raised while closing settings")
 * and CDP events still in flight when the first slice was read belong to the
 * check that just ran — the next check re-marks, so nobody else would see them.
 * They are listed in the failure separately ("while resetting the UI"). When the
 * check already left evidence, that folder stands (it shows the screen before the
 * reset) and no second one is written; otherwise evidence is written after the
 * reset, with the full console slice — its screenshots show the reset screen.
 *
 * Deviation from the plan text ("onTestFailed → evidence"): in vitest 4.1.12
 * `onTestFailed` handlers run AFTER `afterEach` (@vitest/runner runTest), i.e.
 * after the settings were closed. The SDD gotcha asked to verify that order;
 * evidence is therefore written from `afterEach`, which sees the failed state
 * (`ctx.task.result.state === "fail"`) before it resets anything.
 */
import { afterEach as vitestAfterEach, beforeEach as vitestBeforeEach, onTestFinished as vitestOnTestFinished } from "vitest";
import type { ConsoleEntry, ConsoleKind, ConsoleTap } from "./consoleTap";
import type { Driver } from "./driver";
import { formatConsole, writeEvidence as writeEvidenceToDisk, type EvidenceInput, type EvidenceResult } from "./evidence";
import { themeProbeSnippet } from "./page";
import type { DocumentTheme, Theme } from "./theme";

/** Kinds that fail a check (ADR-7); `warn` is recorded for evidence only. */
export const FAILING_KINDS: readonly ConsoleKind[] = ["error", "exception", "log-error"];

export function unexpectedEntries(entries: readonly ConsoleEntry[]): ConsoleEntry[] {
	return entries.filter((e) => FAILING_KINDS.includes(e.kind));
}

/** What the hooks need of a live session; read at call time (a restart replaces the driver). */
export interface CheckSession {
	readonly console: Pick<ConsoleTap, "mark" | "since" | "collect">;
	readonly driver: Pick<Driver, "evidenceShots" | "resetUi" | "diagnose">;
	readonly outputDir: string;
	/** Attach windows opened during the check and detach closed ones (harness). */
	syncWindows?(): Promise<unknown>;
}

export interface CheckHookDeps {
	writeEvidence?: (input: EvidenceInput) => Promise<EvidenceResult>;
	log?: (line: string) => void;
}

export interface CheckOutcome {
	/** The check's title (`[007 x.y] …`), as the reporter sees it. */
	title: string;
	/** The check body already failed. */
	failed: boolean;
}

/** Picks a console entry the running check expects (and asserts on itself). */
export type ConsoleMatch = (entry: ConsoleEntry) => boolean;

export interface CheckHooks {
	start(): void;
	/**
	 * Declares console entries the running check provokes on purpose (007 7.5:
	 * "the developer console shows the error exactly once"): they do not fail
	 * it, and the check asserts their count itself. Forgotten at the next start.
	 */
	expectConsole(match: ConsoleMatch): void;
	/** Throws when the check must fail (console errors, UI not reset). */
	finish(outcome: CheckOutcome): Promise<void>;
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** A session, or a getter for one created later (`launch` runs in `beforeAll`, the hooks are registered at collection). */
export type SessionRef = CheckSession | (() => CheckSession);

export function createCheckHooks(ref: SessionRef, deps: CheckHookDeps = {}): CheckHooks {
	const current = (): CheckSession => (typeof ref === "function" ? ref() : ref);
	const writeEvidence = deps.writeEvidence ?? writeEvidenceToDisk;
	const log = deps.log ?? ((line: string) => console.warn(line));
	let mark = 0;
	let expected: ConsoleMatch[] = [];
	const unexpectedHere = (slice: readonly ConsoleEntry[]): ConsoleEntry[] => unexpectedEntries(slice).filter((e) => !expected.some((m) => m(e)));

	return {
		start() {
			expected = [];
			mark = current().console.mark();
		},

		expectConsole(match) {
			expected.push(match);
		},

		async finish(outcome) {
			const session = current();
			const problems: string[] = [];
			if (session.syncWindows) {
				await session.syncWindows().catch((err: unknown) => log(`[obsidian-live] window sync after "${outcome.title}" failed: ${messageOf(err)}`));
			}
			await session.console.collect();
			const entries = session.console.since(mark);
			const unexpected = unexpectedHere(entries);

			const saveEvidence = async (consoleSlice: ConsoleEntry[]): Promise<void> => {
				const driver = session.driver;
				try {
					const result = await writeEvidence({
						outputDir: session.outputDir,
						title: outcome.title,
						screenshots: driver.evidenceShots(),
						console: consoleSlice,
						state: () => driver.diagnose(),
					});
					log(`[obsidian-live] evidence: ${result.dir}${result.errors.length > 0 ? ` (incomplete: ${result.errors.join("; ")})` : ""}`);
				} catch (err) {
					log(`[obsidian-live] evidence for "${outcome.title}" could not be written: ${messageOf(err)}`);
				}
			};

			const evidenceBeforeReset = outcome.failed || unexpected.length > 0;
			if (evidenceBeforeReset) await saveEvidence(entries);

			try {
				await session.driver.resetUi();
			} catch (err) {
				problems.push(`Could not reset the UI after the check (settings/modals may leak into the next one): ${messageOf(err)}`);
			}

			// The tap is append-only: whatever follows the first slice arrived during the reset.
			let afterReset: ConsoleEntry[] = entries;
			try {
				await session.console.collect();
				afterReset = session.console.since(mark);
			} catch (err) {
				log(`[obsidian-live] console after resetting "${outcome.title}" could not be read: ${messageOf(err)}`);
			}
			const raisedByReset = unexpectedHere(afterReset.slice(entries.length));
			if (raisedByReset.length > 0) {
				problems.unshift(`Unexpected console entries while resetting the UI after this check (ADR-7):\n${formatConsole(raisedByReset)}`);
				if (!evidenceBeforeReset) await saveEvidence(afterReset);
			}
			if (unexpected.length > 0) {
				problems.unshift(`Unexpected console entries during this check (ADR-7):\n${formatConsole(unexpected)}`);
			}
			if (problems.length > 0) throw new Error(problems.join("\n"));
		},
	};
}

/** The test context fields the afterEach hook reads. */
export interface CheckContext {
	task: { name: string; result?: { state: string } };
}

export interface HookApi {
	beforeEach(fn: () => void): void;
	afterEach(fn: (ctx: CheckContext) => Promise<void>): void;
}

const VITEST_HOOKS: HookApi = {
	beforeEach: (fn) => vitestBeforeEach(() => fn()),
	afterEach: (fn) => vitestAfterEach((ctx) => fn(ctx)),
};

/**
 * Registers the per-check hooks for the current describe block (call it inside the describe):
 * `let s: LiveSession; beforeAll(async () => { s = await launch(…) }); installCheckHooks(() => s);`
 */
export function installCheckHooks(session: SessionRef, api: HookApi = VITEST_HOOKS, deps: CheckHookDeps = {}): CheckHooks {
	const hooks = createCheckHooks(session, deps);
	api.beforeEach(() => hooks.start());
	api.afterEach((ctx) => hooks.finish({ title: ctx.task.name, failed: ctx.task.result?.state === "fail" }));
	return hooks;
}

// ── Undoing a check's changes to Obsidian ─────────────────────────────

/** What `undoAfter` needs of a live session (a `LiveSession` fits). */
export interface UndoSession {
	readonly console: Pick<ConsoleTap, "mark" | "since" | "collect">;
	syncWindows?(): Promise<unknown>;
}

/** Registers a handler that runs once the current check finished (vitest `onTestFinished`; injectable for unit tests). */
export type OnTestFinished = (fn: () => Promise<void>) => void;

export const VITEST_ON_TEST_FINISHED: OnTestFinished = (fn) => vitestOnTestFinished(() => fn());

/**
 * Undoes a check's change to Obsidian itself (theme, plugin enabled state, …)
 * once the check finished — after its failure evidence was taken, so the
 * evidence shows the changed state — with the console watched: an error raised
 * while undoing fails THIS check, not the next one. Call it inside the check,
 * before making the change, so a failing change is still undone.
 */
export function undoAfter(session: UndoSession, what: string, undo: () => Promise<void>, onFinished: OnTestFinished = VITEST_ON_TEST_FINISHED): void {
	onFinished(async () => {
		const mark = session.console.mark();
		await undo();
		await session.syncWindows?.();
		await session.console.collect();
		const raised = unexpectedEntries(session.console.since(mark));
		if (raised.length > 0) throw new Error(`Unexpected console entries while ${what}:\n${formatConsole(raised)}`);
	});
}

/** What `useTheme` needs of a live session (a `LiveSession` fits). */
export interface ThemeSession extends UndoSession {
	readonly driver: Pick<Driver, "eval" | "setTheme">;
}

/**
 * Switches Obsidian to `theme` for the current check (007 2.1/2.2) and restores
 * the main window's current theme after it (`undoAfter`). Throws — before
 * switching — when the current theme is neither light nor dark, since
 * `setTheme` could not restore it and the change would leak into later checks.
 */
export async function useTheme(session: ThemeSession, theme: Theme, onFinished: OnTestFinished = VITEST_ON_TEST_FINISHED): Promise<void> {
	const docs = await session.driver.eval<DocumentTheme[]>(themeProbeSnippet());
	const before = docs.find((d) => d.mainDocument)?.theme ?? "";
	if (before !== "light" && before !== "dark") {
		throw new Error(`Cannot switch to the ${theme} theme: the main window shows ${before === "" ? "no theme class" : before}, which cannot be restored afterwards`);
	}
	undoAfter(session, `restoring the ${before} theme`, async () => void (await session.driver.setTheme(before)), onFinished);
	await session.driver.setTheme(theme);
}
