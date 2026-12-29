/**
 * T4.1 — Planner tests (RED phase)
 *
 * Covers:
 *   - resolveSingle: .md peer → sibling _instructions.json; .json → itself; unrelated → null; .md with no sibling → null
 *   - resolveBatch: alphabetical list; empty folder → empty array; missing folder → InboxNotFoundError
 *   - computeRemaining: canonical order within file; monotonic I## within kind; applied filter; fileId/summary populated
 *   - DependencyEdge: in-set link_to_moc → create_moc edge; cross-set NOT built
 *
 * [ref: PRD/F1, F6; SDD/Runtime View; Primary Flow]
 */

import { describe, expect, it } from "vitest";

import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import {
	InboxNotFoundError,
	actionKey,
	computeRemaining,
	droppedRecords,
	outcomeWithoutRun,
	refOfKey,
	resolveBatch,
	resolveSingle,
} from "../../../src/executor/planner.js";
import type { ResolvedSource } from "../../../src/executor/state.js";
import type {
	Action,
	AddRelationshipAction,
	CreateMocAction,
	InsertUnderMarkerAction,
	InstructionSet,
	LinkToMocAction,
	EditFrontmatterAction,
	MoveAssetAction,
	MoveNoteAction,
	RemoveUpLinkAction,
	ReplaceSectionAction,
	ResolveDeadLinkAction,
} from "../../../src/schema/types.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeInstructionSet(actions: Action[] = []): InstructionSet {
	return {
		schema_version: "3",
		type: "tomo-instructions",
		generated: "2026-04-28T10:00:00Z",
		profile: null,
		actions,
	};
}

function makeResolvedSource(
	fileId: string,
	sourcePath: string,
	actions: Action[] = [],
): ResolvedSource {
	return {
		fileId,
		sourcePath,
		instructionSet: makeInstructionSet(actions),
	};
}

function makeCreateMoc(id: string, source: string, destination: string, applied?: boolean): CreateMocAction {
	return {
		action: "create_moc",
		id,
		source,
		destination,
		title: `MOC for ${id}`,
		...(applied !== undefined ? { applied } : {}),
	};
}

function makeMoveNote(id: string, source: string, destination: string, applied?: boolean): MoveNoteAction {
	return {
		action: "move_note",
		id,
		source,
		destination,
		title: `Note ${id}`,
		...(applied !== undefined ? { applied } : {}),
	};
}

function makeEditFrontmatter(id: string, path: string, property: string): EditFrontmatterAction {
	return { action: "edit_frontmatter", id, path, property, operation: "set", value: null, expected: null };
}

function makeMoveAsset(id: string, source: string, destination: string): MoveAssetAction {
	return { action: "move_asset", id, source, destination };
}

function makeLinkToMoc(id: string, targetMoc: string, lineToAdd: string, targetMocPath?: string, applied?: boolean): LinkToMocAction {
	return {
		action: "link_to_moc",
		id,
		target_moc: targetMoc,
		line_to_add: lineToAdd,
		anchor: { type: "callout", value: "[!blocks] Key Concepts" },
		placement: "inside",
		...(targetMocPath !== undefined ? { target_moc_path: targetMocPath } : {}),
		...(applied !== undefined ? { applied } : {}),
	};
}

function makeInsertUnderMarker(id: string, targetPath: string): InsertUnderMarkerAction {
	return {
		action: "insert_under_marker",
		id,
		target_path: targetPath,
		anchor: { type: "heading", value: "Captures" },
		placement: "inside",
		content: "- entry",
	};
}

function makeReplaceSection(id: string, targetPath: string): ReplaceSectionAction {
	return {
		action: "replace_section",
		id,
		target_path: targetPath,
		anchor: { type: "heading", value: "Status" },
		content: "new body",
	};
}

function makeRemoveUpLink(id: string, path: string, link: string, applied?: boolean): RemoveUpLinkAction {
	return {
		action: "remove_up_link",
		id,
		path,
		link,
		...(applied !== undefined ? { applied } : {}),
	};
}

function makeResolveDeadLink(
	id: string,
	path: string,
	target: string,
	replace: string,
	applied?: boolean,
): ResolveDeadLinkAction {
	return {
		action: "resolve_dead_link",
		id,
		path,
		target,
		replace,
		...(applied !== undefined ? { applied } : {}),
	};
}

function makeAddRelationship(
	id: string,
	targetMocPath: string,
	marker: string,
	line: string,
	applied?: boolean,
): AddRelationshipAction {
	return {
		action: "add_relationship",
		id,
		target_moc_path: targetMocPath,
		marker,
		line,
		...(applied !== undefined ? { applied } : {}),
	};
}

async function seedInstructionSet(
	vault: FakeVaultFS,
	path: string,
	actions: Action[] = [],
): Promise<void> {
	await vault.create(path, JSON.stringify(makeInstructionSet(actions), null, 2) + "\n");
}

