/**
 * Unit tests for sections.ts — the pure, DOM-free gate-derived grouping
 * extracted out of InstructionFixerView (spec-006 Phase 3, T3.1/T3.2 review
 * seam). Previously this logic was only exercised through DOM assertions in
 * InstructionFixerView.test.ts; these tests exercise `groupActionsByGate`
 * (and its helpers) directly, with no rendered leaf involved.
 */

import { describe, expect, it } from "vitest";

import type { ActionOutcome } from "../../../../src/executor/state";
import type { Action } from "../../../../src/schema/types";
import {
	badgeText,
	gateFor,
	gateTag,
	groupActionsByGate,
	outcomeFor,
	outcomeReason,
	withheldByDrop,
} from "../../../../src/ui/instruction-fixer/sections";
import { NO_TRUSTED_SIGNAL } from "../../../../src/ui/instruction-fixer/outcomeSource";

const I07: Action = {
	id: "I07",
	action: "link_to_moc",
	target_moc: "Systems (MOC)",
	target_moc_path: "Atlas/200 Maps/Systems (MOC).md",
	anchor: { type: "heading", value: "Tools" },
	placement: "after",
	line_to_add: "- [[Kanban]]",
	source_note_title: "Kanban",
	applied: false,
};

const I09: Action = {
	id: "I09",
	action: "edit_note_text",
	path: "Atlas/202 Notes/Existing.md",
	match: "[[Missing Note]]",
	replace: "",
	occurrence: "first",
	applied: true,
};

const I12: Action = {
	id: "I12",
	action: "move_note",
	source: "100 Inbox/Kanban.md",
	destination: "Atlas/202 Notes/Kanban.md",
	title: "Kanban",
	applied: false,
};

/** I07 failed, I09 applied, I12 never reached (absent → read-only-no-signal). */
function tracedOutcomes(): ReadonlyMap<string, ActionOutcome> {
	return new Map<string, ActionOutcome>([
		["I07", { kind: "failed", reason: "anchor not found: ## Tools" }],
		["I09", { kind: "applied" }],
	]);
}

describe("groupActionsByGate", () => {
	it("partitions all three gate states, failed-first: Needs repair / Applied / Not attempted", () => {
		const groups = groupActionsByGate([I07, I09, I12], tracedOutcomes());

		expect(groups).toEqual([
			{ label: "Needs repair", tag: null, actions: [I07] },
			{ label: "Applied", tag: null, actions: [I09] },
			{ label: "Not attempted", tag: null, actions: [I12] },
		]);
	});

	it("omits a group with no members instead of rendering it empty", () => {
		const outcomes = new Map<string, ActionOutcome>([
			["I07", { kind: "failed", reason: "boom" }],
		]);

		const groups = groupActionsByGate([I07], outcomes);

		expect(groups).toEqual([{ label: "Needs repair", tag: null, actions: [I07] }]);
	});

	it("returns no groups for an empty action list", () => {
		expect(groupActionsByGate([], tracedOutcomes())).toEqual([]);
	});

	it("puts every action in one group when they all share a gate", () => {
		const outcomes = new Map<string, ActionOutcome>([
			["I07", { kind: "failed", reason: "boom" }],
			["I12", { kind: "skipped-dependency", dependsOn: "I07" }],
		]);

		const groups = groupActionsByGate([I07, I12], outcomes);

		expect(groups).toEqual([{ label: "Needs repair", tag: null, actions: [I07, I12] }]);
	});

	it("collapses everything into one read-only 'All actions' group under NO_TRUSTED_SIGNAL", () => {
		const groups = groupActionsByGate([I07, I09, I12], NO_TRUSTED_SIGNAL);

		expect(groups).toEqual([
			{ label: "All actions", tag: "read-only", actions: [I07, I09, I12] },
		]);
	});

	it("derives each action's gate from its OWN applied flag (never a sibling's)", () => {
		// Both I07 and I09 sit in a trusted `failed` map; only I09 carries
		// applied:true, so only I09 may freeze.
		const outcomes = new Map<string, ActionOutcome>([
			["I07", { kind: "failed", reason: "boom" }],
			["I09", { kind: "failed", reason: "boom" }],
		]);

		expect(gateFor(I07, outcomes)).toBe("editable");
		expect(gateFor(I09, outcomes)).toBe("frozen-applied");
	});
});

