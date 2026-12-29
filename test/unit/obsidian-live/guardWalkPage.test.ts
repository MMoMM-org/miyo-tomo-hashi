// @vitest-environment jsdom
/**
 * In-page snippets of the spec 009 guard walks (test/obsidian-live/guardWalkPage.ts), run in jsdom.
 *
 * Why this file exists: the walks only run on the owner's macOS host, so a snippet that does not
 * parse, or a selector that no longer matches the Instruction Fixer's markup, would first show
 * there. Here the Fixer snippets read the markup the REAL render layer produces
 * (`renderFixerBody` + `actionCardRenderer`) for the seeded set in its walk-B state, the executor
 * snippets run against a stand-in plugin, and every snippet is evaluated with hostile arguments.
 */
import "obsidian";
import { App } from "obsidian";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refusalReason, type GuardedKind } from "../../../src/actions/guards/refusal";
import type { ActionOutcome } from "../../../src/executor/state";
import type { Action } from "../../../src/schema/types";
import { actionCardRenderer } from "../../../src/ui/instruction-fixer/cards/renderActionCard";
import { VIEW_TYPE_INSTRUCTION_FIXER } from "../../../src/ui/instruction-fixer/index";
import { CHANGED_AGAIN_TEXT, DROPPED_TEXT, type RefusalReading } from "../../../src/ui/instruction-fixer/refusalPanel";
import { renderFixerBody } from "../../../src/ui/instruction-fixer/renderFixerBody";
import {
	executorIndicatorSnippet,
	FIXER_VIEW_TYPE,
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
	type RunSnapshot,
} from "../../obsidian-live/guardWalkPage";
import { GUARD_SET, guardWalkSet, WALK_B_EDITS, WALK_B_OUTCOMES, WALK_D } from "../../obsidian-live/guardWalkSeed";
import { PLUGIN_ID } from "../../obsidian-live/vault";

type Global = typeof globalThis & { app?: unknown; __pwned?: unknown };
const g = globalThis as Global;

/** Indirect eval: the snippet sees only globals, as in the Obsidian window. */
const run = <T>(expression: string): T => JSON.parse(JSON.stringify((0, eval)(expression) ?? null)) as T;
const runAsync = async <T>(expression: string): Promise<T> => (await ((0, eval)(expression) as Promise<T>));

const HOSTILE = `"); globalThis.__pwned = 1; ("\`\${globalThis.__pwned = 2}\`'</script>`;

const original = Element.prototype.getBoundingClientRect;
beforeEach(() => {
	// jsdom lays nothing out: every element gets a 100x20 box at 10,40.
	Element.prototype.getBoundingClientRect = () => ({ x: 10, y: 40, left: 10, top: 40, width: 100, height: 20, right: 110, bottom: 60, toJSON: () => ({}) }) as DOMRect;
});

afterEach(() => {
	Element.prototype.getBoundingClientRect = original;
	document.body.innerHTML = "";
	delete g.app;
	delete g.__pwned;
});

// ── The Fixer, rendered by the real render layer ──────────────────────

const refusal = (action: Action, field: string, path: string): ActionOutcome => ({
	kind: "failed",
	reason: refusalReason(action.action as GuardedKind, field as never, path),
	refusal: { field, path },
});