// ---------------------------------------------------------------------------
// resolveSingle
// ---------------------------------------------------------------------------

describe("resolveSingle", () => {
	it("given an .md peer whose sibling _instructions.json exists, returns the json path", async () => {
		const vault = new FakeVaultFS();
		await seedInstructionSet(vault, "inbox/2026-04-28_instructions.json");
		await vault.create("inbox/2026-04-28_instructions.md", "# peer");

		const result = await resolveSingle(vault, "inbox/2026-04-28_instructions.md");

		expect(result).toBe("inbox/2026-04-28_instructions.json");
	});

	it("given a _instructions.json path that exists, returns it directly", async () => {
		const vault = new FakeVaultFS();
		await seedInstructionSet(vault, "inbox/2026-04-28_instructions.json");

		const result = await resolveSingle(vault, "inbox/2026-04-28_instructions.json");

		expect(result).toBe("inbox/2026-04-28_instructions.json");
	});

	it("given an unrelated file path, returns null", async () => {
		const vault = new FakeVaultFS();
		await vault.create("Notes/some-note.md", "# random note");

		const result = await resolveSingle(vault, "Notes/some-note.md");

		expect(result).toBeNull();
	});

	it("given an .md peer whose sibling _instructions.json does not exist, returns null", async () => {
		const vault = new FakeVaultFS();
		await vault.create("inbox/2026-04-28_instructions.md", "# peer without json sibling");
		// deliberately NOT creating the .json sibling

		const result = await resolveSingle(vault, "inbox/2026-04-28_instructions.md");

		expect(result).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// resolveBatch
// ---------------------------------------------------------------------------

describe("resolveBatch", () => {
	it("returns all _instructions.json files in alphabetical order", async () => {
		const vault = new FakeVaultFS();
		await vault.createFolder("inbox");
		await seedInstructionSet(vault, "inbox/2026-04-28_instructions.json");
		await seedInstructionSet(vault, "inbox/2026-04-22_instructions.json");
		await seedInstructionSet(vault, "inbox/2026-04-25_instructions.json");
		// non-instructions files should be excluded
		await vault.create("inbox/notes.md", "# not instructions");
		await vault.create("inbox/2026-04-27_other.json", '{"not": "instructions"}');

		const result = await resolveBatch(vault, "inbox");

		expect(result).toEqual([
			"inbox/2026-04-22_instructions.json",
			"inbox/2026-04-25_instructions.json",
			"inbox/2026-04-28_instructions.json",
		]);
	});

	it("returns empty array when inbox folder exists but contains no _instructions.json files", async () => {
		const vault = new FakeVaultFS();
		await vault.createFolder("inbox");
		await vault.create("inbox/some-log.md", "# log");
		await vault.create("inbox/notes.json", '{"not": "instructions"}');

		const result = await resolveBatch(vault, "inbox");

		expect(result).toEqual([]);
	});

	it("throws InboxNotFoundError when the folder does not exist", async () => {
		const vault = new FakeVaultFS();

		await expect(resolveBatch(vault, "non-existent-inbox")).rejects.toThrow(
			InboxNotFoundError,
		);
	});

	it("InboxNotFoundError carries the folder path", async () => {
		const vault = new FakeVaultFS();

		try {
			await resolveBatch(vault, "missing/folder");
			expect.fail("should have thrown");
		} catch (err) {
			expect(err).toBeInstanceOf(InboxNotFoundError);
			expect((err as InboxNotFoundError).folder).toBe("missing/folder");
		}
	});
});

// ---------------------------------------------------------------------------
// computeRemaining — canonical order
// ---------------------------------------------------------------------------

describe("computeRemaining — canonical order", () => {
	it("applies canonical order: create_moc → move_note → link_to_moc across actions in a file", () => {
		const actions: Action[] = [
			makeLinkToMoc("I03", "moc/MyMOC.md", "- [[note]]"),
			makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md"),
			makeMoveNote("I02", "inbox/note2.md", "notes/note2.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		const kinds = records.map((r) => r.kind);
		expect(kinds).toEqual(["create_moc", "move_note", "link_to_moc"]);
	});

	it("plans insert_under_marker + replace_section in canonical order, after link_to_moc and before add_relationship", () => {
		const actions: Action[] = [
			makeAddRelationship("I04", "moc/MyMOC.md", "up::", "up:: [[X]]"),
			makeReplaceSection("I03", "Efforts/Status.md"),
			makeInsertUnderMarker("I02", "Efforts/Dev Log.md"),
			makeLinkToMoc("I01", "moc/MyMOC.md", "- [[note]]"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		// Regression guard: a kind missing from planner KIND_ORDER is silently
		// dropped from the execution list. Prove insert_under_marker and the new
		// replace_section are planned and land in their canonical slots.
		expect(records.map((r) => r.kind)).toEqual([
			"link_to_moc",
			"insert_under_marker",
			"replace_section",
			"add_relationship",
		]);
	});

	it("plans replace_between_markers directly after replace_section, whatever the ids say (#179)", () => {
		// Silent-drop guard + slot pin. Tomo plans around this order: section
		// inserts, then section replaces, then marker-block replaces.
		const actions: Action[] = [
			{
				id: "I01",
				action: "replace_between_markers",
				target_path: "Calendar/Weekly/2026-W13.md",
				start_marker: "%% tomo:s1 2026-W13 %%",
				end_marker: "%% /tomo:s1 2026-W13 %%",
				content: "- private review line",
			},
			makeEditFrontmatter("I02", "Atlas/note.md", "up"),
			makeReplaceSection("I03", "Efforts/Status.md"),
			makeInsertUnderMarker("I04", "Efforts/Dev Log.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records.map((r) => r.kind)).toEqual([
			"insert_under_marker",
			"replace_section",
			"replace_between_markers",
			"edit_frontmatter",
		]);
		// Run-log summary: path + start marker, never the replaced lines (Privacy L2).
		const rbm = records.find((r) => r.kind === "replace_between_markers");
		expect(rbm?.summary).toBe("Calendar/Weekly/2026-W13.md :: %% tomo:s1 2026-W13 %%");
		expect(rbm?.summary).not.toContain("private review line");
	});

	it("plans edit_frontmatter in its canonical slot after edit_note_text (silent-drop guard)", () => {
		// Regression guard: a kind missing from planner KIND_ORDER is silently
		// dropped from the execution list, invisible to handler/registry tests
		// run in isolation. This is the only test proving edit_frontmatter is
		// actually planned end-to-end, and it pins the slot — frontmatter edits
		// run beside the body editors, not after the update kinds.
		const actions: Action[] = [
			makeEditFrontmatter("I03", "Atlas/note.md", "up"),
			makeRemoveUpLink("I02", "Atlas/note.md", "Old Parent"),
			makeCreateMoc("I01", "inbox/moc.md", "moc/A.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records.map((r) => r.kind)).toEqual([
			"create_moc",
			"edit_frontmatter",
			"remove_up_link",
		]);
	});

	it("plans move_asset in its canonical slot beside move_note (silent-drop guard)", () => {
		// Regression guard: a kind missing from planner KIND_ORDER is silently
		// dropped from the execution list, invisible to handler/registry tests
		// run in isolation. This is the only test proving move_asset is actually
		// planned end-to-end — and it also pins the slot, since move_asset must
		// run beside move_note rather than after the update kinds.
		const actions: Action[] = [
			makeMoveAsset("I03", "inbox/foto.png", "assets/foto.png"),
			makeMoveNote("I02", "inbox/note.md", "notes/note.md"),
			makeCreateMoc("I01", "inbox/moc.md", "moc/A.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records.map((r) => r.kind)).toEqual(["create_moc", "move_note", "move_asset"]);
	});

	it("plans remove_up_link in its canonical slot beside edit_note_text (silent-drop guard)", () => {
		// Regression guard: a kind missing from planner KIND_ORDER is silently
		// dropped from the execution list, invisible to handler/registry tests
		// run in isolation. This is the only test proving remove_up_link is
		// actually planned end-to-end.
		const actions: Action[] = [
			makeAddRelationship("I04", "moc/MyMOC.md", "up::", "up:: [[X]]"),
			makeRemoveUpLink("I03", "022 Placeholders MOC.md", "021 Fleeting MOC"),
			makeLinkToMoc("I02", "moc/MyMOC.md", "- [[note]]"),
			makeCreateMoc("I01", "inbox/note.md", "moc/A.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records.map((r) => r.kind)).toEqual([
			"create_moc",
			"link_to_moc",
			"remove_up_link",
			"add_relationship",
		]);
	});

	it("plans resolve_dead_link in its canonical slot beside remove_up_link (silent-drop guard)", () => {
		// Regression guard: a kind missing from planner KIND_ORDER is silently
		// dropped from the execution list, invisible to handler/registry tests
		// run in isolation. This is the only test proving resolve_dead_link is
		// actually planned end-to-end.
		const actions: Action[] = [
			makeAddRelationship("I04", "moc/MyMOC.md", "up::", "up:: [[X]]"),
			makeResolveDeadLink("I03", "020 Active MOC.md", "023 Sparks MOC", ""),
			makeLinkToMoc("I02", "moc/MyMOC.md", "- [[note]]"),
			makeCreateMoc("I01", "inbox/note.md", "moc/A.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records.map((r) => r.kind)).toEqual([
			"create_moc",
			"link_to_moc",
			"resolve_dead_link",
			"add_relationship",
		]);
	});

	it("preserves monotonic I## order within each kind", () => {
		const actions: Action[] = [
			makeCreateMoc("I03", "inbox/note3.md", "moc/C.md"),
			makeCreateMoc("I01", "inbox/note1.md", "moc/A.md"),
			makeCreateMoc("I02", "inbox/note2.md", "moc/B.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		const ids = records.map((r) => r.id);
		expect(ids).toEqual(["I01", "I02", "I03"]);
	});

	it("filters out actions with applied: true from the execution list", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note1.md", "moc/A.md", true),
			makeCreateMoc("I02", "inbox/note2.md", "moc/B.md", false),
			makeCreateMoc("I03", "inbox/note3.md", "moc/C.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records).toHaveLength(2);
		expect(records.map((r) => r.id)).toEqual(["I02", "I03"]);
	});

	it("populates fileId on each ActionRecord", () => {
		const actions: Action[] = [makeCreateMoc("I01", "inbox/note1.md", "moc/A.md")];
		const sources = [makeResolvedSource("my-file.json", "inbox/my-file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records[0]?.fileId).toBe("my-file.json");
	});

	it("populates summary on each ActionRecord with a non-empty string", () => {
		const actions: Action[] = [makeCreateMoc("I01", "inbox/note1.md", "moc/A.md")];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(typeof records[0]?.summary).toBe("string");
		expect(records[0]!.summary.length).toBeGreaterThan(0);
	});

	it("sets outcome to null on new records", () => {
		const actions: Action[] = [makeCreateMoc("I01", "inbox/note1.md", "moc/A.md")];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records[0]?.outcome).toBeNull();
	});

	it("returns empty records when all actions are applied", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note1.md", "moc/A.md", true),
			makeMoveNote("I02", "inbox/note2.md", "notes/note2.md", true),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// computeRemaining — batch (multiple files)
// ---------------------------------------------------------------------------

describe("computeRemaining — batch file ordering", () => {
	it("processes files in alphabetical order by fileId, canonical order within each file", () => {
		const actionsA: Action[] = [makeMoveNote("I01", "inbox/n1.md", "notes/n1.md")];
		const actionsB: Action[] = [makeCreateMoc("I01", "inbox/n2.md", "moc/B.md")];
		// b-file comes before a-file alphabetically → a-file actions first since "a" < "b"
		const sources = [
			makeResolvedSource("b-file.json", "inbox/b-file.json", actionsB),
			makeResolvedSource("a-file.json", "inbox/a-file.json", actionsA),
		];

		const { records } = computeRemaining(sources);

		// a-file processed first (alphabetical), b-file second
		// a-file has move_note; b-file has create_moc
		// Within each file canonical order is applied, but files themselves are alphabetical
		expect(records[0]?.fileId).toBe("a-file.json");
		expect(records[1]?.fileId).toBe("b-file.json");
	});

	it("returns records across multiple files with correct fileIds", () => {
		const actionsA: Action[] = [makeCreateMoc("I01", "inbox/n1.md", "moc/A.md")];
		const actionsB: Action[] = [makeMoveNote("I01", "inbox/n2.md", "notes/n2.md")];
		const sources = [
			makeResolvedSource("a-file.json", "inbox/a-file.json", actionsA),
			makeResolvedSource("b-file.json", "inbox/b-file.json", actionsB),
		];

		const { records } = computeRemaining(sources);

		expect(records).toHaveLength(2);
		expect(records.map((r) => r.fileId)).toEqual(["a-file.json", "b-file.json"]);
	});
});

// ---------------------------------------------------------------------------
// computeRemaining — summary strings
// ---------------------------------------------------------------------------

describe("computeRemaining — summary strings", () => {
	it("create_moc summary contains source and destination", () => {
		const actions: Action[] = [makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md")];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records[0]?.summary).toContain("inbox/note.md");
		expect(records[0]?.summary).toContain("moc/MyMOC.md");
	});

	it("move_note summary contains source and destination", () => {
		const actions: Action[] = [makeMoveNote("I01", "inbox/note.md", "notes/note.md")];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records[0]?.summary).toContain("inbox/note.md");
		expect(records[0]?.summary).toContain("notes/note.md");
	});

	it("link_to_moc summary contains target_moc but NOT line_to_add (privacy H1)", () => {
		// Constitution L2 Privacy: audit log records metadata only — never the
		// content of an inserted line. The summary flows verbatim into the
		// run log table, so it must carry path/structural metadata only.
		const actions: Action[] = [makeLinkToMoc("I01", "moc/MyMOC.md", "- [[secret note]]")];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records[0]?.summary).toContain("moc/MyMOC.md");
		expect(records[0]?.summary).not.toContain("- [[secret note]]");
		expect(records[0]?.summary).not.toContain("secret note");
	});

	it("add_relationship summary contains paths and marker but NOT line content (privacy H1)", () => {
		const actions: Action[] = [{
			action: "add_relationship",
			id: "I01",
			target_moc_path: "moc/MyMOC.md",
			marker: "<--",
			line: "- [[secret relationship]]",
		} as Action];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records[0]?.summary).toContain("moc/MyMOC.md");
		expect(records[0]?.summary).toContain("<--");
		expect(records[0]?.summary).not.toContain("secret relationship");
	});

	it("remove_up_link summary contains path and link stem (privacy-safe: no note body content)", () => {
		const actions: Action[] = [
			makeRemoveUpLink("I01", "022 Placeholders MOC.md", "021 Fleeting MOC"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records[0]?.summary).toContain("022 Placeholders MOC.md");
		expect(records[0]?.summary).toContain("021 Fleeting MOC");
	});

	it("resolve_dead_link summary contains path, target, and the structural replace value (privacy-safe: no note body content)", () => {
		const actions: Action[] = [
			makeResolveDeadLink("I01", "020 Active MOC.md", "023 Sparks MOC", "[[023 Sparks (MOC)]]"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records[0]?.summary).toContain("020 Active MOC.md");
		expect(records[0]?.summary).toContain("023 Sparks MOC");
		expect(records[0]?.summary).toContain("[[023 Sparks (MOC)]]");
	});

	it("update_tracker summary contains path and field but NOT value (privacy H1)", () => {
		const actions: Action[] = [{
			action: "update_tracker",
			id: "I01",
			daily_note_path: "daily/2026-05-01.md",
			date: "2026-05-01",
			field: "weight_kg",
			value: 99.9,
			syntax: "inline_field",
		} as Action];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { records } = computeRemaining(sources);

		expect(records[0]?.summary).toContain("daily/2026-05-01.md");
		expect(records[0]?.summary).toContain("weight_kg");
		expect(records[0]?.summary).not.toContain("99.9");
	});
});

// ---------------------------------------------------------------------------
// computeRemaining — dependency graph
// ---------------------------------------------------------------------------

describe("computeRemaining — dependency graph", () => {
	it("builds an in-set dependency edge when link_to_moc target matches create_moc destination", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md"),
			makeLinkToMoc("I02", "MyMOC", "- [[note]]", "moc/MyMOC.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { dependencies } = computeRemaining(sources);

		expect(dependencies).toHaveLength(1);
		expect(dependencies[0]?.dependent).toBe("file.json::I02");
		expect(dependencies[0]?.dependsOn).toBe("file.json::I01");
	});

	it("uses target_moc_path (preferred) over target_moc for dependency matching", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md"),
			// target_moc_path matches destination → dependency edge formed
			makeLinkToMoc("I02", "SomeOtherName", "- [[note]]", "moc/MyMOC.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { dependencies } = computeRemaining(sources);

		expect(dependencies).toHaveLength(1);
		expect(dependencies[0]?.dependent).toBe("file.json::I02");
	});

	it("falls back to target_moc when target_moc_path is absent and destination matches", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md"),
			makeLinkToMoc("I02", "moc/MyMOC.md", "- [[note]]"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { dependencies } = computeRemaining(sources);

		expect(dependencies).toHaveLength(1);
		expect(dependencies[0]?.dependent).toBe("file.json::I02");
		expect(dependencies[0]?.dependsOn).toBe("file.json::I01");
	});

	it("does NOT build a dependency edge when MOC paths do not match", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/DifferentMOC.md"),
			makeLinkToMoc("I02", "moc/MyMOC.md", "- [[note]]", "moc/MyMOC.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { dependencies } = computeRemaining(sources);

		expect(dependencies).toHaveLength(0);
	});

	it("does NOT build cross-file dependency edges", () => {
		// create_moc in file A, link_to_moc in file B — cross-set, NOT a dependency
		const actionsA: Action[] = [makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md")];
		const actionsB: Action[] = [makeLinkToMoc("I01", "moc/MyMOC.md", "- [[note]]", "moc/MyMOC.md")];
		const sources = [
			makeResolvedSource("a-file.json", "inbox/a-file.json", actionsA),
			makeResolvedSource("b-file.json", "inbox/b-file.json", actionsB),
		];

		const { dependencies } = computeRemaining(sources);

		expect(dependencies).toHaveLength(0);
	});

	it("returns empty dependencies when no link_to_moc matches any create_moc", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/A.md"),
			makeLinkToMoc("I02", "moc/UnrelatedMOC.md", "- [[note]]", "moc/UnrelatedMOC.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { dependencies } = computeRemaining(sources);

		expect(dependencies).toHaveLength(0);
	});

	it("builds multiple dependency edges when multiple link_to_moc actions reference the same create_moc", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md"),
			makeLinkToMoc("I02", "moc/MyMOC.md", "- [[note1]]", "moc/MyMOC.md"),
			makeLinkToMoc("I03", "moc/MyMOC.md", "- [[note2]]", "moc/MyMOC.md"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { dependencies } = computeRemaining(sources);

		expect(dependencies).toHaveLength(2);
		const dependents = dependencies.map((d) => d.dependent).sort();
		expect(dependents).toEqual(["file.json::I02", "file.json::I03"]);
		expect(dependencies.every((d) => d.dependsOn === "file.json::I01")).toBe(true);
	});

	// F-43 collision-guard cascade — add_relationship → create_moc edges
	// must exist so a failed create_moc cascades to its dependent
	// add_relationship actions (no partial application).
	it("builds an in-set dependency edge when add_relationship target_moc_path matches create_moc destination", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md"),
			makeAddRelationship("I02", "moc/MyMOC.md", "up", "up:: [[OtherMOC]]"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { dependencies } = computeRemaining(sources);

		expect(dependencies).toHaveLength(1);
		expect(dependencies[0]?.dependent).toBe("file.json::I02");
		expect(dependencies[0]?.dependsOn).toBe("file.json::I01");
	});

	it("does NOT build an add_relationship → create_moc edge when paths do not match", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/DifferentMOC.md"),
			makeAddRelationship("I02", "moc/MyMOC.md", "up", "up:: [[OtherMOC]]"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { dependencies } = computeRemaining(sources);

		expect(dependencies).toHaveLength(0);
	});

	it("builds both link_to_moc and add_relationship edges to the same create_moc", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md"),
			makeLinkToMoc("I02", "moc/MyMOC.md", "- [[note]]", "moc/MyMOC.md"),
			makeAddRelationship("I03", "moc/MyMOC.md", "up", "up:: [[Parent]]"),
		];
		const sources = [makeResolvedSource("file.json", "inbox/file.json", actions)];

		const { dependencies } = computeRemaining(sources);

		expect(dependencies).toHaveLength(2);
		const dependents = dependencies.map((d) => d.dependent).sort();
		expect(dependents).toEqual(["file.json::I02", "file.json::I03"]);
		expect(dependencies.every((d) => d.dependsOn === "file.json::I01")).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// depends_on — declared dependency edges (wire v3, Tomo spec 036 F5)
//
// Semantics are the ones we committed to Tomo in the 2026-09-09 handoff
// (their status_note: "Q5 accepted — you were right to refuse"):
//   Q1  required, and `[]` is a positive assertion rather than a gap
//   Q4  UNION with the derived edges, never override; honoured on any kind
//   Q5  an id absent from the set makes the dependent skip, not execute
// ---------------------------------------------------------------------------

/** A delete_source with an explicit `depends_on`. */
function makeDeleteSource(
	id: string,
	sourcePath: string,
	dependsOn: readonly string[],
): Action {
	return {
		id,
		action: "delete_source",
		source_path: sourcePath,
		reason: "origin consumed",
		depends_on: dependsOn,
	};
}

describe("computeRemaining — declared depends_on edges", () => {
	it("builds one edge per depends_on entry, keyed fileId::id", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md"),
			makeDeleteSource("I05", "inbox/origin.md", ["I01"]),
		];
		const { dependencies } = computeRemaining([
			makeResolvedSource("file.json", "inbox/file.json", actions),
		]);

		const declared = dependencies.filter((d) => d.dependent === "file.json::I05");
		expect(declared).toHaveLength(1);
		expect(declared[0]?.dependsOn).toBe("file.json::I01");
	});

	it("builds an edge for EVERY id — AND semantics need all of them present", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/a.md", "moc/A.md"),
			makeCreateMoc("I02", "inbox/b.md", "moc/B.md"),
			makeDeleteSource("I05", "inbox/origin.md", ["I01", "I02"]),
		];
		const { dependencies } = computeRemaining([
			makeResolvedSource("file.json", "inbox/file.json", actions),
		]);

		const deps = dependencies
			.filter((d) => d.dependent === "file.json::I05")
			.map((d) => d.dependsOn)
			.sort();
		expect(deps).toEqual(["file.json::I01", "file.json::I02"]);
	});

	it("an empty depends_on produces no edge and no dangling id (Q1 — [] means 'just do it')", () => {
		const actions: Action[] = [makeDeleteSource("I05", "inbox/origin.md", [])];
		const { dependencies, danglingIds } = computeRemaining([
			makeResolvedSource("file.json", "inbox/file.json", actions),
		]);

		expect(dependencies).toHaveLength(0);
		expect(danglingIds).toHaveLength(0);
	});

	it("UNIONS with derived edges — a declared edge never retires the F-43 one (Q4)", () => {
		// add_relationship carries a derived edge to its create_moc. Naming a
		// DIFFERENT action in depends_on must add to that, not replace it.
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md"),
			makeLinkToMoc("I02", "moc/MyMOC.md", "- [[note]]", "moc/MyMOC.md"),
			{
				...makeAddRelationship("I03", "moc/MyMOC.md", "up", "up:: [[Parent]]"),
				depends_on: ["I02"],
			} as Action,
		];
		const { dependencies } = computeRemaining([
			makeResolvedSource("file.json", "inbox/file.json", actions),
		]);

		const i03 = dependencies
			.filter((d) => d.dependent === "file.json::I03")
			.map((d) => d.dependsOn)
			.sort();
		// derived (I01, the create_moc) AND declared (I02) — both survive.
		expect(i03).toEqual(["file.json::I01", "file.json::I02"]);
	});

	it("reports a dangling id — one naming an action absent from the set (Q5)", () => {
		const actions: Action[] = [
			makeCreateMoc("I01", "inbox/note.md", "moc/MyMOC.md"),
			makeDeleteSource("I05", "inbox/origin.md", ["I99"]),
		];
		const { danglingIds } = computeRemaining([
			makeResolvedSource("file.json", "inbox/file.json", actions),
		]);

		expect(danglingIds).toEqual(["file.json::I99"]);
	});

	it("keeps ids separate per source — two sets both numbering from I01 do not share a graph", () => {
		const setA: Action[] = [
			makeCreateMoc("I01", "inbox/a.md", "moc/A.md"),
			makeDeleteSource("I05", "inbox/origin-a.md", ["I01"]),
		];
		const setB: Action[] = [
			makeCreateMoc("I01", "inbox/b.md", "moc/B.md"),
			makeDeleteSource("I05", "inbox/origin-b.md", ["I01"]),
		];
		const { dependencies } = computeRemaining([
			makeResolvedSource("a.json", "inbox/a.json", setA),
			makeResolvedSource("b.json", "inbox/b.json", setB),
		]);

		expect(dependencies).toContainEqual({
			dependent: "a.json::I05",
			dependsOn: "a.json::I01",
		});
		expect(dependencies).toContainEqual({
			dependent: "b.json::I05",
			dependsOn: "b.json::I01",
		});
		// No edge crosses the file boundary.
		expect(
			dependencies.some((d) => d.dependent.startsWith("a.json") && d.dependsOn.startsWith("b.json")),
		).toBe(false);
		expect(
			dependencies.some((d) => d.dependent.startsWith("b.json") && d.dependsOn.startsWith("a.json")),
		).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// computeRemaining — dropped actions (spec 009 F6-AC5, F6-AC6)
// ---------------------------------------------------------------------------

describe("computeRemaining — dropped actions", () => {
	const dropped = (action: Action): Action => ({ ...action, dropped: true });

	it("droppedRecords: the dropped actions as preview rows, sets in order, nothing else", () => {
		const records = droppedRecords([
			makeResolvedSource("b.json", "inbox/b.json", [dropped(makeMoveNote("I01", "in/c.md", "out/c.md"))]),
			makeResolvedSource("a.json", "inbox/a.json", [
				makeMoveNote("I01", "in/a.md", "out/a.md"),
				dropped(makeMoveNote("I02", "in/b.md", "out/b.md")),
				makeMoveNote("I03", "in/d.md", "out/d.md", true),
			]),
		]);

		expect(records).toEqual([
			{ fileId: "a.json", id: "I02", kind: "move_note", summary: "in/b.md → out/b.md", outcome: null },
			{ fileId: "b.json", id: "I01", kind: "move_note", summary: "in/c.md → out/c.md", outcome: null },
		]);
		expect(droppedRecords([makeResolvedSource("a.json", "inbox/a.json", [makeMoveNote("I01", "a", "b")])])).toEqual([]);
	});

	it("F6-AC5: a dropped action is not planned and is reported in droppedKeys", () => {
		const { records, droppedKeys } = computeRemaining([
			makeResolvedSource("file.json", "inbox/file.json", [
				makeMoveNote("I01", "in/a.md", "out/a.md"),
				dropped(makeMoveNote("I02", "in/b.md", "out/b.md")),
			]),
		]);

		expect(records.map((r) => r.id)).toEqual(["I01"]);
		expect(droppedKeys).toEqual(["file.json::I02"]);
	});

	it("F6-AC6: applied and dropped are skipped, an undecided action is planned again", () => {
		const { records, droppedKeys } = computeRemaining([
			makeResolvedSource("file.json", "inbox/file.json", [
				makeMoveNote("I01", "in/a.md", "out/a.md", true),
				dropped(makeMoveNote("I02", "in/b.md", "out/b.md")),
				makeMoveNote("I03", "in/c.md", "out/c.md", false),
				makeMoveNote("I04", "in/d.md", "out/d.md"),
			]),
		]);

		expect(records.map((r) => r.id)).toEqual(["I03", "I04"]);
		expect(droppedKeys).toEqual(["file.json::I02"]);
	});

	it("keeps the edge to a dropped action, so its dependent can be withheld", () => {
		const { dependencies, danglingIds } = computeRemaining([
			makeResolvedSource("file.json", "inbox/file.json", [
				dropped(makeMoveNote("I01", "in/a.md", "out/a.md")),
				{ action: "delete_source", id: "I05", source_path: "in/origin.md", reason: "approved", depends_on: ["I01"] },
			]),
		]);

		expect(dependencies).toEqual([{ dependent: "file.json::I05", dependsOn: "file.json::I01" }]);
		expect(danglingIds).toEqual([]);
	});

	it("keys dropped actions per set, and reports none for a set without drops", () => {
		const { droppedKeys } = computeRemaining([
			makeResolvedSource("b.json", "inbox/b.json", [dropped(makeMoveNote("I01", "in/a.md", "out/a.md"))]),
			makeResolvedSource("a.json", "inbox/a.json", [makeMoveNote("I01", "in/a.md", "out/a.md")]),
		]);

		expect(droppedKeys).toEqual(["b.json::I01"]);
	});
});

// ---------------------------------------------------------------------------
// computeRemaining — restricted to one action (spec 009 F6-AC3, ADR-6)
// ---------------------------------------------------------------------------

describe("computeRemaining — only one action", () => {
	const dropped = (action: Action): Action => ({ ...action, dropped: true });
	const set = (): ResolvedSource =>
		makeResolvedSource("file.json", "inbox/file.json", [
			makeMoveNote("I01", "in/a.md", "out/a.md"),
			makeMoveNote("I02", "in/b.md", "out/b.md"),
			makeMoveNote("I03", "in/c.md", "out/c.md", true),
			dropped(makeMoveNote("I04", "in/d.md", "out/d.md")),
			{ action: "delete_source", id: "I05", source_path: "in/a.md", reason: "approved", depends_on: ["I02"] },
		]);

	it("F6-AC3: plans the target alone and defers every other pending record", () => {
		const plan = computeRemaining([set()], { only: "file.json::I02" });

		expect(plan.records.map((r) => r.id)).toEqual(["I02"]);
		expect(plan.deferredKeys).toEqual(["file.json::I01", "file.json::I05"]);
	});

	it("keeps the dependency edges and the dropped keys of the whole set", () => {
		const plan = computeRemaining([set()], { only: "file.json::I05" });

		expect(plan.records.map((r) => r.id)).toEqual(["I05"]);
		expect(plan.dependencies).toEqual([{ dependent: "file.json::I05", dependsOn: "file.json::I02" }]);
		expect(plan.droppedKeys).toEqual(["file.json::I04"]);
		expect(plan.deferredKeys).toEqual(["file.json::I01", "file.json::I02"]);
	});

	it.each([
		["an applied action", "file.json::I03"],
		["a dropped action", "file.json::I04"],
		["an unknown id", "file.json::I99"],
		["the id in another set", "other.json::I01"],
	])("plans nothing for %s and defers every pending record", (_name, only) => {
		const plan = computeRemaining([set()], { only });

		expect(plan.records).toEqual([]);
		expect(plan.deferredKeys).toEqual(["file.json::I01", "file.json::I02", "file.json::I05"]);
	});

	it("a run of the whole set defers nothing", () => {
		const plan = computeRemaining([set()]);

		expect(plan.records.map((r) => r.id)).toEqual(["I01", "I02", "I05"]);
		expect(plan.deferredKeys).toEqual([]);
	});
});

describe("actionKey / refOfKey — the `fileId::id` key of an action", () => {
	it("refOfKey is the inverse of actionKey", () => {
		const key = actionKey("inbox/a_instructions.json", "I07");
		expect(key).toBe("inbox/a_instructions.json::I07");
		expect(refOfKey(key)).toEqual({ fileId: "inbox/a_instructions.json", id: "I07" });
	});

	it("splits at the last `::`: a path may hold one, an id never does", () => {
		const fileId = "inbox/odd::name_instructions.json";
		expect(refOfKey(actionKey(fileId, "I01"))).toEqual({ fileId, id: "I01" });
	});
});

describe("outcomeWithoutRun — a single action that is not planned", () => {
	it("an unknown action → failed", () => {
		expect(outcomeWithoutRun(undefined, "I99")).toEqual({ kind: "failed", reason: "Action I99 not found in source" });
	});

	it("an applied action → skipped-already", () => {
		expect(outcomeWithoutRun(makeMoveNote("I01", "in/a.md", "out/a.md", true), "I01")).toEqual({
			kind: "skipped-already",
		});
	});

	it("a dropped action → failed", () => {
		expect(outcomeWithoutRun({ ...makeMoveNote("I01", "in/a.md", "out/a.md"), dropped: true }, "I01")).toEqual({
			kind: "failed",
			reason: "Action I01 is dropped",
		});
	});

	it("a pending action that was not planned → failed", () => {
		expect(outcomeWithoutRun(makeMoveNote("I01", "in/a.md", "out/a.md"), "I01")).toEqual({
			kind: "failed",
			reason: "Action I01 was not planned",
		});
	});
});
