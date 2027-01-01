/**
 * The Instruction Fixer's refusal decisions (spec 009 T5.3): Apply anyway and
 * Drop, driven through the view over stubbed collaborators, so every await can
 * be held open and every write counted. The same flows over the real executor
 * and writers are in `InstructionFixerView.applyAnyway.test.ts`.
 *
 * [ref: PRD/F6-AC2, F6-AC3, F6-AC4, F6-AC5, F6-AC8; SDD/ADR-6, ADR-7;
 *  SDD/Error Handling]
 */

import "obsidian";
import { App, WorkspaceLeaf } from "obsidian";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { refusalReason } from "../../../../src/actions/guards/refusal";
import type { ActionOutcome } from "../../../../src/executor/state";
import type { Action, InstructionSet } from "../../../../src/schema/types";
import { actionCardRenderer } from "../../../../src/ui/instruction-fixer/cards/renderActionCard";
import type { FixerCardRenderer } from "../../../../src/ui/instruction-fixer/fixerContract";
import {
	InstructionFixerView,
	type FixerDecisionDeps,
} from "../../../../src/ui/instruction-fixer/InstructionFixerView";
import type { InstructionFixerModel } from "../../../../src/vault/InstructionSetDoc";

// --- ConfirmModal mock: records each dialog and lets a test confirm it --------

interface Dialog {
	readonly title: string;
	readonly message: string;
	readonly confirm: () => Promise<void>;
}
const dialogs: Dialog[] = [];

vi.mock("../../../../src/ui/ConfirmModal", () => ({
	ConfirmModal: vi.fn(function ConfirmModal(
		_app: unknown,
		title: string,
		message: string,
		onConfirm: () => Promise<void>,
	) {
		dialogs.push({ title, message, confirm: onConfirm });
		return { open: vi.fn() };
	}),
}));

beforeEach(() => {
	dialogs.length = 0;
});

// --- fixtures ----------------------------------------------------------------

const DOC_PATH = "inbox/2026-03-01_instructions.json";
const OTHER_DOC = "inbox/2026-03-02_instructions.json";
/** A second set whose refused action has the SAME id as the first one's. */
const TWIN_DOC = "inbox/2026-03-03_instructions.json";
const TOPIC = "notes/Topic.md";
const BOARD = "notes/Board.md";

const I01: Action = {
	action: "add_relationship",
	id: "I01",
	target_moc_path: TOPIC,
	marker: "up::",
	line: "up:: [[Home]] [[Hub]]",
	expected_line: "up:: [[Home]]",
};

/** Waits for I01: the dependent that a drop of I01 leaves skipped. */
const I02: Action = {
	action: "delete_source",
	id: "I02",
	source_path: "inbox/Kanban.md",
	reason: "moved",
	depends_on: ["I01"],
};

/** A plain failure: the card whose repair button makes the model dirty. */
const I03: Action = {
	action: "move_note",
	id: "I03",
	source: "inbox/Old.md",
	destination: "notes/Old.md",
	title: "Old",
};

const I04: Action = {
	action: "insert_under_marker",
	id: "I04",
	target_path: BOARD,
	anchor: { type: "heading", value: "Log" },
	placement: "inside",
	content: "tomo:: [[Kanban]]",
	expected_absent_marker: "tomo::",
};

/** A frontmatter refusal: no text to show, so Drop is the only decision. */
const I05: Action = {
	action: "edit_frontmatter",
	id: "I05",
	path: BOARD,
	property: "status",
	operation: "set",
	value: "done",
	expected: "open",
};

/** A source with text between its first two `---` lines (#257). */
const TOP_NOTE = "inbox/Top.md";
const I06: Action = {
	action: "delete_source",
	id: "I06",
	source_path: TOP_NOTE,
	reason: "filed",
	depends_on: [],
	expected_body_sha256: "0".repeat(64),
};
const REFUSED_I06: ActionOutcome = {
	kind: "failed",
	reason: refusalReason("delete_source", "text_at_top", TOP_NOTE),
	refusal: { field: "text_at_top", path: TOP_NOTE },
};

const REFUSED_I05: ActionOutcome = {
	kind: "failed",
	reason: refusalReason("edit_frontmatter", "expected", BOARD),
	refusal: { field: "expected", path: BOARD },
};

const REFUSED_I01: ActionOutcome = {
	kind: "failed",
	reason: refusalReason("add_relationship", "expected_line", TOPIC),
	refusal: { field: "expected_line", path: TOPIC },
};

function outcomes(): Map<string, ActionOutcome> {
	return new Map<string, ActionOutcome>([
		["I01", REFUSED_I01],
		["I02", { kind: "skipped-dependency", dependsOn: "I01" }],
		["I03", { kind: "failed", reason: "Source missing — nothing to move" }],
		["I05", REFUSED_I05],
		["I06", REFUSED_I06],
		[
			"I04",
			{
				kind: "failed",
				reason: refusalReason("insert_under_marker", "expected_absent_marker", BOARD),
				refusal: { field: "expected_absent_marker", path: BOARD },
			},
		],
	]);
}