/** The seeded set after walk B, with one card answered "changed again" and `dropped` dropped. */
function mountFixer(options: { dropped?: string; notes?: Record<string, string>; reading?: (id: string) => RefusalReading } = {}): HTMLElement {
	const set = guardWalkSet();
	const actions = set.actions.map((a) => {
		if (a.id === options.dropped) return { ...a, dropped: true as const };
		return WALK_B_OUTCOMES[a.id] === "applied" ? { ...a, applied: true } : a;
	});
	const outcomes = new Map<string, ActionOutcome>();
	for (const action of actions) {
		const edit = WALK_B_EDITS.find((e) => e.actionId === action.id);
		if (edit !== undefined) outcomes.set(action.id, refusal(action, edit.field, edit.path));
		else if (WALK_B_OUTCOMES[action.id] === "skipped-dependency") outcomes.set(action.id, { kind: "skipped-dependency", dependsOn: WALK_D.drop });
		else outcomes.set(action.id, { kind: "applied" });
	}

	const container = document.createElement("div");
	document.body.append(container);
	const body = container.createDiv();
	renderFixerBody(body, {
		app: new App(),
		model: { doc: { ...set, actions }, dirty: false },
		outcomes,
		saveError: null,
		rerunError: null,
		saving: false,
		running: false,
		canRerun: true,
		card: actionCardRenderer,
		decisions: {
			reading: options.reading ?? ((id) => ({ status: "ready", observed: { text: `current text of ${id}`, value: "v" }, readAt: Date.now() })),
			note: (id) => options.notes?.[id] ?? null,
			refresh: vi.fn(),
			applyAnyway: vi.fn(),
			drop: vi.fn().mockResolvedValue(undefined),
		},
		onSave: vi.fn(),
		onRevert: vi.fn(),
		onRerun: vi.fn(),
		apply: vi.fn(),
	});
	g.app = { workspace: { getLeavesOfType: (type: string) => (type === FIXER_VIEW_TYPE ? [{ view: { containerEl: container, getState: () => ({ docPath: GUARD_SET }) } }] : []) } };
	return container;
}

const cardOf = (state: FixerState, id: string): FixerCard => {
	const card = state.cards.find((c) => c.id === id);
	if (card === undefined) throw new Error(`no card ${id}`);
	return card;
};

describe("fixerStateSnippet on the real Fixer markup", () => {
	it("names the view type the plugin registers", () => {
		expect(FIXER_VIEW_TYPE).toBe(VIEW_TYPE_INSTRUCTION_FIXER);
	});

	it("says the Fixer is closed when there is no leaf (and when there is no app)", () => {
		g.app = { workspace: { getLeavesOfType: () => [] } };
		expect(run<FixerState>(fixerStateSnippet())).toEqual({ open: false, docPath: null, cards: [] });
		delete g.app;
		expect(run<FixerState>(fixerStateSnippet())).toEqual({ open: false, docPath: null, cards: [] });
	});

	it("reads one card per action with its section, badge and the set it belongs to", () => {
		mountFixer();
		const state = run<FixerState>(fixerStateSnippet());
		expect(state.open).toBe(true);
		expect(state.docPath).toBe(GUARD_SET);
		expect(state.cards.map((c) => c.id).sort()).toEqual(guardWalkSet().actions.map((a) => a.id).sort());
		expect(cardOf(state, "I01")).toMatchObject({ header: "I01 · move_note", section: "Applied", readOnly: true, panes: [], buttons: [] });
	});

	it("a refused expectation shows the current text beside Tomo's proposal, with Apply anyway and Drop", () => {
		mountFixer();
		const card = cardOf(run<FixerState>(fixerStateSnippet()), WALK_D.applyAnyway);
		expect(card).toMatchObject({ section: "Needs repair", badge: "refused", tag: "needs your decision", readOnly: false });
		expect(card.panes.map((p) => p.title)).toEqual(["Current in note", "Tomo proposes"]);
		expect(card.panes[0]).toMatchObject({ text: `current text of ${WALK_D.applyAnyway}`, placeholder: false });
		expect(card.panes[1]?.text).toBe(WALK_D.applied.text);
		expect(card.buttons).toEqual([{ label: "Apply anyway", disabled: false }, { label: "Drop", disabled: false }]);
	});

	it("keeps a block's line breaks, and marks a note that is still being read as a placeholder", () => {
		mountFixer({ reading: (id) => (id === "I04" ? { status: "ready", observed: { text: "a\nb", value: "v" }, readAt: Date.now() } : { status: "loading" }) });
		const state = run<FixerState>(fixerStateSnippet());
		expect(cardOf(state, "I04").panes[0]).toMatchObject({ text: "a\nb", placeholder: false });
		expect(cardOf(state, "I05").panes[0]).toMatchObject({ placeholder: true });
		expect(cardOf(state, "I05").buttons).toEqual([{ label: "Apply anyway", disabled: true }, { label: "Drop", disabled: false }]);
	});

	it("an absent-marker and a frontmatter refusal offer Drop only; only the first shows the note's text", () => {
		mountFixer();
		const state = run<FixerState>(fixerStateSnippet());
		for (const id of WALK_D.dropOnly) {
			const card = cardOf(state, id);
			expect(card.badge, id).toBe("refused");
			expect(card.buttons, id).toEqual([{ label: "Drop", disabled: false }]);
			const titles = card.panes.map((p) => p.title);
			expect(titles.includes("Current in note"), id).toBe((WALK_D.dropOnlyWithCurrentText as readonly string[]).includes(id));
			expect(titles, id).toContain("Tomo proposes");
		}
	});

	it("reads the note of a decision, a dropped card and the dependent it withholds", () => {
		mountFixer({ dropped: WALK_D.drop, notes: { [WALK_D.changedAgain.actionId]: CHANGED_AGAIN_TEXT } });
		const state = run<FixerState>(fixerStateSnippet());
		expect(cardOf(state, WALK_D.changedAgain.actionId).status).toBe(CHANGED_AGAIN_TEXT);
		expect(cardOf(state, WALK_D.drop)).toMatchObject({ section: "Dropped", badge: "dropped", dropped: DROPPED_TEXT, readOnly: true, buttons: [], panes: [] });
		expect(cardOf(state, WALK_D.dropDependents[0]).skipped).toBe(`Skipped in every run: it depends on ${WALK_D.drop}, which you dropped.`);
	});
});

