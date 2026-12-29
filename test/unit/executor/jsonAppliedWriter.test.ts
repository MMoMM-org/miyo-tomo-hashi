/**
 * T4.2 — JsonAppliedWriter tests (RED phase)
 *
 * Covers:
 *   - Setting applied: true on a target action does NOT change other actions
 *   - JSON is reformatted with 2-space indent + trailing newline
 *   - Writer is atomic (concurrent writes serialize via vault.process)
 *   - Writer never sets applied: false
 *
 * [ref: PRD/F5; SDD/Atomic JSON Applied-Flag Write]
 */

import { describe, expect, it, vi } from "vitest";

import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import {
	markActionApplied,
	markActionsApplied,
	markActionDropped,
	markActionFields,
} from "../../../src/executor/jsonAppliedWriter.js";
import type {
	Action,
	AddRelationshipAction,
	CreateMocAction,
	InstructionSet,
	MoveNoteAction,
} from "../../../src/schema/types.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeInstructionSet(actions: Action[]): InstructionSet {
	return {
		schema_version: "3",
		type: "tomo-instructions",
		generated: "2026-04-28T10:00:00Z",
		profile: null,
		actions,
	};
}

function makeCreateMoc(id: string, applied?: boolean): CreateMocAction {
	return {
		action: "create_moc",
		id,
		source: `inbox/${id}.md`,
		destination: `moc/${id}.md`,
		title: `MOC ${id}`,
		...(applied !== undefined ? { applied } : {}),
	};
}

function makeMoveNote(id: string, applied?: boolean): MoveNoteAction {
	return {
		action: "move_note",
		id,
		source: `inbox/${id}.md`,
		destination: `notes/${id}.md`,
		title: `Note ${id}`,
		...(applied !== undefined ? { applied } : {}),
	};
}

async function seedFile(vault: FakeVaultFS, path: string, set: InstructionSet): Promise<void> {
	await vault.create(path, JSON.stringify(set, null, 2) + "\n");
}

// ---------------------------------------------------------------------------
// markActionApplied — non-mutation of other actions
// ---------------------------------------------------------------------------

