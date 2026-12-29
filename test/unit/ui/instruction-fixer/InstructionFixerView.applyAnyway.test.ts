/**
 * Apply anyway and Drop, end to end (spec 009 T5.3): the view over the REAL
 * `InstructionExecutor`, the real set writers, the real adapter and the real
 * outcome resolver, on a `FakeVaultFS`.
 *
 * `InstructionFixerView.decisions.test.ts` holds every await open with stubs.
 * What it cannot show is that the pieces agree: that the expectation the Fixer
 * writes is one the handler's guard accepts, that the guard — not the Fixer —
 * refuses a text that changed after it was shown, and that a dropped action
 * stays out of the next run.
 *
 * [ref: PRD/F6-AC3, F6-AC4, F6-AC5; SDD/ADR-6, ADR-7]
 */

import "obsidian";
import { App, WorkspaceLeaf } from "obsidian";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { canonicalBody, sha256Hex } from "../../../../src/actions/guards/canonical";
import { InstructionExecutor } from "../../../../src/executor/InstructionExecutor";
import { markActionDropped, markActionFields } from "../../../../src/executor/jsonAppliedWriter";
import type { Clock, RunState } from "../../../../src/executor/state";
import { ObsidianInstructionSetDoc } from "../../../../src/instruction-fixer/ObsidianInstructionSetDoc";
import type { Action, InstructionSet } from "../../../../src/schema/types";
import { validate } from "../../../../src/schema/validator";
import { DEFAULT_SETTINGS } from "../../../../src/types/index";
import { actionCardRenderer } from "../../../../src/ui/instruction-fixer/cards/renderActionCard";
import {
	InstructionFixerView,
	type FixerDecisionDeps,
} from "../../../../src/ui/instruction-fixer/InstructionFixerView";
import { NO_TRUSTED_SIGNAL, resolveOutcomes } from "../../../../src/ui/instruction-fixer/outcomeSource";
import { Store } from "../../../../src/util/store";
import { FakeVaultFS } from "../../../../src/vault/FakeVaultFS";

const confirms: Array<() => Promise<void>> = [];

vi.mock("../../../../src/ui/ConfirmModal", () => ({
	ConfirmModal: vi.fn(function ConfirmModal(
		_app: unknown,
		_title: string,
		_message: string,
		onConfirm: () => Promise<void>,
	) {
		confirms.push(onConfirm);
		return { open: vi.fn() };
	}),
}));

beforeEach(() => {
	confirms.length = 0;
});

// --- fixtures ----------------------------------------------------------------

const INBOX = "tomo-inbox";
const SET_PATH = `${INBOX}/2026-12-29_a_instructions.json`;
const PEER_PATH = `${INBOX}/2026-12-29_a_instructions.md`;
const DAILY = "daily/2026-12-29.md";
const SOURCE = `${INBOX}/a.md`;

/** Tomo read `mood:: ok`; the user wrote `bad` before the run. */
function tracedSet(): Record<string, unknown> {
	return {
		schema_version: "5",
		type: "tomo-instructions",
		generated: "2026-12-29T10:00:00Z",
		profile: null,
		actions: [
			{
				action: "update_tracker",
				id: "I01",
				daily_note_path: DAILY,
				date: "2026-12-29",
				field: "mood",
				value: "good",
				syntax: "inline_field",
				expected_value: "ok",
			},
			{
				action: "delete_source",
				id: "I02",
				source_path: SOURCE,
				reason: "approved",
				depends_on: ["I01"],
				expected_body_sha256: sha256Hex(canonicalBody("a")),
			},
		],
	};
}

interface Harness {
	readonly vault: FakeVaultFS;
	readonly executor: InstructionExecutor;
	readonly view: InstructionFixerView;
	readonly deps: FixerDecisionDeps;
}