describe("fixerButtonPointSnippet", () => {
	it("locates a decision button of one card and says whether a click reaches it", () => {
		const root = mountFixer();
		const button = [...root.querySelectorAll<HTMLButtonElement>(`.hashi-if-card[data-action-id="${WALK_D.applyAnyway}"] button`)].find((b) => b.textContent === "Apply anyway");
		document.elementFromPoint = () => button ?? null;
		expect(run<FixerButtonPoint>(fixerButtonPointSnippet(WALK_D.applyAnyway, "Apply anyway"))).toEqual({
			x: 60,
			y: 50,
			rect: { x: 10, y: 40, width: 100, height: 20 },
			mainDocument: true,
			via: "fixer-button",
			disabled: false,
			hits: true,
		});
		document.elementFromPoint = () => document.body;
		expect(run<FixerButtonPoint>(fixerButtonPointSnippet(WALK_D.applyAnyway, "Drop")).hits).toBe(false);
	});

	it("answers null for a button the card does not offer, an unknown card and a closed Fixer", () => {
		mountFixer();
		expect(run(fixerButtonPointSnippet(WALK_D.dropOnly[0], "Apply anyway"))).toBeNull();
		expect(run(fixerButtonPointSnippet("I99", "Drop"))).toBeNull();
		expect(run(fixerButtonPointSnippet(HOSTILE, HOSTILE))).toBeNull();
		g.app = { workspace: { getLeavesOfType: () => [] } };
		expect(run(fixerButtonPointSnippet(WALK_D.applyAnyway, "Drop"))).toBeNull();
		expect(g.__pwned).toBeUndefined();
	});
});

// ── The executor and the vault ────────────────────────────────────────

