/**
 * Unit tests for the refusal panel (spec 009 T5.3): which decision a card
 * offers, what the panel reads as the current text of each guarded kind, and
 * the panel's DOM. The view's Apply anyway / Drop flows are in
 * `InstructionFixerView.decisions.test.ts`.
 *
 * [ref: PRD/F6-AC2, F6-AC8; SDD/User Interface & UX]
 */

import "obsidian";
import { describe, expect, it, vi } from "vitest";

import { canonicalBody, sha256Hex } from "../../../../src/actions/guards/canonical";
import { refusalReason } from "../../../../src/actions/guards/refusal";
import type { ActionOutcome } from "../../../../src/executor/state";
import type { Action } from "../../../../src/schema/types";
import {
	decisionBlockReason,
	proposalText,
	readCurrent,
	refusalDecisionFor,
	renderRefusalPanel,
	type ReadableDecision,
	type RefusalDecision,
	type RefusalPanelContext,
	type RefusalReading,
} from "../../../../src/ui/instruction-fixer/refusalPanel";

// --- fixtures ----------------------------------------------------------------

const RELATIONSHIP: Action = {
	action: "add_relationship",
	id: "I01",
	target_moc_path: "notes/Topic.md",
	marker: "up::",
	line: "up:: [[Home]] [[Hub]]",
	expected_line: "up:: [[Home]]",
};

const TRACKER: Action = {
	action: "update_tracker",
	id: "I02",
	daily_note_path: "daily/2026-03-01.md",
	date: "2026-03-01",
	field: "mood",
	value: 7,
	syntax: "inline_field",
	expected_value: "5",
};

const BLOCK: Action = {
	action: "replace_between_markers",
	id: "I03",
	target_path: "weekly/2026-W13.md",
	start_marker: "%% tomo:s1 %%",
	end_marker: "%% /tomo:s1 %%",
	content: "- new one\n- new two",
	expected_block_sha256: "0".repeat(64),
};

const SECTION: Action = {
	action: "replace_section",
	id: "I04",
	target_path: "notes/Board.md",
	anchor: { type: "heading", value: "Summary" },
	content: "Rewritten body",
	expected_section_sha256: "0".repeat(64),
};

const DELETION: Action = {
	action: "delete_source",
	id: "I05",
	source_path: "inbox/Kanban.md",
	reason: "moved",
	depends_on: [],
	expected_body_sha256: "0".repeat(64),
};

const INSERT: Action = {
	action: "insert_under_marker",
	id: "I06",
	target_path: "notes/Board.md",
	anchor: { type: "heading", value: "Log" },
	placement: "inside",
	content: "tomo:: [[Kanban]]",
	expected_absent_marker: "tomo::",
};

const FRONTMATTER: Action = {
	action: "edit_frontmatter",
	id: "I09",
	path: "notes/Board.md",
	property: "status",
	operation: "set",
	value: "done",
	expected: "open",
};

const FRONTMATTER_REMOVE: Action = {
	action: "edit_frontmatter",
	id: "I10",
	path: "notes/Board.md",
	property: "status",
	operation: "remove",
	expected: "open",
};

function refused(action: Action, field: string, path: string): ActionOutcome {
	return {
		kind: "failed",
		reason: refusalReason(action.action as "add_relationship", field as "expected_line", path),
		refusal: { field, path },
	};
}

function decisionOf(action: Action, field: string, path: string): RefusalDecision {
	const decision = refusalDecisionFor(action, refused(action, field, path), "editable");
	if (decision === null) throw new Error(`no decision for ${action.id}`);
	return decision;
}

/** A decision whose panel reads the note; the Drop-only variant reads nothing. */
function readableOf(action: Action, field: string, path: string): ReadableDecision {
	const decision = decisionOf(action, field, path);
	if (decision.kind === "drop-only") throw new Error(`${action.id} reads no current text`);
	return decision;
}

const reader =
	(notes: Record<string, string>) =>
	async (path: string): Promise<string> => {
		const content = notes[path];
		if (content === undefined) throw new Error(`File not found: ${path}`);
		return content;
	};