async function makeHarness(options: { cleanup?: boolean; actions?: unknown[] } = {}): Promise<Harness> {
	const vault = new FakeVaultFS();
	for (const folder of [INBOX, "daily"]) await vault.createFolder(folder);
	const set = tracedSet();
	if (options.actions !== undefined) set.actions = options.actions;
	await vault.create(SET_PATH, `${JSON.stringify(set, null, 2)}\n`);
	await vault.create(PEER_PATH, "# Instructions");
	vault.seedFrontMatter(PEER_PATH, {
		tomo: { doc_type: "instructions", state: "pending-apply", sources: [{ path: SOURCE }] },
	});
	await vault.create(DAILY, "# Daily\nmood:: bad\n");
	await vault.create(SOURCE, "a");

	// A clock that moves, so each run writes its own run log.
	let tick = 0;
	const clock: Clock = { now: () => new Date(Date.UTC(2026, 11, 29, 10, tick++, 0)) };
	const runStore = new Store<RunState>({ kind: "idle" });
	const executor = new InstructionExecutor({
		vault,
		validator: { validate },
		hookRunner: {
			run: vi.fn().mockResolvedValue({ kind: "ok" }),
			preApprove: vi.fn().mockResolvedValue(undefined),
		},
		settings: {
			...DEFAULT_SETTINGS,
			tomoInboxFolder: INBOX,
			executionMode: "silent",
			cleanupAfterFullApply: options.cleanup ?? false,
			runLogRetention: "always",
		},
		clock,
		store: runStore,
		notify: vi.fn(),
	});

	// The wiring of main.ts, over the fake vault.
	const deps: FixerDecisionDeps = {
		readNote: (path) => vault.read(path),
		patchAction: (docPath, id, patch) => markActionFields(vault, docPath, id, patch),
		executeAction: (docPath, id) => executor.executeAction(docPath, id),
		dropAction: (docPath, id) => markActionDropped(vault, docPath, id),
		docExists: (docPath) => vault.exists(docPath),
		runActive: () => executor.busy,
	};
	const view = new InstructionFixerView(new WorkspaceLeaf(), {
		adapter: new ObsidianInstructionSetDoc(vault, vi.fn()),
		docPath: SET_PATH,
		resolveOutcomes: (loaded, docPath) =>
			resolveOutcomes(loaded, docPath, {
				vault,
				getRunState: () => runStore.get(),
				logFolder: INBOX,
			}),
		card: actionCardRenderer,
		decisions: deps,
	});
	view.app = new App();
	return { vault, executor, view, deps };
}

async function settle(): Promise<void> {
	for (let round = 0; round < 5; round++) {
		for (let i = 0; i < 20; i++) await Promise.resolve();
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
	}
}

/** The run that refuses I01, then the Fixer opened on the set. */
async function refusedAndOpened(options?: { cleanup?: boolean; actions?: unknown[] }): Promise<Harness> {
	const h = await makeHarness(options);
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	try {
		const counts = await h.executor.execute({ kind: "single-file", sourcePath: SET_PATH });
		expect(counts.failed).toBe(1);
	} finally {
		warn.mockRestore();
	}
	await h.view.onOpen();
	await settle();
	return h;
}

function card(view: InstructionFixerView, id: string): HTMLElement {
	const el = view.contentEl.querySelector<HTMLElement>(`.hashi-if-card[data-action-id="${id}"]`);
	if (el === null) throw new Error(`no card ${id}`);
	return el;
}

function press(view: InstructionFixerView, id: string, text: string): void {
	const btn = Array.from(card(view, id).querySelectorAll("button")).find((b) => b.textContent === text);
	if (btn === undefined) throw new Error(`no "${text}" button on ${id}`);
	btn.click();
}

function paneTexts(view: InstructionFixerView, id: string): string[] {
	return Array.from(card(view, id).querySelectorAll(".hashi-if-refusal-text")).map(
		(el) => el.textContent ?? "",
	);
}

function badge(view: InstructionFixerView, id: string): string {
	return card(view, id).querySelector(".hashi-if-badge")?.textContent ?? "";
}

async function actionOnDisk(vault: FakeVaultFS, id: string): Promise<Record<string, unknown>> {
	const set = await vault.readJSON<InstructionSet>(SET_PATH);
	const action = set.actions.find((a: Action) => a.id === id);
	if (action === undefined) throw new Error(`no action ${id} on disk`);
	return action as unknown as Record<string, unknown>;
}

async function confirmLast(): Promise<void> {
	const confirm = confirms[confirms.length - 1];
	if (confirm === undefined) throw new Error("no confirm dialog was opened");
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	try {
		await confirm();
		await settle();
	} finally {
		warn.mockRestore();
	}
}

// --- tests -------------------------------------------------------------------

