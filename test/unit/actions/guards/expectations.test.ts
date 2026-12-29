// Pins the expectation registry: per guarded kind, which place of a note is
// observed, when the action's expectation holds, and what a refusal looks like.
// Handlers, the ledger and the Fixer all decide through it (SDD ADR-3).

import { describe, expect, it } from "vitest";

import vectors from "../../../fixtures/052-guard-vectors/texts.json";
import { canonicalBlock, canonicalBody, sha256Hex } from "../../../../src/actions/guards/canonical.js";
import { EXPECTATIONS, expectationFor, guard } from "../../../../src/actions/guards/expectations.js";
import { parseRefusalReason, refusalReason } from "../../../../src/actions/guards/refusal.js";
import type {
	Action,
	AddRelationshipAction,
	DeleteSourceAction,
	ReplaceBetweenMarkersAction,
	ReplaceSectionAction,
	UpdateTrackerAction,
} from "../../../../src/schema/types.js";

const NBSP = "\u00A0";
const BOM = "\uFEFF";

function addRelationship(over: Partial<AddRelationshipAction> = {}): AddRelationshipAction {
	return {
		id: "I01",
		action: "add_relationship",
		target_moc_path: "Atlas/Topic.md",
		marker: "up::",
		line: "up:: [[New]]",
		expected_line: "up:: [[Old]]",
		...over,
	};
}

function updateTracker(over: Partial<UpdateTrackerAction> = {}): UpdateTrackerAction {
	return {
		id: "I02",
		action: "update_tracker",
		daily_note_path: "Daily/2026-03-01.md",
		date: "2026-03-01",
		field: "mood",
		value: 4,
		syntax: "inline_field",
		expected_value: "3",
		...over,
	};
}

function replaceBetweenMarkers(over: Partial<ReplaceBetweenMarkersAction> = {}): ReplaceBetweenMarkersAction {
	return {
		id: "I03",
		action: "replace_between_markers",
		target_path: "Notes/Review.md",
		start_marker: "<!-- tomo:start -->",
		end_marker: "<!-- tomo:end -->",
		content: "new",
		expected_block_sha256: sha256Hex("old one\nold two"),
		...over,
	};
}

function replaceSection(over: Partial<ReplaceSectionAction> = {}): ReplaceSectionAction {
	return {
		id: "I04",
		action: "replace_section",
		target_path: "Notes/Plan.md",
		anchor: { type: "heading", value: "Summary" },
		content: "new",
		expected_section_sha256: sha256Hex("first\nsecond"),
		...over,
	};
}

function deleteSource(over: Partial<DeleteSourceAction> = {}): DeleteSourceAction {
	return {
		id: "I05",
		action: "delete_source",
		source_path: "Inbox/Capture.md",
		reason: "filed",
		depends_on: [],
		expected_body_sha256: sha256Hex("body line"),
		...over,
	};
}

const BLOCK_NOTE = "intro\n<!-- tomo:start -->\nold one\nold two\n<!-- tomo:end -->\noutro\n";
const SECTION_NOTE = "# Plan\n## Summary\nfirst\nsecond\n## Next\nlater\n";
const BODY_NOTE = "---\ntitle: x\n---\n\nbody line  \n\n";

describe("EXPECTATIONS", () => {
	it("registers exactly the five kinds with one content expectation each", () => {
		expect(
			Object.fromEntries(Object.entries(EXPECTATIONS).map(([kind, spec]) => [kind, spec.field])),
		).toEqual({
			add_relationship: "expected_line",
			update_tracker: "expected_value",
			replace_between_markers: "expected_block_sha256",
			replace_section: "expected_section_sha256",
			delete_source: "expected_body_sha256",
		});
	});

	it("names its own kind in every spec", () => {
		for (const [kind, spec] of Object.entries(EXPECTATIONS)) expect(spec.kind).toBe(kind);
	});
});