function ready(reading: RefusalReading): { text: string; value: string } {
	if (reading.status !== "ready") throw new Error(`reading is ${reading.status}`);
	return reading.observed;
}

// --- refusalDecisionFor --------------------------------------------------------

describe("refusalDecisionFor", () => {
	it("offers the text-at-top decision for a delete_source refused on text_at_top (#257)", () => {
		expect(decisionOf(DELETION, "text_at_top", "inbox/Kanban.md")).toEqual({
			kind: "text-at-top",
			path: "inbox/Kanban.md",
		});
	});

	it("offers the expectation decision for a refused guarded action", () => {
		const decision = decisionOf(RELATIONSHIP, "expected_line", "notes/Topic.md");
		expect(decision.kind).toBe("expectation");
		expect(decision.path).toBe("notes/Topic.md");
	});

	it("offers no decision for a failure without a refusal marker (F6-AC8)", () => {
		const locateFailure: ActionOutcome = { kind: "failed", reason: "Marker not found: up::" };
		expect(refusalDecisionFor(RELATIONSHIP, locateFailure, "editable")).toBeNull();
	});

	it("offers the drop-only decision for an expected_absent_marker refusal (F6-AC8)", () => {
		const decision = decisionOf(INSERT, "expected_absent_marker", "notes/Board.md");
		expect(decision).toEqual({ kind: "absent-marker", path: "notes/Board.md", marker: "tomo::" });
	});

	it("offers no decision for any gate but editable (applied, dropped, no signal)", () => {
		const outcome = refused(RELATIONSHIP, "expected_line", "notes/Topic.md");
		expect(refusalDecisionFor(RELATIONSHIP, outcome, "dropped")).toBeNull();
		expect(refusalDecisionFor(RELATIONSHIP, outcome, "frozen-applied")).toBeNull();
		expect(refusalDecisionFor(RELATIONSHIP, outcome, "read-only-no-signal")).toBeNull();
	});

	it("offers Drop alone for a refusal it has no text to show for: a frontmatter edit (F6-AC5, F6-AC7)", () => {
		expect(decisionOf(FRONTMATTER, "expected", "notes/Board.md")).toEqual({
			kind: "drop-only",
			path: "notes/Board.md",
			field: "expected",
		});
		const absent: Action = { ...FRONTMATTER_REMOVE, expected_absent: true };
		expect(decisionOf(absent, "expected_absent", "notes/Board.md").kind).toBe("drop-only");
	});

	it("offers Drop alone for any other refusal no variant handles, whatever the kind", () => {
		// The expectation the refusal names is gone from the action.
		const { expected_line: _gone, ...unguarded } = RELATIONSHIP as Action & { expected_line: string };
		expect(
			refusalDecisionFor(unguarded as Action, refused(RELATIONSHIP, "expected_line", "notes/Topic.md"), "editable"),
		).toEqual({ kind: "drop-only", path: "notes/Topic.md", field: "expected_line" });
		// A refusal on a field this build knows no panel for.
		expect(decisionOf(INSERT, "expected_something_new", "notes/Board.md").kind).toBe("drop-only");
	});

	it("offers no Drop-only decision without a refusal marker or behind a closed gate", () => {
		const plain: ActionOutcome = { kind: "failed", reason: "Property not found" };
		expect(refusalDecisionFor(FRONTMATTER, plain, "editable")).toBeNull();
		const outcome = refused(FRONTMATTER, "expected", "notes/Board.md");
		expect(refusalDecisionFor(FRONTMATTER, outcome, "dropped")).toBeNull();
		expect(refusalDecisionFor(FRONTMATTER, outcome, "frozen-applied")).toBeNull();
	});

	it("offers no decision without an outcome", () => {
		expect(refusalDecisionFor(RELATIONSHIP, null, "editable")).toBeNull();
	});
});

// --- readCurrent ---------------------------------------------------------------