describe("Instruction Fixer — Apply anyway and Drop over the real executor", () => {
	it("shows the refused tracker's value in the note beside Tomo's (F6-AC2)", async () => {
		const h = await refusedAndOpened();

		expect(badge(h.view, "I01")).toBe("refused");
		expect(paneTexts(h.view, "I01")).toEqual(["bad", "good"]);
		expect(badge(h.view, "I02")).toBe("skipped-dependency");
	});

	it("applies only this change, against the text that was shown (F6-AC3)", async () => {
		const h = await refusedAndOpened();

		press(h.view, "I01", "Apply anyway");
		await confirmLast();

		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: good\n");
		expect(await actionOnDisk(h.vault, "I01")).toMatchObject({ applied: true, expected_value: "bad" });
		expect(badge(h.view, "I01")).toBe("applied");
		// The dependent waits for the next run of the set.
		expect((await actionOnDisk(h.vault, "I02")).applied).not.toBe(true);
		expect(await h.vault.exists(SOURCE)).toBe(true);
		expect(badge(h.view, "I02")).toBe("skipped-dependency");
	});

	it("writes nothing to the note when it changed after the confirm-time read: the guard refuses (F6-AC4)", async () => {
		const h = await refusedAndOpened();
		// The user's edit lands between the Fixer's own re-read and the run.
		const patchAction = h.deps.patchAction;
		vi.spyOn(h.deps, "patchAction").mockImplementation(async (docPath, id, patch) => {
			await patchAction(docPath, id, patch);
			await h.vault.process(DAILY, () => "# Daily\nmood:: awful\n");
		});

		press(h.view, "I01", "Apply anyway");
		await confirmLast();

		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: awful\n");
		const onDisk = await actionOnDisk(h.vault, "I01");
		expect(onDisk.applied).not.toBe(true);
		// The expectation is the text the user confirmed, never the later one.
		expect(onDisk.expected_value).toBe("bad");
		expect(paneTexts(h.view, "I01")).toEqual(["awful", "good"]);
		expect(card(h.view, "I01").querySelector(".hashi-if-refusal-status")?.textContent).toBe(
			"The note changed again — review the new text.",
		);
	});

	it("leaves the expectation alone when a run of the set is active at confirm time", async () => {
		const h = await refusedAndOpened();
		press(h.view, "I01", "Apply anyway");
		// The run started while the dialog was open, and is still at work.
		const busy = vi.spyOn(h.executor, "busy", "get").mockReturnValue(true);

		await confirmLast();
		busy.mockRestore();

		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: bad\n");
		const onDisk = await actionOnDisk(h.vault, "I01");
		expect(onDisk.expected_value).toBe("ok");
		expect(onDisk.applied).not.toBe(true);
		expect(card(h.view, "I01").querySelector(".hashi-if-refusal-status")?.textContent).toBe(
			"A run is in progress — nothing was applied. Try again when it is done.",
		);
	});

	it("a dropped change is not attempted again and its dependent is skipped (F6-AC5)", async () => {
		const h = await refusedAndOpened();

		press(h.view, "I01", "Drop");
		await settle();

		expect(confirms).toEqual([]);
		expect(await actionOnDisk(h.vault, "I01")).toMatchObject({ dropped: true });
		expect(badge(h.view, "I01")).toBe("dropped");
		expect(card(h.view, "I02").querySelector(".hashi-if-refusal-skipped")).not.toBeNull();

		const counts = await h.executor.execute({ kind: "single-file", sourcePath: SET_PATH });
		expect(counts.failed).toBe(0);
		expect(counts.applied).toBe(0);
		expect(counts["skipped-dependency"]).toBe(1);
		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: bad\n");
		expect(await h.vault.exists(SOURCE)).toBe(true);
	});

	it("a refused frontmatter edit offers Drop alone, and Drop writes dropped: true (F6-AC5, F6-AC7)", async () => {
		const frontmatter = {
			action: "edit_frontmatter",
			id: "I01",
			path: DAILY,
			property: "status",
			operation: "set",
			value: "done",
			expected: "open",
		};
		const h = await makeHarness({ actions: [frontmatter] });
		// Tomo read `open`; the user set it to `mine` before the run.
		h.vault.seedFrontMatter(DAILY, { status: "mine" });
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const counts = await h.executor.execute({ kind: "single-file", sourcePath: SET_PATH });
			expect(counts.failed).toBe(1);
		} finally {
			warn.mockRestore();
		}
		await h.view.onOpen();
		await settle();

		expect(badge(h.view, "I01")).toBe("refused");
		const buttons = Array.from(card(h.view, "I01").querySelectorAll(".hashi-if-refusal button")).map(
			(b) => b.textContent,
		);
		expect(buttons).toEqual(["Drop"]);
		expect(paneTexts(h.view, "I01")).toEqual(["status: done"]);

		press(h.view, "I01", "Drop");
		await settle();

		expect(confirms).toEqual([]);
		expect(await actionOnDisk(h.vault, "I01")).toMatchObject({ dropped: true });
		expect(badge(h.view, "I01")).toBe("dropped");
		// The next run leaves it alone.
		const counts = await h.executor.execute({ kind: "single-file", sourcePath: SET_PATH });
		expect(counts.failed).toBe(0);
		expect(counts.applied).toBe(0);
		expect(await h.vault.readFrontMatter(DAILY)).toEqual({ status: "mine" });
	});

	it("still shows the other refusal after a reload: the single-action run log is an overlay (F6-AC8)", async () => {
		const second = {
			...(tracedSet().actions as Array<Record<string, unknown>>)[0],
			id: "I03",
			field: "energy",
			value: "high",
			expected_value: "mid",
		};
		const [tracker, deletion] = tracedSet().actions as unknown[];
		const h = await makeHarness({ actions: [tracker, deletion, second] });
		await h.vault.process(DAILY, () => "# Daily\nmood:: bad\nenergy:: low\n");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const counts = await h.executor.execute({ kind: "single-file", sourcePath: SET_PATH });
			expect(counts.failed).toBe(2);
		} finally {
			warn.mockRestore();
		}
		await h.view.onOpen();
		await settle();

		press(h.view, "I01", "Apply anyway");
		await confirmLast();
		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: good\nenergy:: low\n");

		// As after a reload or a restart: nothing in session, the run logs only.
		const set = await h.vault.readJSON<InstructionSet>(SET_PATH);
		const fresh = await resolveOutcomes(set, SET_PATH, {
			vault: h.vault,
			getRunState: () => ({ kind: "idle" }),
			logFolder: INBOX,
		});
		if (fresh === NO_TRUSTED_SIGNAL) throw new Error("expected outcomes after a reload");
		expect(fresh.get("I01")).toEqual({ kind: "applied" });
		expect(fresh.get("I03")).toMatchObject({
			kind: "failed",
			refusal: { field: "expected_value", path: DAILY },
		});
		expect(fresh.get("I02")).toMatchObject({ kind: "skipped-dependency" });

		// And a Fixer opened anew on the set offers the decision again.
		const reopened = new InstructionFixerView(new WorkspaceLeaf(), {
			adapter: new ObsidianInstructionSetDoc(h.vault, vi.fn()),
			docPath: SET_PATH,
			resolveOutcomes: (loaded, docPath) =>
				resolveOutcomes(loaded, docPath, {
					vault: h.vault,
					getRunState: () => ({ kind: "idle" }),
					logFolder: INBOX,
				}),
			card: actionCardRenderer,
			decisions: h.deps,
		});
		reopened.app = new App();
		await reopened.onOpen();
		await settle();

		expect(badge(reopened, "I03")).toBe("refused");
		expect(paneTexts(reopened, "I03")).toEqual(["low", "high"]);
		expect(Array.from(card(reopened, "I03").querySelectorAll("button")).map((b) => b.textContent)).toContain("Drop");
		expect(badge(reopened, "I01")).toBe("applied");
	});

	it("ends cleanly when applying the last open change lets the clean-up trash the set", async () => {
		const [tracker] = tracedSet().actions as unknown[];
		const h = await refusedAndOpened({ cleanup: true, actions: [tracker] });

		press(h.view, "I01", "Apply anyway");
		await confirmLast();

		expect(await h.vault.read(DAILY)).toBe("# Daily\nmood:: good\n");
		expect(await h.vault.exists(SET_PATH)).toBe(false);
		const text = h.view.contentEl.textContent ?? "";
		expect(text).toContain("Applied. That was the last open change");
		expect(text).not.toContain("Couldn't load instruction set");
	});
});
