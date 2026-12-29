/**
 * Spec 009 T6.1 — what the stale-write-guard journeys share: the vault layout,
 * the executor wired as `main.ts` wires it, and "Apply anyway" carried out
 * the way the Instruction Fixer does it.
 *
 * Why this file exists: the journeys are split over two test files
 * (`stale-write-guards-e2e.test.ts`, `stale-write-guards-rerun-e2e.test.ts`)
 * and must run against one and the same wiring. Everything on the path under
 * test is real — schema validator, `InstructionExecutor` (planner, handlers,
 * guards, expectation ledger, applied-flag writer, clean-up, run log, run-end
 * notice), the Fixer's outcome source and panel reading. Only the hook runner
 * is a stand-in (no hooks in these vaults).
 *
 * [ref: spec 009 PRD/User Journey Maps; SDD/ADR-3, ADR-6]
 */

import { expect, vi } from "vitest";

import { canonicalBody, sha256Hex } from "../../src/actions/guards/canonical";
import { InstructionExecutor } from "../../src/executor/InstructionExecutor";
import { markActionFields } from "../../src/executor/jsonAppliedWriter";
import type { ActionOutcome, ActionRecord, Clock, RunCounts, RunState } from "../../src/executor/state";
import type { Action, InstructionSet } from "../../src/schema/types";
import { validate } from "../../src/schema/validator";
import { DEFAULT_SETTINGS } from "../../src/types/index";
import type { PluginSettings } from "../../src/types/index";
import { NO_TRUSTED_SIGNAL, resolveOutcomes } from "../../src/ui/instruction-fixer/outcomeSource";
import { readCurrent, refusalDecisionFor } from "../../src/ui/instruction-fixer/refusalPanel";
import { Store } from "../../src/util/store";
import { FakeVaultFS } from "../../src/vault/FakeVaultFS";

// ---------------------------------------------------------------------------
// Vault layout
// ---------------------------------------------------------------------------

export const INBOX = "tomo-inbox";
export const JSON_PATH = `${INBOX}/2026-12-29_a_instructions.json`;
export const MD_PATH = `${INBOX}/2026-12-29_a_instructions.md`;
export const SUGGESTIONS = `${INBOX}/2026-12-29_a_suggestions.md`;

export const TOPIC = "notes/Topic.md";
export const DAILY = "daily/2026-12-29.md";
export const MOC = "atlas/Home.md";
export const MOC_MD = "# Home\n\n## Notes\n- [[Old]]\n";

export const bodyHash = (content: string): string => sha256Hex(canonicalBody(content));

export type RawAction = Record<string, unknown>;

/** A v5 set as Tomo emits it. */
export function v5Set(actions: readonly RawAction[]): Record<string, unknown> {
	return {
		schema_version: "5",
		type: "tomo-instructions",
		generated: "2026-12-29T10:00:00Z",
		profile: null,
		actions,
	};
}

/** Creates `files` in `vault`, each with its parent folder when that is missing. */
export async function writeFiles(vault: FakeVaultFS, files: Readonly<Record<string, string>>): Promise<void> {
	for (const [path, content] of Object.entries(files)) {
		const folder = path.slice(0, path.lastIndexOf("/"));
		if (!(await vault.exists(folder))) await vault.createFolder(folder);
		await vault.create(path, content);
	}
}

/**
 * A vault with `files`, the set at JSON_PATH and its `.md` peer naming
 * `sources` (the suggestions doc first, as in real sets).
 */
export async function seedVault(
	files: Readonly<Record<string, string>>,
	set: unknown,
	sources: readonly string[] = [],
): Promise<FakeVaultFS> {
	const vault = new FakeVaultFS();
	await vault.createFolder(INBOX);
	await writeFiles(vault, files);
	await vault.create(JSON_PATH, JSON.stringify(set, null, 2) + "\n");
	await vault.create(MD_PATH, "# Instructions");
	await vault.create(SUGGESTIONS, "# Suggestions");
	vault.seedFrontMatter(MD_PATH, {
		tomo: {
			doc_type: "instructions",
			state: "pending-apply",
			sources: [SUGGESTIONS, ...sources].map((path) => ({ path })),
		},
	});
	return vault;
}

// ---------------------------------------------------------------------------
// The executor, wired as main.ts wires it
// ---------------------------------------------------------------------------

export interface NoticeCall {
	readonly text: string;
	readonly sticky: boolean;
}

export interface RunResult {
	readonly counts: RunCounts;
	/** Outcome per action id, in execution order. */
	readonly outcomes: Map<string, ActionOutcome | null>;
	readonly records: readonly ActionRecord[];
	/** Every state kind the store went through during the run. */
	readonly states: readonly RunState["kind"][];
	/** The message per set the schema gate refused; empty when the set ran. */
	readonly validationFailures: readonly string[];
	/** Console warnings of the run, one joined line per call. */
	readonly warnings: readonly string[];
}