describe("readCurrent — the live current text per guarded kind (F6-AC2)", () => {
	it("add_relationship: the found marker line, also inside a callout", async () => {
		const decision = readableOf(RELATIONSHIP, "expected_line", "notes/Topic.md");
		const plain = await readCurrent(
			reader({ "notes/Topic.md": "# Topic\nup:: [[Home]] [[Mine]]\n" }),
			RELATIONSHIP,
			decision,
		);
		expect(ready(plain).text).toBe("up:: [[Home]] [[Mine]]");

		const callout = await readCurrent(
			reader({ "notes/Topic.md": "> [!info]\n> - up:: [[Home]] [[Mine]]\n" }),
			RELATIONSHIP,
			decision,
		);
		expect(ready(callout).text).toBe("up:: [[Home]] [[Mine]]");
	});

	it("update_tracker: the value, and an empty value as the empty string", async () => {
		const decision = readableOf(TRACKER, "expected_value", "daily/2026-03-01.md");
		const set = await readCurrent(
			reader({ "daily/2026-03-01.md": "# Day\nmood:: 4\n" }),
			TRACKER,
			decision,
		);
		expect(ready(set).text).toBe("4");

		const empty = await readCurrent(
			reader({ "daily/2026-03-01.md": "# Day\nmood::\n" }),
			TRACKER,
			decision,
		);
		expect(ready(empty).text).toBe("");
	});

	it("replace_between_markers: the block between the markers", async () => {
		const decision = readableOf(BLOCK, "expected_block_sha256", "weekly/2026-W13.md");
		const reading = await readCurrent(
			reader({
				"weekly/2026-W13.md": "# Week\n%% tomo:s1 %%\n- mine one\n- mine two\n%% /tomo:s1 %%\n",
			}),
			BLOCK,
			decision,
		);
		expect(ready(reading).text).toBe("- mine one\n- mine two");
		expect(ready(reading).value).toBe(sha256Hex("- mine one\n- mine two"));
	});

	it("replace_section: the section body", async () => {
		const decision = readableOf(SECTION, "expected_section_sha256", "notes/Board.md");
		const reading = await readCurrent(
			reader({ "notes/Board.md": "# Board\n## Summary\nmy words\n## Next\nmore\n" }),
			SECTION,
			decision,
		);
		expect(ready(reading).text).toContain("my words");
		expect(ready(reading).text).not.toContain("more");
	});

	it("delete_source: the source's body, hashed as the handler hashes it", async () => {
		const decision = readableOf(DELETION, "expected_body_sha256", "inbox/Kanban.md");
		const content = "# Kanban\n\nedited by me\n";
		const reading = await readCurrent(reader({ "inbox/Kanban.md": content }), DELETION, decision);
		expect(ready(reading).text).toBe(canonicalBody(content));
		expect(ready(reading).value).toBe(sha256Hex(canonicalBody(content)));
	});

	it("delete_source on text_at_top: the lines between the fences, without the CRLF ends (#257)", async () => {
		const decision = readableOf(DELETION, "text_at_top", "inbox/Kanban.md");
		const content = "---\r\nMy note\r\ntags: a\r\n---\r\nBody\r\n";
		const reading = await readCurrent(reader({ "inbox/Kanban.md": content }), DELETION, decision);
		expect(ready(reading)).toEqual({ text: "My note\ntags: a", value: "My note\ntags: a" });
	});

	it("insert_under_marker: the existing marker line", async () => {
		const decision = readableOf(INSERT, "expected_absent_marker", "notes/Board.md");
		const reading = await readCurrent(
			reader({ "notes/Board.md": "# Board\n## Log\n- tomo:: [[Mine]]\n" }),
			INSERT,
			decision,
		);
		expect(ready(reading).text).toBe("tomo:: [[Mine]]");
	});

	it("reads a CRLF note as the handler does", async () => {
		const decision = readableOf(RELATIONSHIP, "expected_line", "notes/Topic.md");
		const reading = await readCurrent(
			reader({ "notes/Topic.md": "# Topic\r\nup:: [[Home]] [[Mine]]\r\n" }),
			RELATIONSHIP,
			decision,
		);
		expect(ready(reading).text).toBe("up:: [[Home]] [[Mine]]");
	});

	it("answers not-found when the guarded place is no longer in the note", async () => {
		const decision = readableOf(RELATIONSHIP, "expected_line", "notes/Topic.md");
		const reading = await readCurrent(reader({ "notes/Topic.md": "# Topic\n" }), RELATIONSHIP, decision);
		expect(reading.status).toBe("not-found");
	});

	it("answers unreadable instead of throwing when the note cannot be read", async () => {
		const decision = readableOf(DELETION, "expected_body_sha256", "inbox/Kanban.md");
		const reading = await readCurrent(reader({}), DELETION, decision);
		expect(reading.status).toBe("unreadable");
	});
});