describe("outcomeFor", () => {
	it("returns the trusted outcome for a known action id", () => {
		expect(outcomeFor(I07, tracedOutcomes())).toEqual({
			kind: "failed",
			reason: "anchor not found: ## Tools",
		});
	});

	it("returns null when the action has no entry (never attempted)", () => {
		expect(outcomeFor(I12, tracedOutcomes())).toBeNull();
	});

	it("returns null under NO_TRUSTED_SIGNAL regardless of action id", () => {
		expect(outcomeFor(I07, NO_TRUSTED_SIGNAL)).toBeNull();
	});
});

describe("gateTag", () => {
	it("is null for editable, 'frozen' for frozen-applied, 'read-only' for read-only-no-signal", () => {
		expect(gateTag("editable")).toBeNull();
		expect(gateTag("frozen-applied")).toBe("frozen");
		expect(gateTag("read-only-no-signal")).toBe("read-only");
	});

	it("is null for dropped — the badge already says it", () => {
		expect(gateTag("dropped")).toBeNull();
	});
});

describe("refused and dropped actions (spec 009 T5.2)", () => {
	const REFUSED: ActionOutcome = {
		kind: "failed",
		reason: "update_tracker refused: expected_value in Daily/2026-03-01.md changed since Tomo read it — decide in the Instruction Fixer",
		refusal: { field: "expected_value", path: "Daily/2026-03-01.md" },
	};
	const I07_DROPPED: Action = { ...I07, dropped: true };

	it("badge: a failed outcome with a refusal reads 'refused'", () => {
		expect(badgeText(REFUSED)).toBe("refused");
		expect(badgeText(REFUSED, I07)).toBe("refused");
	});

	it("badge: a failure without the marker stays 'failed', even with refusal-like text", () => {
		expect(badgeText({ kind: "failed", reason: REFUSED.reason })).toBe("failed");
		expect(badgeText({ kind: "failed", reason: "Marker not found: up::" }, I07)).toBe("failed");
	});

	it("badge: a dropped action reads 'dropped' with or without an outcome", () => {
		expect(badgeText(null, I07_DROPPED)).toBe("dropped");
		expect(badgeText(REFUSED, I07_DROPPED)).toBe("dropped");
		expect(badgeText({ kind: "skipped-dependency", dependsOn: "I01" }, I07_DROPPED)).toBe("dropped");
	});

	it("badge: an applied action is never 'dropped'", () => {
		expect(badgeText({ kind: "applied" }, { ...I09, dropped: true } as Action)).toBe("applied");
	});

	it("a refused action stays under 'Needs repair' and keeps its reason", () => {
		const outcomes = new Map<string, ActionOutcome>([["I07", REFUSED]]);

		expect(gateFor(I07, outcomes)).toBe("editable");
		expect(groupActionsByGate([I07], outcomes)).toEqual([
			{ label: "Needs repair", tag: null, actions: [I07] },
		]);
		expect(outcomeReason(REFUSED)).toBe(REFUSED.reason);
	});

	it("a dropped action gets its own read-only 'Dropped' group, last", () => {
		const outcomes = new Map<string, ActionOutcome>([
			["I07", REFUSED],
			["I09", { kind: "applied" }],
		]);

		expect(gateFor(I07_DROPPED, outcomes)).toBe("dropped");
		expect(groupActionsByGate([I07_DROPPED, I09, I12], outcomes)).toEqual([
			{ label: "Applied", tag: null, actions: [I09] },
			{ label: "Not attempted", tag: null, actions: [I12] },
			{ label: "Dropped", tag: null, actions: [I07_DROPPED] },
		]);
	});

	it("a dropped action is dropped without any trusted signal too", () => {
		expect(gateFor(I07_DROPPED, NO_TRUSTED_SIGNAL)).toBe("dropped");
	});
});