describe("markActionApplied — non-mutation of other actions", () => {
	it("sets applied: true on the target action without changing other actions", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([
			makeCreateMoc("I01"),
			makeCreateMoc("I02"),
			makeCreateMoc("I03"),
		]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionApplied(vault, "inbox/test_instructions.json", "I02");

		const updated = JSON.parse(await vault.read("inbox/test_instructions.json")) as InstructionSet;
		const i01 = updated.actions.find((a) => a.id === "I01");
		const i02 = updated.actions.find((a) => a.id === "I02");
		const i03 = updated.actions.find((a) => a.id === "I03");

		expect(i02?.applied).toBe(true);
		expect(i01?.applied).toBeUndefined();
		expect(i03?.applied).toBeUndefined();
	});

	it("does not alter action fields other than applied on the target action", async () => {
		const vault = new FakeVaultFS();
		const original = makeCreateMoc("I01");
		const set = makeInstructionSet([original]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionApplied(vault, "inbox/test_instructions.json", "I01");

		const updated = JSON.parse(await vault.read("inbox/test_instructions.json")) as InstructionSet;
		const action = updated.actions[0] as CreateMocAction;

		expect(action.id).toBe(original.id);
		expect(action.action).toBe(original.action);
		expect(action.source).toBe(original.source);
		expect(action.destination).toBe(original.destination);
		expect(action.title).toBe(original.title);
	});

	it("preserves non-action fields on the instruction set", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01")]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionApplied(vault, "inbox/test_instructions.json", "I01");

		const updated = JSON.parse(await vault.read("inbox/test_instructions.json")) as InstructionSet;

		expect(updated.schema_version).toBe("3");
		expect(updated.type).toBe("tomo-instructions");
		expect(updated.generated).toBe("2026-04-28T10:00:00Z");
		expect(updated.profile).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// markActionApplied — JSON formatting
// ---------------------------------------------------------------------------

describe("markActionApplied — JSON formatting", () => {
	it("outputs 2-space indented JSON with a trailing newline", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01")]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionApplied(vault, "inbox/test_instructions.json", "I01");

		const raw = await vault.read("inbox/test_instructions.json");

		expect(raw.endsWith("\n")).toBe(true);
		// 2-space indent — second-level keys have exactly 2 spaces
		expect(raw).toContain('\n  "schema_version"');
	});
});

// ---------------------------------------------------------------------------
// markActionApplied — monotonicity (never sets applied: false)
// ---------------------------------------------------------------------------

describe("markActionApplied — monotonicity", () => {
	it("does not set applied: false on an action that already has applied: true", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01", true)]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		// Calling markActionApplied on an already-applied action should be idempotent
		await markActionApplied(vault, "inbox/test_instructions.json", "I01");

		const updated = JSON.parse(await vault.read("inbox/test_instructions.json")) as InstructionSet;
		expect(updated.actions[0]?.applied).toBe(true);
	});

	it("does not change applied: false on actions other than the target", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([
			makeCreateMoc("I01", false),
			makeCreateMoc("I02"),
		]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionApplied(vault, "inbox/test_instructions.json", "I02");

		const updated = JSON.parse(await vault.read("inbox/test_instructions.json")) as InstructionSet;
		const i01 = updated.actions.find((a) => a.id === "I01");
		expect(i01?.applied).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// markActionApplied — atomicity
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// markActionsApplied — batch (H5)
// ---------------------------------------------------------------------------

describe("markActionsApplied — batch (H5)", () => {
	it("sets applied:true on every listed id in a single processJSON call", async () => {
		// Pre-fix code did N writes for N applied actions per source — N
		// read+parse+serialize+write cycles serialized through Obsidian's
		// per-path queue. Batch consolidates them.
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([
			makeCreateMoc("I01"),
			makeCreateMoc("I02"),
			makeCreateMoc("I03"),
		]);
		await seedFile(vault, "inbox/batch_instructions.json", set);
		const spy = vi.spyOn(vault, "processJSON");

		await markActionsApplied(vault, "inbox/batch_instructions.json", [
			"I01",
			"I03",
		]);

		expect(spy).toHaveBeenCalledTimes(1);

		const updated = JSON.parse(
			await vault.read("inbox/batch_instructions.json"),
		) as InstructionSet;
		expect(updated.actions.find((a) => a.id === "I01")?.applied).toBe(true);
		expect(updated.actions.find((a) => a.id === "I02")?.applied).toBeUndefined();
		expect(updated.actions.find((a) => a.id === "I03")?.applied).toBe(true);
	});

	it("is a no-op when given an empty id list (no processJSON call)", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01")]);
		await seedFile(vault, "inbox/batch_instructions.json", set);
		const spy = vi.spyOn(vault, "processJSON");

		await markActionsApplied(vault, "inbox/batch_instructions.json", []);

		expect(spy).not.toHaveBeenCalled();
	});

	it("preserves non-action fields and 2-space indent + trailing newline", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01"), makeCreateMoc("I02")]);
		await seedFile(vault, "inbox/batch_instructions.json", set);

		await markActionsApplied(vault, "inbox/batch_instructions.json", [
			"I01",
			"I02",
		]);

		const raw = await vault.read("inbox/batch_instructions.json");
		expect(raw.endsWith("\n")).toBe(true);
		expect(raw).toContain('\n  "schema_version"');

		const updated = JSON.parse(raw) as InstructionSet;
		expect(updated.schema_version).toBe("3");
		expect(updated.type).toBe("tomo-instructions");
	});
});

describe("markActionApplied — atomicity", () => {
	it("concurrent writes on different actionIds both appear without overwriting each other", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([
			makeMoveNote("I01"),
			makeMoveNote("I02"),
		]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		// Fire both concurrently — FakeVaultFS serializes via per-path Promise queue
		await Promise.all([
			markActionApplied(vault, "inbox/test_instructions.json", "I01"),
			markActionApplied(vault, "inbox/test_instructions.json", "I02"),
		]);

		const updated = JSON.parse(await vault.read("inbox/test_instructions.json")) as InstructionSet;
		const i01 = updated.actions.find((a) => a.id === "I01");
		const i02 = updated.actions.find((a) => a.id === "I02");

		expect(i01?.applied).toBe(true);
		expect(i02?.applied).toBe(true);
	});

	it("concurrent writes on the same actionId result in applied: true (idempotent)", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01")]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await Promise.all([
			markActionApplied(vault, "inbox/test_instructions.json", "I01"),
			markActionApplied(vault, "inbox/test_instructions.json", "I01"),
		]);

		const updated = JSON.parse(await vault.read("inbox/test_instructions.json")) as InstructionSet;
		expect(updated.actions[0]?.applied).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// markActionFields — T1.2 (Instruction Fixer atomic writer)
// [ref: SDD/ADR-9; PRD/F4]
// ---------------------------------------------------------------------------

describe("markActionFields — patches only the matching id", () => {
	it("patches the target action; other actions are byte-identical", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([
			makeCreateMoc("I01"),
			makeCreateMoc("I02"),
			makeCreateMoc("I03"),
		]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionFields(vault, "inbox/test_instructions.json", "I02", {
			title: "Fixed title",
		});

		const updated = JSON.parse(
			await vault.read("inbox/test_instructions.json"),
		) as InstructionSet;
		const i01 = updated.actions.find((a) => a.id === "I01") as CreateMocAction;
		const i02 = updated.actions.find((a) => a.id === "I02") as CreateMocAction;
		const i03 = updated.actions.find((a) => a.id === "I03") as CreateMocAction;

		expect(i02.title).toBe("Fixed title");
		expect(i01).toEqual(makeCreateMoc("I01"));
		expect(i03).toEqual(makeCreateMoc("I03"));
	});

	it("merges only the given patch fields — untouched fields on the target keep their original value", async () => {
		const vault = new FakeVaultFS();
		const original = makeMoveNote("I01");
		const set = makeInstructionSet([original]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionFields(vault, "inbox/test_instructions.json", "I01", {
			destination: "notes/I01-renamed.md",
		});

		const updated = JSON.parse(
			await vault.read("inbox/test_instructions.json"),
		) as InstructionSet;
		const action = updated.actions[0] as MoveNoteAction;

		expect(action.destination).toBe("notes/I01-renamed.md");
		expect(action.id).toBe(original.id);
		expect(action.action).toBe(original.action);
		expect(action.source).toBe(original.source);
		expect(action.title).toBe(original.title);
	});

	it("preserves non-action fields on the instruction set", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01")]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionFields(vault, "inbox/test_instructions.json", "I01", {
			title: "Fixed",
		});

		const updated = JSON.parse(
			await vault.read("inbox/test_instructions.json"),
		) as InstructionSet;

		expect(updated.schema_version).toBe("3");
		expect(updated.type).toBe("tomo-instructions");
		expect(updated.generated).toBe("2026-04-28T10:00:00Z");
		expect(updated.profile).toBeNull();
	});
});

describe("markActionFields — applied monotonicity", () => {
	it("does not lower applied:true back to false via the patch", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01", true)]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionFields(vault, "inbox/test_instructions.json", "I01", {
			applied: false,
			title: "Retried title",
		} as Partial<Action>);

		const updated = JSON.parse(
			await vault.read("inbox/test_instructions.json"),
		) as InstructionSet;
		const action = updated.actions[0] as CreateMocAction;

		expect(action.applied).toBe(true);
		// Non-monotonic field in the same patch still applies.
		expect(action.title).toBe("Retried title");
	});

	it("does not lower applied:true when the patch carries `applied: undefined` (key present, value undefined)", async () => {
		// exactOptionalPropertyTypes is OFF in this repo's tsconfig, so
		// Partial<Action> legally accepts `{ applied: undefined }` with the
		// key present. Object spread then overwrites applied:true with
		// undefined — a `=== false` guard misses this, and JSON.stringify
		// drops the key entirely, reverting an already-applied action.
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01", true)]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionFields(vault, "inbox/test_instructions.json", "I01", {
			applied: undefined,
			title: "Retried title",
		} as Partial<Action>);

		const updated = JSON.parse(
			await vault.read("inbox/test_instructions.json"),
		) as InstructionSet;
		const action = updated.actions[0] as CreateMocAction;

		expect(action.applied).toBe(true);
		expect(action.title).toBe("Retried title");
	});

	it("allows the patch to set applied:true when previously false/undefined", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01", false)]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionFields(vault, "inbox/test_instructions.json", "I01", {
			applied: true,
		});

		const updated = JSON.parse(
			await vault.read("inbox/test_instructions.json"),
		) as InstructionSet;
		expect(updated.actions[0]?.applied).toBe(true);
	});
});