// --- proposalText --------------------------------------------------------------

describe("proposalText", () => {
	it("names what Tomo proposes for each guarded kind", () => {
		expect(proposalText(RELATIONSHIP)).toBe("up:: [[Home]] [[Hub]]");
		expect(proposalText(TRACKER)).toBe("7");
		expect(proposalText(BLOCK)).toBe("- new one\n- new two");
		expect(proposalText(SECTION)).toBe("Rewritten body");
		expect(proposalText(DELETION)).toBe("(delete this note)");
		expect(proposalText(INSERT)).toBe("tomo:: [[Kanban]]");
	});
});

// --- decisionBlockReason ---------------------------------------------------------

describe("decisionBlockReason", () => {
	it("is null when nothing blocks a decision", () => {
		expect(decisionBlockReason({ running: false, saving: false, dirty: false })).toBeNull();
	});

	it("names the run, the save and the unsaved repairs", () => {
		expect(decisionBlockReason({ running: true, saving: false, dirty: true })).toBe(
			"A run is in progress",
		);
		expect(decisionBlockReason({ running: false, saving: true, dirty: true })).toBe(
			"Saving your repairs",
		);
		expect(decisionBlockReason({ running: false, saving: false, dirty: true })).toBe(
			"Save your repairs first",
		);
	});
});

// --- renderRefusalPanel ----------------------------------------------------------

interface Rendered {
	readonly root: HTMLElement;
	readonly ctx: RefusalPanelContext;
}

function renderPanel(
	action: Action,
	decision: RefusalDecision,
	overrides: Partial<RefusalPanelContext> = {},
): Rendered {
	const root = document.createElement("div");
	const ctx: RefusalPanelContext = {
		decision,
		reading: { status: "ready", observed: { text: "up:: [[Home]] [[Mine]]", value: "v" }, readAt: Date.now() },
		blocked: null,
		onRefresh: vi.fn<() => void>(),
		onApplyAnyway: vi.fn<() => void>(),
		onDrop: vi.fn<() => void>(),
		...overrides,
	};
	renderRefusalPanel(root, action, ctx);
	return { root, ctx };
}

function button(root: HTMLElement, text: string): HTMLButtonElement | null {
	return (
		(Array.from(root.querySelectorAll("button")).find((b) => b.textContent === text) as
			| HTMLButtonElement
			| undefined) ?? null
	);
}

function paneTexts(root: HTMLElement): { titles: string[]; texts: string[] } {
	return {
		titles: Array.from(root.querySelectorAll(".hashi-if-refusal-pane-title")).map((el) => el.textContent ?? ""),
		texts: Array.from(root.querySelectorAll(".hashi-if-refusal-text")).map((el) => el.textContent ?? ""),
	};
}