describe("add_relationship / expected_line", () => {
	const spec = EXPECTATIONS.add_relationship;

	it("is about the target note", () => {
		expect(spec.path(addRelationship())).toBe("Atlas/Topic.md");
	});

	it("observes the marker line without callout prefix, bullet and trailing whitespace", () => {
		const content = "# Topic\n> - up:: [[Old]]  \nrelated:: [[X]]\n";
		expect(spec.observe(content, addRelationship())).toEqual({
			text: "up:: [[Old]]",
			value: "up:: [[Old]]",
		});
	});

	it("drops a trailing NBSP, U+FEFF and the CR of a raw CRLF note", () => {
		const action = addRelationship();
		expect(spec.observe(`up:: [[Old]]${NBSP}\n`, action)?.value).toBe("up:: [[Old]]");
		expect(spec.observe(`up:: [[Old]]${BOM}\n`, action)?.value).toBe("up:: [[Old]]");
		expect(spec.observe("a\r\nup:: [[Old]] \r\nb\r\n", action)?.value).toBe("up:: [[Old]]");
	});

	it("observes the first marker line, wherever it stands", () => {
		const content = "---\nup:: [[In Frontmatter]]\n---\nup:: [[Old]]\n";
		expect(spec.observe(content, addRelationship())?.value).toBe("up:: [[In Frontmatter]]");
	});

	it("observes nothing when the marker is not in the note", () => {
		expect(spec.observe("# Topic\nrelated:: [[X]]\n", addRelationship())).toBeNull();
	});

	it("holds when the line is the expected one", () => {
		expect(spec.holds(addRelationship(), { text: "up:: [[Old]]", value: "up:: [[Old]]" })).toBe(true);
	});

	it("holds when the expectation differs only in trailing whitespace", () => {
		const observed = { text: "up:: [[Old]]", value: "up:: [[Old]]" };
		expect(spec.holds(addRelationship({ expected_line: "up:: [[Old]]  " }), observed)).toBe(true);
		expect(spec.holds(addRelationship({ expected_line: `up:: [[Old]]${NBSP}` }), observed)).toBe(true);
	});

	it("does not hold when the line changed", () => {
		const observed = { text: "up:: [[Old]] [[Inbox]]", value: "up:: [[Old]] [[Inbox]]" };
		expect(spec.holds(addRelationship(), observed)).toBe(false);
	});

	it("does not hold on a difference in leading or inner whitespace", () => {
		const action = addRelationship();
		expect(spec.holds(action, { text: "up::  [[Old]]", value: "up::  [[Old]]" })).toBe(false);
	});

	it("patches expected_line with the observed value", () => {
		expect(spec.patch({ text: "up:: [[A]]", value: "up:: [[A]]" })).toEqual({ expected_line: "up:: [[A]]" });
	});
});

describe("update_tracker / expected_value", () => {
	const spec = EXPECTATIONS.update_tracker;

	it("is about the daily note", () => {
		expect(spec.path(updateTracker())).toBe("Daily/2026-03-01.md");
	});

	it("observes the trimmed value of an inline field", () => {
		expect(spec.observe("# Day\nmood::   3  \n", updateTracker())).toEqual({ text: "3", value: "3" });
	});

	it("observes the bracketed form on a raw CRLF note", () => {
		expect(spec.observe("a\r\ntoday [mood:: 3] ok\r\n", updateTracker())?.value).toBe("3");
	});

	it('observes "" for a field without a value', () => {
		expect(spec.observe("mood::\n", updateTracker())).toEqual({ text: "", value: "" });
		expect(spec.observe("mood::   \n", updateTracker())?.value).toBe("");
	});

	it('observes "0" and "false" as values, not as none', () => {
		expect(spec.observe("mood:: 0\n", updateTracker())?.value).toBe("0");
		expect(spec.observe("mood:: false\n", updateTracker())?.value).toBe("false");
	});

	it("observes a callout_body value inside its section", () => {
		const action = updateTracker({ syntax: "callout_body", section: "Tracker" });
		expect(spec.observe("## Tracker\n> mood:: 3\n", action)?.value).toBe("3");
	});

	it('observes "" for an unticked box and "true" for a ticked one', () => {
		const action = updateTracker({ syntax: "checkbox", field: "Sport" });
		expect(spec.observe("- [ ] Sport\n", action)?.value).toBe("");
		expect(spec.observe("- [x] Sport\n", action)?.value).toBe("true");
	});

	it("observes nothing when the field or its section is not in the note", () => {
		expect(spec.observe("# Day\nenergy:: 2\n", updateTracker())).toBeNull();
		const callout = updateTracker({ syntax: "callout_body", section: "Tracker" });
		expect(spec.observe("## Other\n> mood:: 3\n", callout)).toBeNull();
	});

	it("holds on the same value and on none expected, none found", () => {
		expect(spec.holds(updateTracker(), { text: "3", value: "3" })).toBe(true);
		expect(spec.holds(updateTracker({ expected_value: "" }), { text: "", value: "" })).toBe(true);
		expect(spec.holds(updateTracker({ expected_value: "0" }), { text: "0", value: "0" })).toBe(true);
	});

	it("does not hold when the value changed", () => {
		expect(spec.holds(updateTracker(), { text: "5", value: "5" })).toBe(false);
	});

	it('does not take "0" or "false" for none', () => {
		const none = updateTracker({ expected_value: "" });
		expect(spec.holds(none, { text: "0", value: "0" })).toBe(false);
		expect(spec.holds(none, { text: "false", value: "false" })).toBe(false);
		expect(spec.holds(updateTracker({ expected_value: "0" }), { text: "", value: "" })).toBe(false);
	});

	it("patches expected_value with the observed value, an empty one included", () => {
		expect(spec.patch({ text: "5", value: "5" })).toEqual({ expected_value: "5" });
		expect(spec.patch({ text: "", value: "" })).toEqual({ expected_value: "" });
	});
});