describe("markActionFields — atomic write / formatting", () => {
	it("writes 2-space indented JSON with a trailing newline", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01")]);
		await seedFile(vault, "inbox/test_instructions.json", set);

		await markActionFields(vault, "inbox/test_instructions.json", "I01", {
			title: "Fixed",
		});

		const raw = await vault.read("inbox/test_instructions.json");

		expect(raw.endsWith("\n")).toBe(true);
		expect(raw).toContain('\n  "schema_version"');
	});
});

describe("markActionFields — no-op patch", () => {
	it("leaves the file byte-for-byte unchanged when the patch is empty", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([
			makeCreateMoc("I01"),
			makeMoveNote("I02"),
		]);
		await seedFile(vault, "inbox/test_instructions.json", set);
		const before = await vault.read("inbox/test_instructions.json");

		await markActionFields(vault, "inbox/test_instructions.json", "I01", {});

		const after = await vault.read("inbox/test_instructions.json");
		expect(after).toBe(before);
	});
});

describe("markActionFields — failure/denial paths", () => {
	it("rejects when the underlying vault operation fails (unparsable content)", async () => {
		// FakeVaultFS.process treats a missing path as empty content ("")
		// rather than throwing — so processJSON's own JSON.parse is what
		// fails here. The point under test is that markActionFields has no
		// try/catch of its own: any vault-level failure propagates to the
		// caller rather than being swallowed as a silent success.
		const vault = new FakeVaultFS();

		await expect(
			markActionFields(vault, "inbox/does_not_exist.json", "I01", {
				title: "Fixed",
			}),
		).rejects.toThrow(SyntaxError);
	});

	it("rejects when actionId matches no action in the set, and does not rewrite the file", async () => {
		// Design decision: a stale/typo'd actionId must fail loudly, not
		// silently no-op. A silent no-op would let a Phase 3 UI bug look
		// like a successful save while nothing was written.
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeCreateMoc("I01"), makeCreateMoc("I02")]);
		await seedFile(vault, "inbox/test_instructions.json", set);
		const before = await vault.read("inbox/test_instructions.json");

		await expect(
			markActionFields(vault, "inbox/test_instructions.json", "I99", {
				title: "Fixed",
			}),
		).rejects.toThrow(/no action with id "I99"/);

		const after = await vault.read("inbox/test_instructions.json");
		expect(after).toBe(before);
	});
});