describe("badgeText", () => {
	it("renders the outcome's own kind verbatim", () => {
		expect(badgeText({ kind: "applied" })).toBe("applied");
		expect(badgeText({ kind: "failed", reason: "boom" })).toBe("failed");
	});

	it("renders an em dash for no outcome", () => {
		expect(badgeText(null)).toBe("—");
	});
});

describe("outcomeReason", () => {
	it("returns a failed outcome's reason", () => {
		expect(outcomeReason({ kind: "failed", reason: "anchor not found" })).toBe(
			"anchor not found",
		);
	});

	it("returns null for an empty failed reason", () => {
		expect(outcomeReason({ kind: "failed", reason: "" })).toBeNull();
	});

	it("returns a skipped-dependency's blocker as 'depends on X'", () => {
		expect(outcomeReason({ kind: "skipped-dependency", dependsOn: "I07" })).toBe(
			"depends on I07",
		);
	});

	it("returns null for an empty skipped-dependency blocker", () => {
		expect(outcomeReason({ kind: "skipped-dependency", dependsOn: "" })).toBeNull();
	});

	it("returns null for applied/skipped-already/skipped-cancelled and no outcome", () => {
		expect(outcomeReason({ kind: "applied" })).toBeNull();
		expect(outcomeReason({ kind: "skipped-already" })).toBeNull();
		expect(outcomeReason({ kind: "skipped-cancelled" })).toBeNull();
		expect(outcomeReason(null)).toBeNull();
	});
});

describe("withheldByDrop", () => {
	const create: Action = {
		id: "I01",
		action: "create_moc",
		source: "inbox/Systems.md",
		destination: "Atlas/Systems (MOC).md",
		title: "Systems",
	};
	const link: Action = {
		id: "I02",
		action: "link_to_moc",
		target_moc: "Systems (MOC)",
		target_moc_path: "Atlas/Systems (MOC).md",
		anchor: { type: "heading", value: "Tools" },
		placement: "after",
		line_to_add: "- [[Kanban]]",
	};
	const deletion = (id: string, dependsOn: readonly string[]): Action => ({
		id,
		action: "delete_source",
		source_path: `inbox/${id}.md`,
		reason: "moved",
		depends_on: dependsOn,
	});

	it("is empty when nothing is dropped", () => {
		expect(withheldByDrop([create, link, deletion("I03", ["I01"])]).size).toBe(0);
	});

	it("names the dropped action for a declared and for a derived dependent", () => {
		const withheld = withheldByDrop([
			{ ...create, dropped: true },
			link, // derived: it links into the MOC the dropped action would create
			deletion("I03", ["I01"]),
			deletion("I04", []),
		]);
		expect([...withheld.entries()]).toEqual([
			["I02", "I01"],
			["I03", "I01"],
		]);
	});

	it("follows the chain and names the drop at its root", () => {
		const withheld = withheldByDrop([
			{ ...deletion("I01", []), dropped: true },
			deletion("I02", ["I01"]),
			deletion("I03", ["I02"]),
		]);
		expect(withheld.get("I03")).toBe("I01");
	});

	it("leaves applied actions out: nothing withholds them and they withhold nothing", () => {
		const withheld = withheldByDrop([
			{ ...deletion("I01", []), dropped: true },
			{ ...deletion("I02", ["I01"]), applied: true },
			deletion("I03", ["I02"]),
		]);
		expect(withheld.size).toBe(0);
	});

	it("does not list a dropped action as withheld by another", () => {
		const withheld = withheldByDrop([
			{ ...deletion("I01", []), dropped: true },
			{ ...deletion("I02", ["I01"]), dropped: true },
		]);
		expect(withheld.size).toBe(0);
	});
});