describe("replace_between_markers / expected_block_sha256", () => {
	const spec = EXPECTATIONS.replace_between_markers;

	it("is about the target note", () => {
		expect(spec.path(replaceBetweenMarkers())).toBe("Notes/Review.md");
	});

	it("observes the lines between the markers and their hash", () => {
		expect(spec.observe(BLOCK_NOTE, replaceBetweenMarkers())).toEqual({
			text: "old one\nold two",
			value: sha256Hex("old one\nold two"),
		});
	});

	it("observes the same on a raw CRLF note", () => {
		const crlf = BLOCK_NOTE.replace(/\n/g, "\r\n");
		expect(spec.observe(crlf, replaceBetweenMarkers())).toEqual(spec.observe(BLOCK_NOTE, replaceBetweenMarkers()));
	});

	it("observes an empty block as the empty text", () => {
		const content = "<!-- tomo:start -->\n<!-- tomo:end -->\n";
		expect(spec.observe(content, replaceBetweenMarkers())).toEqual({ text: "", value: sha256Hex("") });
	});

	it("keeps trailing spaces of a block line in the hashed text", () => {
		const content = "<!-- tomo:start -->\nold one  \n<!-- tomo:end -->\n";
		const observed = spec.observe(content, replaceBetweenMarkers());
		expect(observed?.text).toBe(canonicalBlock(["old one  "]));
		expect(observed?.value).toBe(sha256Hex("old one  "));
	});

	it("observes nothing when the block cannot be located", () => {
		expect(spec.observe("no markers here\n", replaceBetweenMarkers())).toBeNull();
		expect(spec.observe("<!-- tomo:start -->\nopen\n", replaceBetweenMarkers())).toBeNull();
	});

	it("observes nothing when the markers are outside the scope", () => {
		const action = replaceBetweenMarkers({ scope: { heading: "Other", level: 2 } });
		expect(spec.observe(`## Other\ntext\n## Review\n${BLOCK_NOTE}`, action)).toBeNull();
	});

	it("holds on the same hash and not on another", () => {
		const observed = spec.observe(BLOCK_NOTE, replaceBetweenMarkers())!;
		expect(spec.holds(replaceBetweenMarkers(), observed)).toBe(true);
		expect(spec.holds(replaceBetweenMarkers({ expected_block_sha256: sha256Hex("other") }), observed)).toBe(false);
	});

	it("patches expected_block_sha256 with the observed hash, not the text", () => {
		expect(spec.patch({ text: "x", value: sha256Hex("x") })).toEqual({ expected_block_sha256: sha256Hex("x") });
	});
});