// ---------------------------------------------------------------------------
// Spec 009 T4.3 — markActionsApplied with patches, markActionDropped
// [ref: SDD/Internal API Changes]
// ---------------------------------------------------------------------------

const V5_PATH = "inbox/v5_instructions.json";

function makeRelationship(
	id: string,
	expectedLine: string,
	extra: Partial<AddRelationshipAction> = {},
): AddRelationshipAction {
	return {
		action: "add_relationship",
		id,
		target_moc_path: "Topic.md",
		marker: "up::",
		line: "up:: [[Home]] [[New]]",
		expected_line: expectedLine,
		...extra,
	};
}

async function readSet(vault: FakeVaultFS, path: string): Promise<InstructionSet> {
	return JSON.parse(await vault.read(path)) as InstructionSet;
}

function relationshipIn(set: InstructionSet, id: string): AddRelationshipAction {
	return set.actions.find((a) => a.id === id) as AddRelationshipAction;
}

describe("markActionsApplied — patches (spec 009)", () => {
	it("writes applied flags and replaced expectations in one processJSON", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([
				makeMoveNote("I01"),
				makeRelationship("I02", "up:: [[Old]] [[Home]]"),
				makeRelationship("I03", "up:: [[Other]]"),
			]),
		);
		const spy = vi.spyOn(vault, "processJSON");

		await markActionsApplied(
			vault,
			V5_PATH,
			["I01"],
			new Map([["I02", { expected_line: "up:: [[Areas/New|Old]] [[Home]]" }]]),
		);

		expect(spy).toHaveBeenCalledTimes(1);
		const updated = await readSet(vault, V5_PATH);
		expect(updated.actions.find((a) => a.id === "I01")?.applied).toBe(true);
		const patched = relationshipIn(updated, "I02");
		expect(patched.expected_line).toBe("up:: [[Areas/New|Old]] [[Home]]");
		expect(patched.applied).toBeUndefined();
		// Unpatched fields of the patched action and unrelated actions stay.
		expect(patched.line).toBe("up:: [[Home]] [[New]]");
		expect(relationshipIn(updated, "I03")).toEqual(
			makeRelationship("I03", "up:: [[Other]]"),
		);
	});

	it("patches an action that is newly applied in the same call", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeRelationship("I01", "up:: [[Old]]")]),
		);

		await markActionsApplied(
			vault,
			V5_PATH,
			["I01"],
			new Map([["I01", { expected_line: "up:: [[New]]" }]]),
		);

		const action = relationshipIn(await readSet(vault, V5_PATH), "I01");
		expect(action.applied).toBe(true);
		expect(action.expected_line).toBe("up:: [[New]]");
	});

	it("never patches an action that is already applied on disk", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([
				makeRelationship("I01", "up:: [[Old]]", { applied: true }),
				makeRelationship("I02", "up:: [[Old]]"),
			]),
		);

		await markActionsApplied(
			vault,
			V5_PATH,
			[],
			new Map([
				["I01", { expected_line: "up:: [[New]]" }],
				["I02", { expected_line: "up:: [[New]]" }],
			]),
		);

		const updated = await readSet(vault, V5_PATH);
		expect(relationshipIn(updated, "I01").expected_line).toBe("up:: [[Old]]");
		expect(relationshipIn(updated, "I01").applied).toBe(true);
		expect(relationshipIn(updated, "I02").expected_line).toBe("up:: [[New]]");
	});

	it("writes a file that has patches but no newly applied ids", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeRelationship("I01", "up:: [[Old]]")]),
		);
		const spy = vi.spyOn(vault, "processJSON");

		await markActionsApplied(
			vault,
			V5_PATH,
			[],
			new Map([["I01", { expected_line: "up:: [[New]]" }]]),
		);

		expect(spy).toHaveBeenCalledTimes(1);
		const action = relationshipIn(await readSet(vault, V5_PATH), "I01");
		expect(action.expected_line).toBe("up:: [[New]]");
		expect(action.applied).toBeUndefined();
	});

	it("is a no-op when there are neither ids nor patches (no processJSON call)", async () => {
		const vault = new FakeVaultFS();
		await seedFile(vault, V5_PATH, makeInstructionSet([makeMoveNote("I01")]));
		const spy = vi.spyOn(vault, "processJSON");

		await markActionsApplied(vault, V5_PATH, [], new Map());

		expect(spy).not.toHaveBeenCalled();
	});

	it("a patch cannot change the id, set applied or set dropped", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeRelationship("I01", "up:: [[Old]]")]),
		);

		await markActionsApplied(
			vault,
			V5_PATH,
			[],
			new Map<string, Partial<Action>>([
				[
					"I01",
					{ id: "I99", applied: true, dropped: true, expected_line: "up:: [[New]]" },
				],
			]),
		);

		const updated = await readSet(vault, V5_PATH);
		expect(updated.actions).toEqual([makeRelationship("I01", "up:: [[New]]")]);
	});

	it("ignores a patch whose id matches no action", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([makeRelationship("I01", "up:: [[Old]]")]);
		await seedFile(vault, V5_PATH, set);

		await markActionsApplied(
			vault,
			V5_PATH,
			[],
			new Map([["I99", { expected_line: "up:: [[New]]" }]]),
		);

		expect(await readSet(vault, V5_PATH)).toEqual(set);
	});

	it("rejects when the set file is unparsable (vault failure propagates)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(V5_PATH, "{ not json");

		await expect(
			markActionsApplied(
				vault,
				V5_PATH,
				[],
				new Map([["I01", { expected_line: "up:: [[New]]" }]]),
			),
		).rejects.toThrow(SyntaxError);
		expect(await vault.read(V5_PATH)).toBe("{ not json");
	});
});