describe("executor snippets", () => {
	const plugin = (executor: unknown) => ({ plugins: { plugins: { [PLUGIN_ID]: { executor } } } });

	it("starts a single-file run on the set, and says why when it cannot", () => {
		const execute = vi.fn().mockResolvedValue({});
		g.app = plugin({ busy: false, execute });
		expect(run(startRunSnippet(GUARD_SET))).toBe("started");
		expect(execute).toHaveBeenCalledWith({ kind: "single-file", sourcePath: GUARD_SET });

		g.app = plugin({ busy: true, execute });
		expect(run(startRunSnippet(GUARD_SET))).toBe("busy");
		g.app = { plugins: { plugins: {} } };
		expect(run(startRunSnippet(GUARD_SET))).toBe("no-executor");
		expect(execute).toHaveBeenCalledTimes(1);
	});

	it("embeds the set path as data", () => {
		const execute = vi.fn().mockResolvedValue({});
		g.app = plugin({ busy: false, execute });
		run(startRunSnippet(HOSTILE));
		expect(execute).toHaveBeenCalledWith({ kind: "single-file", sourcePath: HOSTILE });
		expect(g.__pwned).toBeUndefined();
	});

	it("reduces a summary to plain data: outcome kind, refusal marker, counts and the log path", () => {
		const state = {
			kind: "summary",
			mode: "confirm",
			records: [
				{ fileId: GUARD_SET, id: "I01", kind: "move_note", summary: "a → b", outcome: { kind: "applied" } },
				{ fileId: GUARD_SET, id: "I07", kind: "add_relationship", summary: "x", outcome: { kind: "failed", reason: "r", refusal: { field: "expected_line", path: "Notes/A.md" } } },
				{ fileId: GUARD_SET, id: "I10", kind: "delete_source", summary: "y", outcome: null },
			],
			counts: { applied: 1, failed: 1, durationMs: 12 },
			logFilePath: "Inbox/log.md",
		};
		g.app = plugin({ state: { get: () => state } });
		expect(run<RunSnapshot>(runStateSnippet())).toEqual({
			kind: "summary",
			records: [
				{ id: "I01", kind: "move_note", fileId: GUARD_SET, outcome: { kind: "applied", reason: null, refusal: null } },
				{ id: "I07", kind: "add_relationship", fileId: GUARD_SET, outcome: { kind: "failed", reason: "r", refusal: { field: "expected_line", path: "Notes/A.md" } } },
				{ id: "I10", kind: "delete_source", fileId: GUARD_SET, outcome: null },
			],
			counts: { applied: 1, failed: 1, durationMs: 12 },
			logFilePath: "Inbox/log.md",
			failures: [],
		});
	});

	it("reads idle, a refused set's messages and a plugin that is not loaded", () => {
		g.app = plugin({ state: { get: () => ({ kind: "idle" }) } });
		expect(run<RunSnapshot>(runStateSnippet())).toEqual({ kind: "idle", records: [], counts: null, logFilePath: null, failures: [] });
		g.app = plugin({ state: { get: () => ({ kind: "validation-failed", mode: "confirm", perFileFailures: new Map([[GUARD_SET, "bad set"]]) }) } });
		expect(run<RunSnapshot>(runStateSnippet())).toMatchObject({ kind: "validation-failed", failures: ["bad set"] });
		g.app = { plugins: { plugins: {} } };
		expect(run<RunSnapshot>(runStateSnippet()).kind).toBe("no-executor");
	});

	it("returns a finished run to idle only when its dialog is gone", () => {
		let state: { kind: string } = { kind: "summary" };
		const set = vi.fn((next: { kind: string }) => (state = next));
		g.app = plugin({ state: { get: () => state, set } });

		document.body.innerHTML = `<div class="modal-container"><div class="modal"><div class="modal-content hashi-execution-modal"></div></div></div>`;
		expect(run(releaseFinishedRunSnippet())).toBe("dialog-open");
		expect(set).not.toHaveBeenCalled();

		document.body.innerHTML = "";
		expect(run(releaseFinishedRunSnippet())).toBe("released");
		expect(state).toEqual({ kind: "idle" });
		expect(run(releaseFinishedRunSnippet())).toBe("idle");

		state = { kind: "running" };
		expect(run(releaseFinishedRunSnippet())).toBe("running");
		expect(set).toHaveBeenCalledTimes(1);
	});

	it("reads the 橋 item with every class, null when it is not there", () => {
		expect(run(executorIndicatorSnippet())).toBeNull();
		document.body.innerHTML = `<div class="status-bar-item hashi-status-bar-bridge is-attention" aria-label="Hashi: 7 changes need a decision"></div>`;
		expect(run<ExecutorIndicator>(executorIndicatorSnippet())).toEqual({
			classes: ["status-bar-item", "hashi-status-bar-bridge", "is-attention"],
			label: "Hashi: 7 changes need a decision",
		});
	});
});