export interface Harness {
	readonly executor: InstructionExecutor;
	readonly notices: NoticeCall[];
	readonly hookRun: ReturnType<typeof vi.fn>;
	run(sourcePath?: string): Promise<RunResult>;
	/** The ids the before/after hooks saw since the last `hookRun.mockClear()`. */
	attemptedIds(): string[];
}

export function makeHarness(vault: FakeVaultFS, settings: Partial<PluginSettings> = {}): Harness {
	// A clock that moves, so every run writes its own log.
	let tick = 0;
	const clock: Clock = { now: () => new Date(Date.UTC(2026, 11, 29, 10, 0, tick++)) };
	const hookRun = vi.fn().mockResolvedValue({ kind: "ok" });
	const notices: NoticeCall[] = [];
	const executor = new InstructionExecutor({
		vault,
		validator: { validate },
		hookRunner: { run: hookRun, preApprove: vi.fn().mockResolvedValue(undefined) },
		settings: {
			...DEFAULT_SETTINGS,
			tomoInboxFolder: INBOX,
			executionMode: "silent",
			cleanupAfterFullApply: false,
			runLogRetention: "always",
			...settings,
		},
		clock,
		store: new Store<RunState>({ kind: "idle" }),
		notify: (text, options) => notices.push({ text, sticky: options?.sticky === true }),
	});

	const run = async (sourcePath: string = JSON_PATH): Promise<RunResult> => {
		const outcomes = new Map<string, ActionOutcome | null>();
		let records: readonly ActionRecord[] = [];
		const states: RunState["kind"][] = [];
		const validationFailures: string[] = [];
		const unsubscribe = executor.state.subscribe((state) => {
			states.push(state.kind);
			if (state.kind === "validation-failed") validationFailures.push(...state.perFileFailures.values());
			if (state.kind !== "summary") return;
			records = state.records;
			for (const record of state.records) outcomes.set(record.id, record.outcome);
		});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const counts = await executor.execute({ kind: "single-file", sourcePath });
			const warnings = warn.mock.calls.map((args) => args.join(" "));
			return { counts, outcomes, records, states, validationFailures, warnings };
		} finally {
			warn.mockRestore();
			unsubscribe();
		}
	};

	return {
		executor,
		notices,
		hookRun,
		run,
		attemptedIds: () => [...new Set(hookRun.mock.calls.map(([, action]) => (action as Action).id))],
	};
}

export async function actionsById(vault: FakeVaultFS, path: string = JSON_PATH): Promise<Map<string, RawAction>> {
	const set = await vault.readJSON<InstructionSet>(path);
	return new Map(set.actions.map((a: Action) => [a.id, a as unknown as RawAction]));
}

export async function runLogPaths(vault: FakeVaultFS, folder: string = INBOX): Promise<string[]> {
	return (await vault.list(folder)).filter((p) => p.includes("tomo-hashi-run-log")).sort();
}

/** The newest run log's text. */
export async function lastRunLog(vault: FakeVaultFS, folder: string = INBOX): Promise<string> {
	const paths = await runLogPaths(vault, folder);
	return vault.read(paths[paths.length - 1] as string);
}

export async function contentOf(vault: FakeVaultFS, paths: readonly string[]): Promise<Record<string, string | null>> {
	const out: Record<string, string | null> = {};
	for (const path of paths) out[path] = (await vault.exists(path)) ? await vault.read(path) : null;
	return out;
}

export const refusalOf = (field: string, path: string): unknown =>
	expect.objectContaining({ kind: "failed", refusal: { field, path } });

/**
 * "Apply anyway" as the Instruction Fixer carries it out (ADR-6), minus the
 * leaf: the refusal is read back from the run log, the panel reads the note's
 * current text, that text becomes the action's expectation through the
 * writer, and the executor runs the one action. Returns the text the panel
 * showed and the outcome.
 */
export async function applyAnyway(
	vault: FakeVaultFS,
	executor: InstructionExecutor,
	actionId: string,
): Promise<{ shown: string; outcome: ActionOutcome }> {
	const set = await vault.readJSON<InstructionSet>(JSON_PATH);
	const outcomes = await resolveOutcomes(set, JSON_PATH, {
		vault,
		getRunState: () => ({ kind: "idle" }), // a silent run leaves no summary: the log is the source
		logFolder: INBOX,
	});
	if (outcomes === NO_TRUSTED_SIGNAL) throw new Error("the run log gave no outcomes");
	const action = set.actions.find((a) => a.id === actionId);
	if (action === undefined) throw new Error(`no action ${actionId}`);

	const decision = refusalDecisionFor(action, outcomes.get(actionId) ?? null, "editable");
	if (decision === null || decision.kind !== "expectation") {
		throw new Error(`no Apply anyway for ${actionId}: ${JSON.stringify(decision)}`);
	}
	const reading = await readCurrent((path) => vault.read(path), action, decision);
	if (reading.status !== "ready") throw new Error(`current text is ${reading.status}`);

	await markActionFields(vault, JSON_PATH, actionId, decision.spec.patch(reading.observed));
	return { shown: reading.observed.text, outcome: await executor.executeAction(JSON_PATH, actionId) };
}