describe("markActionsApplied — a dropped action is never applied (spec 009)", () => {
	it("skips an action that is dropped on disk and flags the rest in the same write", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([
				makeRelationship("I01", "up:: [[Old]]", { dropped: true }),
				makeRelationship("I02", "up:: [[Other]]"),
			]),
		);
		const before = await vault.read(V5_PATH);
		const processSpy = vi.spyOn(vault, "process");

		await markActionsApplied(vault, V5_PATH, ["I01", "I02"]);

		expect(processSpy).toHaveBeenCalledTimes(1);
		const after = await vault.read(V5_PATH);
		// The only difference is I02's added `applied` line: I01 is untouched.
		const lastLine = '      "expected_line": "up:: [[Other]]"\n';
		expect(before.split(lastLine)).toHaveLength(2);
		expect(after).toBe(
			before.replace(lastLine, '      "expected_line": "up:: [[Other]]",\n      "applied": true\n'),
		);
		const dropped = relationshipIn(await readSet(vault, V5_PATH), "I01");
		expect(dropped.dropped).toBe(true);
		expect(dropped.applied).toBeUndefined();
	});

	it("leaves the file byte-identical when the only id is dropped on disk", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeRelationship("I01", "up:: [[Old]]", { dropped: true })]),
		);
		const before = await vault.read(V5_PATH);

		await markActionsApplied(vault, V5_PATH, ["I01"]);

		expect(await vault.read(V5_PATH)).toBe(before);
	});

	it("a drop that lands before the applied flush wins: the flags never meet", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeRelationship("I01", "up:: [[Old]]")]),
		);

		const [dropped] = await Promise.all([
			markActionDropped(vault, V5_PATH, "I01"),
			markActionsApplied(vault, V5_PATH, ["I01"]),
		]);

		expect(dropped).toBe(true);
		const action = relationshipIn(await readSet(vault, V5_PATH), "I01");
		expect(action.dropped).toBe(true);
		expect(action.applied).toBeUndefined();
	});

	it("markActionApplied skips a dropped action too", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeRelationship("I01", "up:: [[Old]]", { dropped: true })]),
		);
		const before = await vault.read(V5_PATH);

		await markActionApplied(vault, V5_PATH, "I01");

		expect(await vault.read(V5_PATH)).toBe(before);
	});
});