describe("vault snippets", () => {
	const file = (path: string) => ({ path });

	function fakeVault(paths: string[], cache: Record<string, unknown> = {}) {
		const modify = vi.fn().mockResolvedValue(undefined);
		const renameFile = vi.fn().mockResolvedValue(undefined);
		g.app = {
			vault: { getAbstractFileByPath: (p: string) => (paths.includes(p) ? file(p) : null), modify },
			fileManager: { renameFile },
			metadataCache: { getFileCache: (f: { path: string }) => cache[f.path] ?? null },
		};
		return { modify, renameFile };
	}

	it("lists the paths Obsidian has not indexed, and the notes without a cache entry", () => {
		fakeVault(["a.md", "b.md"], { "a.md": {} });
		expect(run(indexedSnippet(["a.md", "c.md"]))).toEqual(["c.md"]);
		expect(run(uncachedSnippet(["a.md", "b.md", "c.md"]))).toEqual(["b.md", "c.md"]);
	});

	it("modifies and renames through Obsidian's API with the arguments as data, false for a missing file", async () => {
		const { modify, renameFile } = fakeVault(["a.md"]);
		expect(await runAsync(modifyNoteSnippet("a.md", HOSTILE))).toBe(true);
		expect(modify).toHaveBeenCalledWith(file("a.md"), HOSTILE);
		expect(await runAsync(renameNoteSnippet("a.md", HOSTILE))).toBe(true);
		expect(renameFile).toHaveBeenCalledWith(file("a.md"), HOSTILE);
		expect(await runAsync(modifyNoteSnippet("gone.md", "x"))).toBe(false);
		expect(await runAsync(renameNoteSnippet("gone.md", "x.md"))).toBe(false);
		expect(g.__pwned).toBeUndefined();
	});

	it("reads a frontmatter property off the metadata cache, null while there is none", () => {
		fakeVault(["a.md", "b.md"], { "a.md": { frontmatter: { status: "bolted", empty: null } } });
		expect(run(frontmatterSnippet("a.md", "status"))).toBe("bolted");
		expect(run(frontmatterSnippet("a.md", "other"))).toBeNull();
		expect(run(frontmatterSnippet("b.md", "status"))).toBeNull();
		expect(run(frontmatterSnippet("gone.md", HOSTILE))).toBeNull();
	});

	it("opens the Fixer on a set in the existing leaf, else in a vertical split", async () => {
		const leaf = { setViewState: vi.fn().mockResolvedValue(undefined) };
		const getLeaf = vi.fn(() => leaf);
		const revealLeaf = vi.fn().mockResolvedValue(undefined);
		g.app = { workspace: { getLeavesOfType: () => [], getLeaf, revealLeaf } };
		expect(await runAsync(openFixerSnippet(GUARD_SET))).toBe(true);
		expect(getLeaf).toHaveBeenCalledWith("split", "vertical");
		expect(leaf.setViewState).toHaveBeenCalledWith({ type: FIXER_VIEW_TYPE, active: true, state: { docPath: GUARD_SET } });
		expect(revealLeaf).toHaveBeenCalledWith(leaf);

		g.app = { workspace: { getLeavesOfType: () => [leaf], getLeaf, revealLeaf } };
		await runAsync(openFixerSnippet(GUARD_SET));
		expect(getLeaf).toHaveBeenCalledTimes(1);
	});
});