describe("renderRefusalPanel", () => {
	const relationship = decisionOf(RELATIONSHIP, "expected_line", "notes/Topic.md");

	it("puts the current text and Tomo's proposal side by side, current first", () => {
		const { root } = renderPanel(RELATIONSHIP, relationship);
		expect(paneTexts(root)).toEqual({
			titles: ["Current in note", "Tomo proposes"],
			texts: ["up:: [[Home]] [[Mine]]", "up:: [[Home]] [[Hub]]"],
		});
	});

	it("says what changed and where, without the run's reason text", () => {
		const { root } = renderPanel(RELATIONSHIP, relationship);
		expect(root.querySelector(".hashi-if-refusal-head")?.textContent).toBe(
			"Changed since Tomo read it — notes/Topic.md · up::",
		);
	});

	it("offers Apply anyway (not the primary button), Drop and Refresh", () => {
		const { root, ctx } = renderPanel(RELATIONSHIP, relationship);
		const apply = button(root, "Apply anyway");
		expect(apply?.disabled).toBe(false);
		expect(apply?.classList.contains("mod-cta")).toBe(false);
		expect(apply?.classList.contains("hashi-if-refusal-apply")).toBe(true);
		apply?.click();
		button(root, "Drop")?.click();
		button(root, "Refresh")?.click();
		expect(ctx.onApplyAnyway).toHaveBeenCalledTimes(1);
		expect(ctx.onDrop).toHaveBeenCalledTimes(1);
		expect(ctx.onRefresh).toHaveBeenCalledTimes(1);
	});

	it("shows an empty tracker value as (empty)", () => {
		const { root } = renderPanel(TRACKER, decisionOf(TRACKER, "expected_value", "daily/2026-03-01.md"), {
			reading: { status: "ready", observed: { text: "", value: "" }, readAt: Date.now() },
		});
		expect(paneTexts(root).texts).toEqual(["(empty)", "7"]);
		expect(root.querySelector(".hashi-if-refusal-head")?.textContent).toBe(
			"Changed since Tomo read it — daily/2026-03-01.md · mood",
		);
	});

	it("shows a block in a scrollable, focusable, labelled pre", () => {
		const { root } = renderPanel(BLOCK, decisionOf(BLOCK, "expected_block_sha256", "weekly/2026-W13.md"), {
			reading: { status: "ready", observed: { text: "- mine one\n- mine two", value: "h" }, readAt: Date.now() },
		});
		const pres = Array.from(root.querySelectorAll("pre.hashi-if-refusal-text"));
		expect(pres).toHaveLength(2);
		expect(pres[0]?.textContent).toBe("- mine one\n- mine two");
		expect(pres[0]?.getAttribute("tabindex")).toBe("0");
		const labelId = pres[0]?.getAttribute("aria-labelledby") ?? "";
		expect(root.querySelector(`[id="${labelId}"]`)?.textContent).toBe("Current in note");
	});

	it("gives the panels of two documents with the same action id distinct element ids", () => {
		// Two Fixer leaves, each showing a set whose refused action is I01.
		const blocked = { blocked: "Save your repairs first" };
		const first = renderPanel(RELATIONSHIP, relationship, blocked).root;
		const second = renderPanel(RELATIONSHIP, relationship, blocked).root;
		document.body.append(first, second);
		try {
			const ids = Array.from(document.querySelectorAll("[id]")).map((el) => el.id);
			// Current, proposal and hint, per panel.
			expect(ids).toHaveLength(6);
			expect(new Set(ids).size).toBe(6);

			// Every reference resolves inside its own panel.
			for (const root of [first, second]) {
				const refs = Array.from(root.querySelectorAll("[aria-labelledby], [aria-describedby]")).map(
					(el) => el.getAttribute("aria-labelledby") ?? el.getAttribute("aria-describedby") ?? "",
				);
				expect(refs).toHaveLength(4);
				for (const ref of refs) expect(root.contains(document.getElementById(ref))).toBe(true);
			}
		} finally {
			first.remove();
			second.remove();
		}
	});

	it("shows a deletion as the source's text beside (delete this note)", () => {
		const { root } = renderPanel(DELETION, decisionOf(DELETION, "expected_body_sha256", "inbox/Kanban.md"), {
			reading: { status: "ready", observed: { text: "# Kanban\n\nedited by me", value: "h" }, readAt: Date.now() },
		});
		expect(paneTexts(root).texts).toEqual(["# Kanban\n\nedited by me", "(delete this note)"]);
	});

	it("offers Drop only for an expected_absent_marker refusal (F6-AC8)", () => {
		const { root } = renderPanel(INSERT, decisionOf(INSERT, "expected_absent_marker", "notes/Board.md"), {
			reading: { status: "ready", observed: { text: "tomo:: [[Mine]]", value: "tomo:: [[Mine]]" }, readAt: Date.now() },
		});
		expect(button(root, "Apply anyway")).toBeNull();
		expect(button(root, "Drop")?.disabled).toBe(false);
		expect(paneTexts(root).texts).toEqual(["tomo:: [[Mine]]", "tomo:: [[Kanban]]"]);
		expect(root.querySelector(".hashi-if-refusal-head")?.textContent).toBe(
			"The marker already has a line — notes/Board.md · tomo::",
		);
	});

	it("offers Drop alone, with Tomo's proposal and no current text, for a frontmatter refusal", () => {
		const { root, ctx } = renderPanel(FRONTMATTER, decisionOf(FRONTMATTER, "expected", "notes/Board.md"), {
			reading: { status: "loading" },
		});

		expect(button(root, "Apply anyway")).toBeNull();
		expect(button(root, "Refresh")).toBeNull();
		expect(paneTexts(root)).toEqual({ titles: ["Tomo proposes"], texts: ["status: done"] });
		expect(root.textContent).not.toContain("Current in note");
		expect(root.textContent).not.toContain("Reading");
		expect(root.querySelector(".hashi-if-refusal-read")?.textContent).toBe("The current value is not shown here");
		expect(root.querySelector(".hashi-if-refusal-head")?.textContent).toBe(
			"Changed since Tomo read it — notes/Board.md · status",
		);

		const drop = button(root, "Drop");
		expect(drop?.disabled).toBe(false);
		drop?.click();
		expect(ctx.onDrop).toHaveBeenCalledTimes(1);
	});

	it("names a removal as Tomo's proposal, and the refused field when the kind has no place of its own", () => {
		const removal = renderPanel(FRONTMATTER_REMOVE, decisionOf(FRONTMATTER_REMOVE, "expected", "notes/Board.md"));
		expect(paneTexts(removal.root).texts).toEqual(["(remove this property)"]);

		const other = renderPanel(INSERT, decisionOf(INSERT, "expected_something_new", "notes/Board.md"));
		expect(other.root.querySelector(".hashi-if-refusal-head")?.textContent).toBe(
			"Changed since Tomo read it — notes/Board.md · expected_something_new",
		);
	});

	it("disables Drop with the reason as a described hint on a Drop-only panel", () => {
		const { root } = renderPanel(FRONTMATTER, decisionOf(FRONTMATTER, "expected", "notes/Board.md"), {
			blocked: "Save your repairs first",
		});

		const drop = button(root, "Drop");
		const hint = root.querySelector(".hashi-if-refusal-hint");
		expect(drop?.disabled).toBe(true);
		expect(hint?.textContent).toBe("Save your repairs first");
		expect(drop?.getAttribute("aria-describedby")).toBe(hint?.getAttribute("id"));
	});

	it("disables both decisions with the reason as a described hint when blocked", () => {
		const { root, ctx } = renderPanel(RELATIONSHIP, relationship, { blocked: "Save your repairs first" });
		const apply = button(root, "Apply anyway");
		const drop = button(root, "Drop");
		expect(apply?.disabled).toBe(true);
		expect(drop?.disabled).toBe(true);
		const hint = root.querySelector(".hashi-if-refusal-hint");
		expect(hint?.textContent).toBe("Save your repairs first");
		expect(apply?.getAttribute("aria-describedby")).toBe(hint?.getAttribute("id"));
		expect(drop?.getAttribute("aria-describedby")).toBe(hint?.getAttribute("id"));
		apply?.click();
		drop?.click();
		expect(ctx.onApplyAnyway).not.toHaveBeenCalled();
		expect(ctx.onDrop).not.toHaveBeenCalled();
	});

	it("keeps Apply anyway off until there is a current text to apply against", () => {
		for (const reading of [
			{ status: "loading" },
			{ status: "not-found" },
			{ status: "unreadable" },
		] as const) {
			const { root } = renderPanel(RELATIONSHIP, relationship, { reading });
			expect(button(root, "Apply anyway")?.disabled).toBe(true);
			expect(button(root, "Drop")?.disabled).toBe(false);
		}
	});

	it("says so when the guarded place or the note is gone", () => {
		const gone = renderPanel(RELATIONSHIP, relationship, { reading: { status: "not-found" } });
		expect(paneTexts(gone.root).texts[0]).toBe("(no longer in the note)");
		const missing = renderPanel(RELATIONSHIP, relationship, { reading: { status: "unreadable" } });
		expect(paneTexts(missing.root).texts[0]).toBe("(the note could not be read)");
	});
});