describe("markActionsApplied — returns the ids that are applied on disk (spec 009)", () => {
	it("returns the newly flagged ids in file order", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeMoveNote("I01"), makeMoveNote("I02"), makeMoveNote("I03")]),
		);

		expect(await markActionsApplied(vault, V5_PATH, ["I03", "I01"])).toEqual(["I01", "I03"]);
	});

	it("leaves out an id that is dropped on disk", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([
				makeRelationship("I01", "up:: [[Old]]", { dropped: true }),
				makeRelationship("I02", "up:: [[Other]]"),
			]),
		);

		expect(await markActionsApplied(vault, V5_PATH, ["I01", "I02"])).toEqual(["I02"]);
	});

	it("returns an empty list when the only id is dropped on disk", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeRelationship("I01", "up:: [[Old]]", { dropped: true })]),
		);

		expect(await markActionsApplied(vault, V5_PATH, ["I01"])).toEqual([]);
	});

	it("returns an empty list for a patches-only call, though the file is written", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeRelationship("I01", "up:: [[Old]]")]),
		);

		const flagged = await markActionsApplied(
			vault,
			V5_PATH,
			[],
			new Map([["I01", { expected_line: "up:: [[Seen]]" }]]),
		);

		expect(flagged).toEqual([]);
		expect(relationshipIn(await readSet(vault, V5_PATH), "I01").expected_line).toBe("up:: [[Seen]]");
	});

	it("returns an empty list for the no-op call", async () => {
		const vault = new FakeVaultFS();
		await seedFile(vault, V5_PATH, makeInstructionSet([makeMoveNote("I01")]));

		expect(await markActionsApplied(vault, V5_PATH, [], new Map())).toEqual([]);
	});

	it("includes an id that was applied on disk already, and leaves out an unknown one", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeMoveNote("I01", true), makeMoveNote("I02")]),
		);

		expect(await markActionsApplied(vault, V5_PATH, ["I01", "I02", "I99"])).toEqual(["I01", "I02"]);
	});
});