/** The real card, plus one button that makes the model dirty. */
const CARD: FixerCardRenderer = {
	render(body, action, ctx) {
		actionCardRenderer.render(body, action, ctx);
		if (action.id !== "I03") return;
		const btn = body.createEl("button", { text: "dirty" });
		btn.addEventListener("click", () => {
			ctx.apply((model) => ({ doc: model.doc, dirty: true }));
		});
	},
};

interface Deferred<T> {
	readonly promise: Promise<T>;
	resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
	let resolve: (value: T) => void = () => {};
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

interface Harness {
	readonly view: InstructionFixerView;
	/** The set "on disk", per doc path; `load` hands out a copy. */
	readonly sets: Map<string, InstructionSet>;
	readonly notes: Map<string, string>;
	readonly load: Mock<(docPath: string) => Promise<{ doc: InstructionSet; dirty: false }>>;
	readonly save: Mock<(model: InstructionFixerModel) => Promise<void>>;
	readonly rerun: Mock<(docPath: string) => Promise<void>>;
	readonly deps: {
		readNote: Mock<FixerDecisionDeps["readNote"]>;
		patchAction: Mock<FixerDecisionDeps["patchAction"]>;
		executeAction: Mock<FixerDecisionDeps["executeAction"]>;
		dropAction: Mock<FixerDecisionDeps["dropAction"]>;
		docExists: Mock<FixerDecisionDeps["docExists"]>;
		runActive: Mock<FixerDecisionDeps["runActive"]>;
	};
	/** Order of the writes and runs, to prove patch-then-execute. */
	readonly calls: string[];
}

function makeSet(actions: readonly Action[]): InstructionSet {
	return {
		// "3": the Save pre-check validates the set, and a v5 set would need
		// every guarded field on every action of the fixture.
		schema_version: "3",
		type: "tomo-instructions",
		generated: "2026-03-01T10:00:00Z",
		profile: "default",
		actions,
	};
}

function patchOnDisk(h: Pick<Harness, "sets">, docPath: string, id: string, patch: Partial<Action>): void {
	const set = h.sets.get(docPath);
	if (set === undefined) throw new Error(`no set at ${docPath}`);
	h.sets.set(docPath, {
		...set,
		actions: set.actions.map((a) => (a.id === id ? ({ ...a, ...patch } as Action) : a)),
	});
}

function makeHarness(actions: readonly Action[] = [I01, I02, I03, I04]): Harness {
	const sets = new Map<string, InstructionSet>([
		[DOC_PATH, makeSet(actions)],
		[OTHER_DOC, makeSet([{ ...I03, id: "I50" }])],
		[TWIN_DOC, makeSet([I01])],
	]);
	const notes = new Map<string, string>([
		[TOPIC, "# Topic\nup:: [[Home]] [[Mine]]\n"],
		[BOARD, "# Board\n## Log\n- tomo:: [[Mine]]\n"],
		[TOP_NOTE, "---\r\nA paragraph\r\nstatus: x\r\n---\r\nBody\r\n"],
	]);
	const calls: string[] = [];
	const partial = { sets };

	const load = vi.fn<(docPath: string) => Promise<{ doc: InstructionSet; dirty: false }>>(
		async (docPath) => {
			const set = sets.get(docPath);
			if (set === undefined) throw new Error(`File not found: ${docPath}`);
			return { doc: set, dirty: false };
		},
	);
	const save = vi.fn<(model: InstructionFixerModel) => Promise<void>>(async () => {});
	const rerun = vi.fn<(docPath: string) => Promise<void>>(async () => {});

	const deps: Harness["deps"] = {
		readNote: vi.fn<FixerDecisionDeps["readNote"]>(async (path) => {
			const content = notes.get(path);
			if (content === undefined) throw new Error(`File not found: ${path}`);
			return content;
		}),
		patchAction: vi.fn<FixerDecisionDeps["patchAction"]>(async (docPath, id, patch) => {
			calls.push(`patch ${id}`);
			patchOnDisk(partial, docPath, id, patch);
		}),
		executeAction: vi.fn<FixerDecisionDeps["executeAction"]>(async (docPath, id) => {
			calls.push(`execute ${id}`);
			patchOnDisk(partial, docPath, id, { applied: true });
			return { kind: "applied" };
		}),
		dropAction: vi.fn<FixerDecisionDeps["dropAction"]>(async (docPath, id) => {
			calls.push(`drop ${id}`);
			patchOnDisk(partial, docPath, id, { dropped: true });
			return true;
		}),
		docExists: vi.fn<FixerDecisionDeps["docExists"]>(async (docPath) => sets.has(docPath)),
		runActive: vi.fn<FixerDecisionDeps["runActive"]>(() => false),
	};

	const view = new InstructionFixerView(new WorkspaceLeaf(), {
		adapter: { load, save },
		docPath: DOC_PATH,
		resolveOutcomes: async () => outcomes(),
		card: CARD,
		rerun,
		decisions: deps,
	});
	view.app = new App();
	return { view, sets, notes, load, save, rerun, deps, calls };
}

async function settle(): Promise<void> {
	for (let i = 0; i < 20; i++) await Promise.resolve();
	await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

async function opened(actions?: readonly Action[]): Promise<Harness> {
	const h = makeHarness(actions);
	await h.view.onOpen();
	await settle();
	return h;
}

// --- DOM helpers -------------------------------------------------------------

function card(view: InstructionFixerView, id: string): HTMLElement {
	const el = view.contentEl.querySelector<HTMLElement>(`.hashi-if-card[data-action-id="${id}"]`);
	if (el === null) throw new Error(`no card ${id}`);
	return el;
}

function cardButton(view: InstructionFixerView, id: string, text: string): HTMLButtonElement | null {
	return (
		(Array.from(card(view, id).querySelectorAll("button")).find((b) => b.textContent === text) as
			| HTMLButtonElement
			| undefined) ?? null
	);
}

function press(view: InstructionFixerView, id: string, text: string): void {
	const btn = cardButton(view, id, text);
	if (btn === null) throw new Error(`no "${text}" button on ${id}`);
	btn.click();
}

function paneTexts(view: InstructionFixerView, id: string): string[] {
	return Array.from(card(view, id).querySelectorAll(".hashi-if-refusal-text")).map(
		(el) => el.textContent ?? "",
	);
}

function status(view: InstructionFixerView, id: string): HTMLElement | null {
	return card(view, id).querySelector<HTMLElement>(".hashi-if-refusal-status");
}

function hint(view: InstructionFixerView, id: string): string | null {
	return card(view, id).querySelector(".hashi-if-refusal-hint")?.textContent ?? null;
}

function groupOf(view: InstructionFixerView, id: string): string {
	return card(view, id).closest(".hashi-if-group")?.querySelector(".hashi-if-group-label")?.textContent ?? "";
}

function badge(view: InstructionFixerView, id: string): string {
	return card(view, id).querySelector(".hashi-if-badge")?.textContent ?? "";
}

function lastDialog(): Dialog {
	const dialog = dialogs[dialogs.length - 1];
	if (dialog === undefined) throw new Error("no confirm dialog was opened");
	return dialog;
}

// --- tests -------------------------------------------------------------------

describe("Instruction Fixer — refusal card", () => {
	it("shows the live current text beside Tomo's proposal (F6-AC2)", async () => {
		const h = await opened();

		expect(h.deps.readNote).toHaveBeenCalledWith(TOPIC);
		expect(paneTexts(h.view, "I01")).toEqual(["up:: [[Home]] [[Mine]]", "up:: [[Home]] [[Hub]]"]);
		expect(badge(h.view, "I01")).toBe("refused");
		expect(card(h.view, "I01").querySelector(".hashi-if-card-tag")?.textContent).toBe(
			"needs your decision",
		);
	});

	it("replaces the repair fields and the run's reason text on a refused card", async () => {
		const h = await opened();

		expect(card(h.view, "I01").querySelector(".hashi-if-fields")).toBeNull();
		expect(card(h.view, "I01").textContent).not.toContain("decide in the Instruction Fixer");
		// A plain failure keeps both.
		expect(card(h.view, "I03").querySelector(".hashi-if-card-reason")?.textContent).toBe(
			"Source missing — nothing to move",
		);
	});

	it("offers no decision on a failure without a refusal, and Drop only on an absent-marker refusal (F6-AC8)", async () => {
		const h = await opened();

		expect(cardButton(h.view, "I03", "Apply anyway")).toBeNull();
		expect(cardButton(h.view, "I03", "Drop")).toBeNull();
		expect(cardButton(h.view, "I04", "Apply anyway")).toBeNull();
		expect(cardButton(h.view, "I04", "Drop")?.disabled).toBe(false);
		expect(paneTexts(h.view, "I04")).toEqual(["tomo:: [[Mine]]", "tomo:: [[Kanban]]"]);
	});

	it("offers Drop alone on a refused frontmatter edit, with the proposal and no current text (F6-AC5, F6-AC7)", async () => {
		const h = await opened([I01, I05]);

		expect(badge(h.view, "I05")).toBe("refused");
		expect(card(h.view, "I05").querySelector(".hashi-if-card-tag")?.textContent).toBe(
			"needs your decision",
		);
		expect(card(h.view, "I05").classList.contains("hashi-if-refusal-card")).toBe(true);
		expect(cardButton(h.view, "I05", "Apply anyway")).toBeNull();
		expect(cardButton(h.view, "I05", "Refresh")).toBeNull();
		expect(cardButton(h.view, "I05", "Drop")?.disabled).toBe(false);
		expect(paneTexts(h.view, "I05")).toEqual(["status: done"]);
		expect(card(h.view, "I05").textContent).not.toContain("Current in note");
		// Nothing is read for it: the only read is I01's note.
		expect(h.deps.readNote.mock.calls.map(([path]) => path)).toEqual([TOPIC]);
		// The run's reason text is replaced by the panel's head line.
		expect(card(h.view, "I05").textContent).not.toContain("decide in the Instruction Fixer");
		// Its repair fields stay: correcting `expected` is how it can still run.
		expect(card(h.view, "I05").querySelector(".hashi-if-fields")).not.toBeNull();
	});

	it("Refresh re-reads the note", async () => {
		const h = await opened();
		h.notes.set(TOPIC, "# Topic\nup:: [[Elsewhere]]\n");

		press(h.view, "I01", "Refresh");
		await settle();

		expect(paneTexts(h.view, "I01")[0]).toBe("up:: [[Elsewhere]]");
	});

	it("keeps the cards as they were when no decision collaborators are wired", async () => {
		const h = makeHarness();
		const view = new InstructionFixerView(new WorkspaceLeaf(), {
			adapter: { load: h.load, save: h.save },
			docPath: DOC_PATH,
			resolveOutcomes: async () => outcomes(),
			card: CARD,
		});
		view.app = new App();
		await view.onOpen();
		await settle();

		expect(card(view, "I01").querySelector(".hashi-if-refusal")).toBeNull();
		expect(card(view, "I01").querySelector(".hashi-if-card-reason")?.textContent).toBe(REFUSED_I01.reason);
	});
});

describe("Instruction Fixer — Apply anyway", () => {
	it("asks first, in the SDD's words, and writes nothing until confirmed", async () => {
		const h = await opened();

		press(h.view, "I01", "Apply anyway");
		await settle();

		expect(lastDialog().message).toBe(
			`Overwrite the current text in ${TOPIC} with Tomo's proposal? Only this change is made. ` +
				"Changes that depend on it wait for the next run.",
		);
		expect(h.calls).toEqual([]);
	});

	it("on confirm writes the shown text as the expectation, then runs only this action (F6-AC3)", async () => {
		const h = await opened();

		press(h.view, "I01", "Apply anyway");
		await lastDialog().confirm();
		await settle();

		expect(h.calls).toEqual(["patch I01", "execute I01"]);
		expect(h.deps.patchAction).toHaveBeenCalledWith(DOC_PATH, "I01", {
			expected_line: "up:: [[Home]] [[Mine]]",
		});
		expect(h.deps.executeAction).toHaveBeenCalledWith(DOC_PATH, "I01");
		expect(groupOf(h.view, "I01")).toBe("Applied");
		expect(badge(h.view, "I01")).toBe("applied");
		expect(card(h.view, "I01").querySelector(".hashi-if-refusal")).toBeNull();
	});

	it("keeps the other cards' outcomes after the single-action run", async () => {
		const h = await opened();

		press(h.view, "I01", "Apply anyway");
		await lastDialog().confirm();
		await settle();

		// The run reported on I01 alone; I04 is still the refusal it was.
		expect(badge(h.view, "I04")).toBe("refused");
		expect(cardButton(h.view, "I04", "Drop")).not.toBeNull();
		expect(badge(h.view, "I03")).toBe("failed");
	});

	it("writes nothing when the note changed between show and confirm, and shows the new text (F6-AC4)", async () => {
		const h = await opened();

		press(h.view, "I01", "Apply anyway");
		h.notes.set(TOPIC, "# Topic\nup:: [[Changed]] [[Again]]\n");
		await lastDialog().confirm();
		await settle();

		expect(h.calls).toEqual([]);
		expect(paneTexts(h.view, "I01")[0]).toBe("up:: [[Changed]] [[Again]]");
		const live = status(h.view, "I01");
		expect(live?.textContent).toBe("The note changed again — review the new text.");
		expect(live?.getAttribute("role")).toBe("status");
		expect(live?.getAttribute("aria-live")).toBe("polite");
		expect(badge(h.view, "I01")).toBe("refused");
	});

	it("never writes the confirm-time text as the expectation: the guard decides (F6-AC4)", async () => {
		const h = await opened();
		// The note changes after the panel's own re-read, while the run starts:
		// only the handler's guard can see it, and it refuses.
		h.deps.executeAction.mockImplementation(async () => {
			h.calls.push("execute I01");
			h.notes.set(TOPIC, "# Topic\nup:: [[Late]] [[Edit]]\n");
			return REFUSED_I01;
		});

		press(h.view, "I01", "Apply anyway");
		await lastDialog().confirm();
		await settle();

		expect(h.deps.patchAction).toHaveBeenCalledTimes(1);
		expect(h.deps.patchAction).toHaveBeenCalledWith(DOC_PATH, "I01", {
			expected_line: "up:: [[Home]] [[Mine]]",
		});
		expect(paneTexts(h.view, "I01")[0]).toBe("up:: [[Late]] [[Edit]]");
		expect(status(h.view, "I01")?.textContent).toBe("The note changed again — review the new text.");
		expect(groupOf(h.view, "I01")).toBe("Needs repair");
	});

	it("says to apply the set when the action's own dependency is pending", async () => {
		const h = await opened();
		h.deps.executeAction.mockResolvedValue({ kind: "skipped-dependency", dependsOn: "I00" });

		press(h.view, "I01", "Apply anyway");
		await lastDialog().confirm();
		await settle();

		expect(status(h.view, "I01")?.textContent).toBe("Run its dependencies first by applying the set");
		expect(cardButton(h.view, "I01", "Apply anyway")).not.toBeNull();
	});

	it("shows the reason of any other failure", async () => {
		const h = await opened();
		h.deps.executeAction.mockResolvedValue({ kind: "failed", reason: "Execution already in progress" });

		press(h.view, "I01", "Apply anyway");
		await lastDialog().confirm();
		await settle();

		expect(status(h.view, "I01")?.textContent).toBe("Execution already in progress");
		expect(badge(h.view, "I01")).toBe("refused");
	});

	it("reloads and says so when the expectation cannot be written", async () => {
		const h = await opened();
		h.deps.patchAction.mockRejectedValue(new Error('markActionFields: no action with id "I01"'));
		const loadsBefore = h.load.mock.calls.length;

		press(h.view, "I01", "Apply anyway");
		await lastDialog().confirm();
		await settle();

		expect(h.deps.executeAction).not.toHaveBeenCalled();
		expect(h.load.mock.calls.length).toBe(loadsBefore + 1);
		expect(status(h.view, "I01")?.textContent).toBe(
			"The instruction set changed on disk — nothing was applied. This is its current state.",
		);
	});

	it("shows the applied card when the action was applied meanwhile (skipped-already)", async () => {
		const h = await opened();
		h.deps.executeAction.mockImplementation(async (docPath, id) => {
			patchOnDisk(h, docPath, id, { applied: true });
			return { kind: "skipped-already" };
		});

		press(h.view, "I01", "Apply anyway");
		await lastDialog().confirm();
		await settle();

		expect(groupOf(h.view, "I01")).toBe("Applied");
	});

	it("ends in a clear empty state when the clean-up trashed the set", async () => {
		const h = await opened();
		h.deps.executeAction.mockImplementation(async (docPath) => {
			h.sets.delete(docPath);
			return { kind: "applied" };
		});

		press(h.view, "I01", "Apply anyway");
		await lastDialog().confirm();
		await settle();

		const text = h.view.contentEl.textContent ?? "";
		expect(text).toContain("Applied. That was the last open change");
		expect(text).not.toContain("Couldn't load instruction set");
		expect(h.view.contentEl.querySelector(".hashi-if-card")).toBeNull();
		expect(h.view.getState()).toEqual({ docPath: "" });
	});

	it("freezes the document while the action runs", async () => {
		const h = await opened();
		const run = deferred<ActionOutcome>();
		h.deps.executeAction.mockReturnValue(run.promise);

		press(h.view, "I01", "Apply anyway");
		void lastDialog().confirm();
		await settle();

		expect(cardButton(h.view, "I04", "Drop")?.disabled).toBe(true);
		expect(hint(h.view, "I04")).toBe("A run is in progress");
		const leafButtons = Array.from(
			h.view.contentEl.querySelectorAll<HTMLButtonElement>(".hashi-se-leaf-actions button"),
		);
		expect(leafButtons.every((b) => b.disabled)).toBe(true);

		run.resolve(REFUSED_I01);
		await settle();
		expect(cardButton(h.view, "I04", "Drop")?.disabled).toBe(false);
	});
});

describe("Instruction Fixer — text between the first two --- lines (#257)", () => {
	it("shows that text beside Tomo's proposal and offers Apply anyway and Drop", async () => {
		const h = await opened([I06]);

		expect(paneTexts(h.view, "I06")).toEqual(["A paragraph\nstatus: x", "(delete this note)"]);
		expect(card(h.view, "I06").querySelector(".hashi-if-refusal-head")?.textContent).toBe(
			`Text between the first two --- lines — ${TOP_NOTE}`,
		);
		expect(cardButton(h.view, "I06", "Apply anyway")?.disabled).toBe(false);
		expect(cardButton(h.view, "I06", "Drop")?.disabled).toBe(false);
	});

	it("asks before deleting, in its own words", async () => {
		const h = await opened([I06]);

		press(h.view, "I06", "Apply anyway");
		await settle();

		expect(lastDialog().message).toBe(
			`Delete ${TOP_NOTE} with the text between its first two --- lines? Only this note is deleted. ` +
				"Changes that depend on it wait for the next run.",
		);
		expect(h.calls).toEqual([]);
	});

	it("on confirm writes nothing to the set and runs the action with the shown text accepted", async () => {
		const h = await opened([I06]);

		press(h.view, "I06", "Apply anyway");
		await lastDialog().confirm();
		await settle();

		expect(h.calls).toEqual(["execute I06"]);
		expect(h.deps.patchAction).not.toHaveBeenCalled();
		expect(h.deps.executeAction).toHaveBeenCalledWith(DOC_PATH, "I06", {
			acceptedTextAtTop: "A paragraph\nstatus: x",
		});
	});

	it("runs nothing when the text changed between show and confirm", async () => {
		const h = await opened([I06]);

		press(h.view, "I06", "Apply anyway");
		h.notes.set(TOP_NOTE, "---\nAnother paragraph\n---\nBody\n");
		await lastDialog().confirm();
		await settle();

		expect(h.calls).toEqual([]);
		expect(paneTexts(h.view, "I06")[0]).toBe("Another paragraph");
	});

	it("shows the other guard's refusal when the run refuses on the body hash, not the old one again", async () => {
		const h = await opened([I06]);
		h.deps.executeAction.mockImplementation(async () => {
			h.calls.push("execute I06");
			return {
				kind: "failed",
				reason: refusalReason("delete_source", "expected_body_sha256", TOP_NOTE),
				refusal: { field: "expected_body_sha256", path: TOP_NOTE },
			};
		});

		press(h.view, "I06", "Apply anyway");
		await lastDialog().confirm();
		await settle();

		expect(h.calls).toEqual(["execute I06"]);
		expect(card(h.view, "I06").querySelector(".hashi-if-refusal-head")?.textContent).not.toBe(
			`Text between the first two --- lines — ${TOP_NOTE}`,
		);
		expect(status(h.view, "I06")?.textContent).toBe("Refused again by another check — review what it shows now.");

		// A second Apply anyway answers the hash guard: no text-at-top acceptance.
		press(h.view, "I06", "Apply anyway");
		await lastDialog().confirm();
		await settle();
		expect(h.deps.executeAction).toHaveBeenLastCalledWith(DOC_PATH, "I06");
	});

	it("drops it like any other refusal", async () => {
		const h = await opened([I06]);

		press(h.view, "I06", "Drop");
		await settle();

		expect(h.calls).toEqual(["drop I06"]);
	});
});

describe("Instruction Fixer — Drop", () => {
	it("drops without asking, mutes the card and shows its dependents as skipped (F6-AC5)", async () => {
		const h = await opened();

		press(h.view, "I01", "Drop");
		await settle();

		expect(dialogs).toEqual([]);
		expect(h.calls).toEqual(["drop I01"]);
		expect(h.deps.dropAction).toHaveBeenCalledWith(DOC_PATH, "I01");
		expect(groupOf(h.view, "I01")).toBe("Dropped");
		expect(badge(h.view, "I01")).toBe("dropped");
		expect(card(h.view, "I01").classList.contains("hashi-if-card--readonly")).toBe(true);
		expect(card(h.view, "I01").querySelector(".hashi-if-refusal-dropped")?.textContent).toBe(
			"You dropped this change. It will not be attempted again.",
		);
		// The stale refusal is neither offered nor explained again.
		expect(card(h.view, "I01").querySelector(".hashi-if-refusal")).toBeNull();
		expect(card(h.view, "I01").textContent).not.toContain("changed since Tomo read it");
		expect(card(h.view, "I01").textContent).not.toContain("Changed since Tomo read it");
		// Its dependent says what the next run will do with it.
		expect(card(h.view, "I02").querySelector(".hashi-if-refusal-skipped")?.textContent).toBe(
			"Skipped in every run: it depends on I01, which you dropped.",
		);
		expect(card(h.view, "I03").querySelector(".hashi-if-refusal-skipped")).toBeNull();
	});

	it("drops an absent-marker refusal too", async () => {
		const h = await opened();

		press(h.view, "I04", "Drop");
		await settle();

		expect(h.deps.dropAction).toHaveBeenCalledWith(DOC_PATH, "I04");
		expect(groupOf(h.view, "I04")).toBe("Dropped");
	});

	it("drops a refused frontmatter edit (F6-AC5)", async () => {
		const h = await opened([I01, I05]);

		press(h.view, "I05", "Drop");
		await settle();

		expect(dialogs).toEqual([]);
		expect(h.calls).toEqual(["drop I05"]);
		expect(h.sets.get(DOC_PATH)?.actions.find((a) => a.id === "I05")).toMatchObject({ dropped: true });
		expect(groupOf(h.view, "I05")).toBe("Dropped");
		expect(badge(h.view, "I05")).toBe("dropped");
		// The other refusal is still there to decide.
		expect(cardButton(h.view, "I01", "Drop")?.disabled).toBe(false);
	});

	it("never starts Apply anyway for a Drop-only decision", async () => {
		const h = await opened([I01, I05]);

		// No button leads here; the handler refuses on its own.
		(h.view as unknown as { decisions: { applyAnyway(id: string): void } }).decisions.applyAnyway("I05");
		await settle();

		expect(dialogs).toEqual([]);
		expect(h.calls).toEqual([]);
	});

	it("reloads and shows the current state when the writer answers false", async () => {
		const h = await opened();
		h.deps.dropAction.mockImplementation(async (docPath, id) => {
			// Applied meanwhile: the writer refuses, the file says applied.
			patchOnDisk(h, docPath, id, { applied: true });
			return false;
		});

		press(h.view, "I01", "Drop");
		await settle();

		expect(groupOf(h.view, "I01")).toBe("Applied");
		expect(status(h.view, "I01")?.textContent).toBe(
			"This change could not be dropped. This is its current state.",
		);
	});

	it("reloads and says why when the set cannot be read", async () => {
		const h = await opened();
		h.deps.dropAction.mockRejectedValue(new Error("Unexpected token"));
		const loadsBefore = h.load.mock.calls.length;

		press(h.view, "I01", "Drop");
		await settle();

		expect(h.load.mock.calls.length).toBe(loadsBefore + 1);
		expect(status(h.view, "I01")?.textContent).toBe("Couldn't drop this change: Unexpected token");
		expect(groupOf(h.view, "I01")).toBe("Needs repair");
	});
});

describe("Instruction Fixer — decisions are disabled while the set is busy", () => {
	it("while the Fixer has unsaved repairs", async () => {
		const h = await opened();

		press(h.view, "I03", "dirty");

		expect(cardButton(h.view, "I01", "Apply anyway")?.disabled).toBe(true);
		expect(cardButton(h.view, "I01", "Drop")?.disabled).toBe(true);
		expect(hint(h.view, "I01")).toBe("Save your repairs first");
		press(h.view, "I01", "Apply anyway");
		press(h.view, "I01", "Drop");
		await settle();
		expect(dialogs).toEqual([]);
		expect(h.calls).toEqual([]);
	});

	it("while a run is active", async () => {
		const h = await opened();
		const run = deferred<void>();
		h.rerun.mockReturnValue(run.promise);

		const rerunButton = Array.from(h.view.contentEl.querySelectorAll("button")).find(
			(b) => b.textContent === "Re-run",
		);
		rerunButton?.click();
		await settle();

		expect(cardButton(h.view, "I01", "Apply anyway")?.disabled).toBe(true);
		expect(cardButton(h.view, "I01", "Drop")?.disabled).toBe(true);
		expect(hint(h.view, "I01")).toBe("A run is in progress");

		run.resolve();
		await settle();
	});

	it("while a save is in flight", async () => {
		const h = await opened();
		const saving = deferred<void>();
		h.save.mockReturnValue(saving.promise);

		press(h.view, "I03", "dirty");
		const saveButton = Array.from(h.view.contentEl.querySelectorAll("button")).find(
			(b) => b.textContent === "Save",
		);
		saveButton?.click();
		await settle();

		expect(cardButton(h.view, "I01", "Drop")?.disabled).toBe(true);
		expect(hint(h.view, "I01")).toBe("Saving your repairs");

		saving.resolve();
		await settle();
		expect(cardButton(h.view, "I01", "Drop")?.disabled).toBe(false);
	});

	it("does not start a decision the dialog was opened for once the set became busy", async () => {
		const h = await opened();

		press(h.view, "I01", "Apply anyway");
		press(h.view, "I03", "dirty");
		await lastDialog().confirm();
		await settle();

		expect(h.calls).toEqual([]);
	});

	it("writes no expectation when a run started elsewhere while the dialog was open", async () => {
		const h = await opened();
		const loadsBefore = h.load.mock.calls.length;

		press(h.view, "I01", "Apply anyway");
		// A run of the set started from the command palette, not from this leaf.
		h.deps.runActive.mockReturnValue(true);
		await lastDialog().confirm();
		await settle();

		expect(h.calls).toEqual([]);
		expect(h.deps.patchAction).not.toHaveBeenCalled();
		expect(h.deps.executeAction).not.toHaveBeenCalled();
		expect(h.sets.get(DOC_PATH)?.actions[0]).toEqual(I01);
		expect(status(h.view, "I01")?.textContent).toBe(
			"A run is in progress — nothing was applied. Try again when it is done.",
		);
		expect(badge(h.view, "I01")).toBe("refused");
		expect(h.load.mock.calls.length).toBe(loadsBefore + 1);
		// The freeze is lifted: the decision can be taken again.
		h.deps.runActive.mockReturnValue(false);
		expect(cardButton(h.view, "I01", "Apply anyway")?.disabled).toBe(false);
	});

	it("writes no expectation when a run started during the confirm-time read", async () => {
		const h = await opened();
		press(h.view, "I01", "Apply anyway");
		const reading = deferred<string>();
		h.deps.readNote.mockReturnValueOnce(reading.promise);

		const confirming = lastDialog().confirm();
		await settle();
		h.deps.runActive.mockReturnValue(true);
		reading.resolve(h.notes.get(TOPIC) ?? "");
		await confirming;
		await settle();

		expect(h.calls).toEqual([]);
		expect(status(h.view, "I01")?.textContent).toBe(
			"A run is in progress — nothing was applied. Try again when it is done.",
		);
	});

	it("drops nothing when a run started elsewhere is active at the click", async () => {
		const h = await opened();
		const loadsBefore = h.load.mock.calls.length;
		// A run of the set started from the command palette, not from this
		// leaf: the view's own busy state does not know it. Applying the
		// action there would put `applied` next to this `dropped`.
		h.deps.runActive.mockReturnValue(true);

		press(h.view, "I01", "Drop");
		await settle();

		expect(h.calls).toEqual([]);
		expect(h.deps.dropAction).not.toHaveBeenCalled();
		expect(h.sets.get(DOC_PATH)?.actions[0]).toEqual(I01);
		expect(status(h.view, "I01")?.textContent).toBe(
			"A run is in progress — nothing was dropped. Try again when it is done.",
		);
		expect(badge(h.view, "I01")).toBe("refused");
		expect(h.load.mock.calls.length).toBe(loadsBefore + 1);
		// The freeze is lifted: the decision can be taken again, and works.
		h.deps.runActive.mockReturnValue(false);
		expect(cardButton(h.view, "I01", "Drop")?.disabled).toBe(false);
		press(h.view, "I01", "Drop");
		await settle();
		expect(h.calls).toEqual(["drop I01"]);
		expect(badge(h.view, "I01")).toBe("dropped");
	});

	it("asks whether a run is active right before the drop is written", async () => {
		const h = await opened();
		const order: string[] = [];
		h.deps.runActive.mockImplementation(() => {
			order.push("runActive");
			return false;
		});
		h.deps.dropAction.mockImplementation(async () => {
			order.push("dropAction");
			return true;
		});

		press(h.view, "I01", "Drop");
		// No await in between: the write starts in the same tick as the click.
		expect(order).toEqual(["runActive", "dropAction"]);
		await settle();
	});

	it("refuses a re-run while a decision is being carried out", async () => {
		const h = await opened();
		const dropping = deferred<boolean>();
		h.deps.dropAction.mockReturnValue(dropping.promise);

		press(h.view, "I01", "Drop");
		await settle();
		const rerunButton = Array.from(h.view.contentEl.querySelectorAll<HTMLButtonElement>("button")).find(
			(b) => b.textContent === "Re-run",
		);
		expect(rerunButton?.disabled).toBe(true);

		dropping.resolve(false);
		await settle();
		expect(h.rerun).not.toHaveBeenCalled();
	});
});

describe("Instruction Fixer — a decision that outlives its document", () => {
	async function retarget(h: Harness): Promise<void> {
		await h.view.setState({ docPath: OTHER_DOC }, { history: false });
		await settle();
	}

	function showsOtherDoc(h: Harness): void {
		expect(h.view.contentEl.querySelector('.hashi-if-card[data-action-id="I50"]')).not.toBeNull();
		expect(h.view.contentEl.querySelector('.hashi-if-card[data-action-id="I01"]')).toBeNull();
		expect(h.view.contentEl.querySelector(".hashi-if-refusal-status")).toBeNull();
	}

	it("writes nothing when the leaf was retargeted while the dialog was open", async () => {
		const h = await opened();

		press(h.view, "I01", "Apply anyway");
		await retarget(h);
		await lastDialog().confirm();
		await settle();

		expect(h.calls).toEqual([]);
		showsOtherDoc(h);
	});

	it("does not carry a confirmation over to a same-id action of another set", async () => {
		const h = await opened();

		press(h.view, "I01", "Apply anyway");
		await h.view.setState({ docPath: TWIN_DOC }, { history: false });
		await settle();
		await lastDialog().confirm();
		await settle();

		expect(h.calls).toEqual([]);
		expect(cardButton(h.view, "I01", "Apply anyway")?.disabled).toBe(false);
	});

	it("writes nothing when the leaf was retargeted during the confirm-time read", async () => {
		const h = await opened();
		const read = deferred<string>();
		press(h.view, "I01", "Apply anyway");
		h.deps.readNote.mockReturnValueOnce(read.promise);

		void lastDialog().confirm();
		await settle();
		await retarget(h);
		read.resolve(h.notes.get(TOPIC) ?? "");
		await settle();

		expect(h.calls).toEqual([]);
		showsOtherDoc(h);
	});

	it("does not run the action when the leaf was retargeted while the expectation was written", async () => {
		const h = await opened();
		const patched = deferred<void>();
		h.deps.patchAction.mockReturnValue(patched.promise);

		press(h.view, "I01", "Apply anyway");
		void lastDialog().confirm();
		await settle();
		await retarget(h);
		patched.resolve();
		await settle();

		expect(h.deps.executeAction).not.toHaveBeenCalled();
		showsOtherDoc(h);
	});

	it("neither reloads nor renders over the new document when the run ends after a retarget", async () => {
		const h = await opened();
		const run = deferred<ActionOutcome>();
		h.deps.executeAction.mockReturnValue(run.promise);

		press(h.view, "I01", "Apply anyway");
		void lastDialog().confirm();
		await settle();
		await retarget(h);
		const loadsAfterRetarget = h.load.mock.calls.length;
		run.resolve(REFUSED_I01);
		await settle();

		expect(h.load.mock.calls.length).toBe(loadsAfterRetarget);
		showsOtherDoc(h);
		// The freeze is leaf state: the new document's buttons work again.
		const revert = Array.from(h.view.contentEl.querySelectorAll<HTMLButtonElement>("button")).find(
			(b) => b.textContent === "Revert",
		);
		expect(revert?.disabled).toBe(false);
	});

	it("does not put the clean-up end state over the new document", async () => {
		const h = await opened();
		const run = deferred<ActionOutcome>();
		h.deps.executeAction.mockReturnValue(run.promise);

		press(h.view, "I01", "Apply anyway");
		void lastDialog().confirm();
		await settle();
		await retarget(h);
		h.sets.delete(DOC_PATH);
		run.resolve({ kind: "applied" });
		await settle();

		showsOtherDoc(h);
		expect(h.view.getState()).toEqual({ docPath: OTHER_DOC });
	});

	it("does not put the clean-up end state over a document opened while the set was looked for", async () => {
		const h = await opened();
		const exists = deferred<boolean>();
		h.deps.docExists.mockReturnValue(exists.promise);

		press(h.view, "I01", "Apply anyway");
		void lastDialog().confirm();
		await settle();
		await retarget(h);
		exists.resolve(false);
		await settle();

		showsOtherDoc(h);
		expect(h.view.getState()).toEqual({ docPath: OTHER_DOC });
	});

	it("neither reloads nor renders when a drop ends after a retarget", async () => {
		const h = await opened();
		const dropping = deferred<boolean>();
		h.deps.dropAction.mockReturnValue(dropping.promise);

		press(h.view, "I01", "Drop");
		await settle();
		await retarget(h);
		const loadsAfterRetarget = h.load.mock.calls.length;
		dropping.resolve(false);
		await settle();

		expect(h.load.mock.calls.length).toBe(loadsAfterRetarget);
		showsOtherDoc(h);
	});

	it("drops a late read of a note the leaf no longer shows", async () => {
		const h = makeHarness();
		const read = deferred<string>();
		h.deps.readNote.mockReturnValueOnce(read.promise);
		await h.view.onOpen();
		await settle();

		await retarget(h);
		read.resolve("# Topic\nup:: [[Late]]\n");
		await settle();

		showsOtherDoc(h);
	});
});