describe("replace_section / expected_section_sha256", () => {
	const spec = EXPECTATIONS.replace_section;

	it("is about the target note", () => {
		expect(spec.path(replaceSection())).toBe("Notes/Plan.md");
	});

	it("observes the section body up to the next heading of the same or a higher level", () => {
		expect(spec.observe(SECTION_NOTE, replaceSection())).toEqual({
			text: "first\nsecond",
			value: sha256Hex("first\nsecond"),
		});
	});

	it("observes the same on a raw CRLF note", () => {
		const crlf = SECTION_NOTE.replace(/\n/g, "\r\n");
		expect(spec.observe(crlf, replaceSection())).toEqual(spec.observe(SECTION_NOTE, replaceSection()));
	});

	it("observes a last section to the end of the note, with and without a final line break", () => {
		const action = replaceSection({ anchor: { type: "heading", value: "Next" } });
		expect(spec.observe(SECTION_NOTE, action)?.text).toBe("later");
		expect(spec.observe(SECTION_NOTE.slice(0, -1), action)?.text).toBe("later");
	});

	it("observes an empty section as the empty text", () => {
		expect(spec.observe("## Summary\n## Next\n", replaceSection())).toEqual({ text: "", value: sha256Hex("") });
	});

	it("observes nothing when the heading is missing or occurs twice", () => {
		expect(spec.observe("# Plan\ntext\n", replaceSection())).toBeNull();
		expect(spec.observe("## Summary\na\n## Summary\nb\n", replaceSection())).toBeNull();
	});

	it("observes nothing for an anchor that is not a heading with a value", () => {
		expect(spec.observe(SECTION_NOTE, replaceSection({ anchor: { type: "heading", value: null } }))).toBeNull();
		expect(spec.observe(SECTION_NOTE, replaceSection({ anchor: { type: "line", value: "first" } }))).toBeNull();
	});

	it("holds on the same hash and not on another", () => {
		const observed = spec.observe(SECTION_NOTE, replaceSection())!;
		expect(spec.holds(replaceSection(), observed)).toBe(true);
		expect(spec.holds(replaceSection({ expected_section_sha256: sha256Hex("other") }), observed)).toBe(false);
	});

	it("patches expected_section_sha256 with the observed hash", () => {
		expect(spec.patch({ text: "x", value: sha256Hex("x") })).toEqual({ expected_section_sha256: sha256Hex("x") });
	});
});

// Tomo's `section_of` vectors name a note and a heading. The registry must
// find that section and hash it to the vector's value, because the handler
// takes its section from here too.
describe("replace_section observes Tomo's section vectors", () => {
	const sectionVectors = vectors.blocks.flatMap((block) =>
		"section_of" in block && block.section_of !== undefined ? [{ ...block, section_of: block.section_of }] : [],
	);

	it("covers the vectors that name a section", () => {
		expect(sectionVectors.length).toBeGreaterThan(0);
	});

	it.each(sectionVectors)("$name", ({ section_of, canonical, sha256 }) => {
		const action = replaceSection({
			anchor: { type: "heading", value: section_of.heading },
			expected_section_sha256: sha256,
		});

		const observed = EXPECTATIONS.replace_section.observe(section_of.note, action);

		expect(observed).toEqual({ text: canonical, value: sha256 });
		expect(observed !== null && EXPECTATIONS.replace_section.holds(action, observed)).toBe(true);
	});
});

describe("delete_source / expected_body_sha256", () => {
	const spec = EXPECTATIONS.delete_source;

	it("is about the source note", () => {
		expect(spec.path(deleteSource())).toBe("Inbox/Capture.md");
	});

	it("observes the canonical body and its hash", () => {
		expect(spec.observe(BODY_NOTE, deleteSource())).toEqual({
			text: "body line",
			value: sha256Hex("body line"),
		});
	});

	it("observes the same on a raw CRLF note with a leading U+FEFF", () => {
		const raw = BOM + BODY_NOTE.replace(/\n/g, "\r\n");
		expect(spec.observe(raw, deleteSource())).toEqual({
			text: canonicalBody(BODY_NOTE),
			value: sha256Hex("body line"),
		});
	});

	it("observes an empty note as the empty body, never as a locate failure", () => {
		expect(spec.observe("", deleteSource())).toEqual({ text: "", value: sha256Hex("") });
	});

	it("holds on the same hash and not on another", () => {
		const observed = spec.observe(BODY_NOTE, deleteSource())!;
		expect(spec.holds(deleteSource(), observed)).toBe(true);
		expect(spec.holds(deleteSource({ expected_body_sha256: sha256Hex("other") }), observed)).toBe(false);
	});

	it("patches expected_body_sha256 with the observed hash", () => {
		expect(spec.patch({ text: "x", value: sha256Hex("x") })).toEqual({ expected_body_sha256: sha256Hex("x") });
	});
});