describe("markActionDropped (spec 009)", () => {
	it("sets dropped: true and keeps the JSON otherwise byte-stable", async () => {
		const vault = new FakeVaultFS();
		const set = makeInstructionSet([
			makeMoveNote("I01", true),
			makeRelationship("I02", "up:: [[Old]]"),
			makeRelationship("I03", "up:: [[Other]]"),
		]);
		await seedFile(vault, V5_PATH, set);
		const before = await vault.read(V5_PATH);

		const result = await markActionDropped(vault, V5_PATH, "I02");

		expect(result).toBe(true);
		const after = await vault.read(V5_PATH);
		// The only difference is the one added `dropped` line (plus the comma
		// that now ends the line before it).
		const expectedLineBefore = '      "expected_line": "up:: [[Old]]"\n';
		expect(before.split(expectedLineBefore)).toHaveLength(2);
		expect(after).toBe(
			before.replace(
				expectedLineBefore,
				'      "expected_line": "up:: [[Old]]",\n      "dropped": true\n',
			),
		);
	});

	it("refuses an applied action: returns false and writes nothing", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeRelationship("I01", "up:: [[Old]]", { applied: true })]),
		);
		const before = await vault.read(V5_PATH);
		const processSpy = vi.spyOn(vault, "process");

		const result = await markActionDropped(vault, V5_PATH, "I01");

		expect(result).toBe(false);
		expect(await vault.read(V5_PATH)).toBe(before);
		// The transform aborted: the vault never received new content.
		const transform = processSpy.mock.calls[0]?.[1];
		expect(transform).toBeDefined();
		expect(() => transform?.(before)).toThrow();
	});

	it("returns false and writes nothing when the id matches no action", async () => {
		const vault = new FakeVaultFS();
		await seedFile(vault, V5_PATH, makeInstructionSet([makeMoveNote("I01")]));
		const before = await vault.read(V5_PATH);

		expect(await markActionDropped(vault, V5_PATH, "I99")).toBe(false);
		expect(await vault.read(V5_PATH)).toBe(before);
	});

	it.each([
		["actions is not an array", '{\n  "schema_version": "5",\n  "actions": {}\n}\n'],
		["actions is missing", '{\n  "schema_version": "5"\n}\n'],
		["the document is an array", "[]\n"],
		["the document is null", "null\n"],
		["an entry is not an object", '{\n  "actions": [\n    null\n  ]\n}\n'],
	])("returns false and writes nothing when %s", async (_name, raw) => {
		const vault = new FakeVaultFS();
		await vault.create(V5_PATH, raw);

		expect(await markActionDropped(vault, V5_PATH, "I01")).toBe(false);
		expect(await vault.read(V5_PATH)).toBe(raw);
	});

	it("is idempotent on an already dropped action", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeRelationship("I01", "up:: [[Old]]", { dropped: true })]),
		);
		const before = await vault.read(V5_PATH);

		expect(await markActionDropped(vault, V5_PATH, "I01")).toBe(true);
		expect(await vault.read(V5_PATH)).toBe(before);
	});

	it("serializes against a concurrent applied flush: applied first wins", async () => {
		const vault = new FakeVaultFS();
		await seedFile(
			vault,
			V5_PATH,
			makeInstructionSet([makeRelationship("I01", "up:: [[Old]]")]),
		);

		const [, dropped] = await Promise.all([
			markActionsApplied(vault, V5_PATH, ["I01"]),
			markActionDropped(vault, V5_PATH, "I01"),
		]);

		expect(dropped).toBe(false);
		const action = relationshipIn(await readSet(vault, V5_PATH), "I01");
		expect(action.applied).toBe(true);
		expect(action.dropped).toBeUndefined();
	});

	it("rejects when the set file is unparsable (vault failure propagates)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(V5_PATH, "{ not json");

		await expect(markActionDropped(vault, V5_PATH, "I01")).rejects.toThrow(SyntaxError);
		expect(await vault.read(V5_PATH)).toBe("{ not json");
	});
});