describe("expectationFor", () => {
	it.each<[string, Action]>([
		["add_relationship", addRelationship()],
		["update_tracker inline_field", updateTracker()],
		["update_tracker callout_body", updateTracker({ syntax: "callout_body" })],
		["update_tracker expecting none", updateTracker({ expected_value: "" })],
		["replace_between_markers", replaceBetweenMarkers()],
		["replace_section", replaceSection()],
		["delete_source .md", deleteSource()],
		["delete_source .MD", deleteSource({ source_path: "Inbox/Capture.MD" })],
		["delete_source .Md", deleteSource({ source_path: "Inbox/Capture.Md" })],
	])("gives the spec of its kind for %s", (_name, action) => {
		expect(expectationFor(action)).toBe(EXPECTATIONS[action.action as keyof typeof EXPECTATIONS]);
	});

	it.each<[string, Action]>([
		["add_relationship", addRelationship({ expected_line: undefined })],
		["update_tracker", updateTracker({ expected_value: undefined })],
		["replace_between_markers", replaceBetweenMarkers({ expected_block_sha256: undefined })],
		["replace_section", replaceSection({ expected_section_sha256: undefined })],
		["delete_source", deleteSource({ expected_body_sha256: undefined })],
	])("gives none for a v3/v4 %s, which carries no expectation", (_name, action) => {
		expect(expectationFor(action)).toBeNull();
	});

	it("gives none for a checkbox tracker, even when it carries a value", () => {
		expect(expectationFor(updateTracker({ syntax: "checkbox", expected_value: "" }))).toBeNull();
		expect(expectationFor(updateTracker({ syntax: "checkbox", expected_value: "true" }))).toBeNull();
	});

	it("gives none for a source that is not markdown", () => {
		expect(expectationFor(deleteSource({ source_path: "Inbox/Memo.m4a" }))).toBeNull();
		expect(expectationFor(deleteSource({ source_path: "Inbox/Board.canvas" }))).toBeNull();
		expect(expectationFor(deleteSource({ source_path: "Inbox/notes.md.bak" }))).toBeNull();
	});

	it("gives none for kinds that keep their own check or have none", () => {
		const insert: Action = {
			id: "I06",
			action: "insert_under_marker",
			target_path: "a.md",
			anchor: { type: "heading", value: "H" },
			placement: "inside",
			content: "x",
			expected_absent_marker: "<!-- m -->",
		};
		const skip: Action = { id: "I07", action: "skip", source_path: null };
		expect(expectationFor(insert)).toBeNull();
		expect(expectationFor(skip)).toBeNull();
	});
});

describe("guard", () => {
	it("returns null when the expectation holds", () => {
		expect(guard(addRelationship(), { text: "up:: [[Old]]", value: "up:: [[Old]]" })).toBeNull();
		expect(guard(updateTracker({ expected_value: "" }), { text: "", value: "" })).toBeNull();
		expect(guard(deleteSource(), { text: "body line", value: sha256Hex("body line") })).toBeNull();
	});

	it("returns null for an action without a spec, whatever was observed", () => {
		const changed = { text: "changed", value: "changed" };
		expect(guard(addRelationship({ expected_line: undefined }), changed)).toBeNull();
		expect(guard(updateTracker({ syntax: "checkbox", expected_value: "" }), changed)).toBeNull();
		expect(guard(deleteSource({ source_path: "Inbox/Memo.m4a" }), changed)).toBeNull();
		expect(guard({ id: "I07", action: "skip", source_path: null }, changed)).toBeNull();
	});

	it.each<[Action, string, string]>([
		[addRelationship(), "expected_line", "Atlas/Topic.md"],
		[updateTracker(), "expected_value", "Daily/2026-03-01.md"],
		[replaceBetweenMarkers(), "expected_block_sha256", "Notes/Review.md"],
		[replaceSection(), "expected_section_sha256", "Notes/Plan.md"],
		[deleteSource(), "expected_body_sha256", "Inbox/Capture.md"],
		[deleteSource({ source_path: "Inbox/Capture.MD" }), "expected_body_sha256", "Inbox/Capture.MD"],
	])("refuses a changed %o on %s in %s", (action, field, path) => {
		const outcome = guard(action, { text: "user text", value: "user text" });

		expect(outcome).toEqual({
			kind: "failed",
			reason: `${action.action} refused: ${field} in ${path} changed since Tomo read it — decide in the Instruction Fixer`,
			refusal: { field, path },
		});
		expect(parseRefusalReason(outcome!.reason)).toEqual(outcome!.refusal);
	});

	it("builds the reason with refusalReason and puts no value in it", () => {
		const outcome = guard(updateTracker({ expected_value: "calm" }), { text: "secret", value: "secret" });
		expect(outcome?.reason).toBe(refusalReason("update_tracker", "expected_value", "Daily/2026-03-01.md"));
		expect(outcome?.reason).not.toContain("secret");
		expect(outcome?.reason).not.toContain("calm");
	});

	it('refuses "0" where none was expected', () => {
		expect(guard(updateTracker({ expected_value: "" }), { text: "0", value: "0" })?.refusal).toEqual({
			field: "expected_value",
			path: "Daily/2026-03-01.md",
		});
	});
});
