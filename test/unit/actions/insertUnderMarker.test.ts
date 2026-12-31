/**
 * insertUnderMarker handler tests.
 *
 * Covers the placement × marker-type matrix and every failure/denial path
 * (Constitution L1 Testing — happy path + rejection):
 *   - inside + heading → append at section end (above next same/higher heading)
 *   - inside + heading → append at EOF when the section runs to the end
 *   - inside + callout → `> `-prefixed append to the callout body
 *   - before/after × heading, callout, line → verbatim relative to the marker
 *   - multi-line `content` preserved
 *   - target missing / anchor-not-found / inside+line / null value → failed
 *   - identical block already present → skipped-already
 *   - the anchor resolves on the content vault.process hands over, never on an
 *     earlier read (#180)
 *   - `expected_absent_marker` (spec 009, schema_version 5): a marker line
 *     anywhere in the note refuses the insert; "block already present" wins
 *
 * [ref: PRD/F4 insert_under_marker; Tomo handoff 2026-06-23; spec 009 PRD/F1-AC3]
 */

import { describe, expect, it } from "vitest";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { changedUnderneath } from "./changedUnderneath.js";
import { insertUnderMarker } from "../../../src/actions/insertUnderMarker.js";
import { parseRefusalReason } from "../../../src/actions/guards/refusal.js";
import type { InsertUnderMarkerAction } from "../../../src/schema/types.js";

const PATH = "Efforts/Tomo Dev Log.md";

const makeAction = (overrides?: Partial<InsertUnderMarkerAction>): InsertUnderMarkerAction => ({
	action: "insert_under_marker",
	id: "I01",
	target_path: PATH,
	anchor: { type: "heading", value: "Captures" },
	placement: "inside",
	content: "### 2026-06-23\n\n- Shipped X",
	...overrides,
});

const makeCtx = (vault: FakeVaultFS) => ({
	vault,
	clock: { now: () => new Date("2026-06-23T10:00:00Z") },
});

// "## Captures" section (lines 1..3) followed by a same-level "## Other".
const headingDoc = [
	"# Dev Log", // 0
	"## Captures", // 1
	"- old entry", // 2
	"", // 3
	"## Other", // 4
	"- other", // 5
].join("\n");

// "## Captures" section runs to EOF (no following heading).
const headingDocEof = ["# Dev Log", "## Captures", "- old entry"].join("\n");

// Callout `[!note] Captures` at line 1, body lines 1..2, blank line 3 ends it.
const calloutDoc = [
	"# Dev Log", // 0
	"> [!note] Captures", // 1
	"> - old", // 2
	"", // 3
	"After", // 4
].join("\n");

// ---------------------------------------------------------------------------
// inside + heading → append at section end
// ---------------------------------------------------------------------------

describe("insertUnderMarker — inside + heading", () => {
	it("appends the block at the section end, above the next same-level heading", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, headingDoc);

		const outcome = await insertUnderMarker(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe(
			[
				"# Dev Log",
				"## Captures",
				"- old entry",
				"",
				"### 2026-06-23",
				"",
				"- Shipped X",
				"## Other",
				"- other",
			].join("\n"),
		);
	});

	it("appends at EOF when the section runs to the end of the file", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, headingDocEof);

		const outcome = await insertUnderMarker(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe(
			["# Dev Log", "## Captures", "- old entry", "### 2026-06-23", "", "- Shipped X"].join(
				"\n",
			),
		);
	});
});

// ---------------------------------------------------------------------------
// inside + callout → `> `-prefixed body append
// ---------------------------------------------------------------------------

describe("insertUnderMarker — inside + callout", () => {
	it("appends each content line with a `> ` prefix into the callout body", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, calloutDoc);

		const outcome = await insertUnderMarker(
			makeAction({
				anchor: { type: "callout", value: "[!note] Captures" },
				content: "new line",
			}),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe(
			["# Dev Log", "> [!note] Captures", "> - old", "> new line", "", "After"].join("\n"),
		);
	});
});

// ---------------------------------------------------------------------------
// before / after — verbatim, any marker type
// ---------------------------------------------------------------------------

describe("insertUnderMarker — before/after", () => {
	it("before + heading inserts immediately above the heading line", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, headingDoc);

		const outcome = await insertUnderMarker(
			makeAction({ placement: "before", content: "PRE" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		const lines = (await vault.read(PATH)).split("\n");
		expect(lines[1]).toBe("PRE");
		expect(lines[2]).toBe("## Captures");
	});

	it("after + heading inserts immediately below the heading line", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, headingDoc);

		const outcome = await insertUnderMarker(
			makeAction({ placement: "after", content: "POST" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		const lines = (await vault.read(PATH)).split("\n");
		expect(lines[1]).toBe("## Captures");
		expect(lines[2]).toBe("POST");
	});

	it("after + line marker inserts after the matched body line", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, headingDoc);

		const outcome = await insertUnderMarker(
			makeAction({
				anchor: { type: "line", value: "- old entry" },
				placement: "after",
				content: "AFTER LINE",
			}),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		const lines = (await vault.read(PATH)).split("\n");
		expect(lines[2]).toBe("- old entry");
		expect(lines[3]).toBe("AFTER LINE");
	});
});

// ---------------------------------------------------------------------------
// block anchor — newest-first table insert (header+separator + after)
// ---------------------------------------------------------------------------

describe("insertUnderMarker — block anchor", () => {
	// "## Captures" with a table; header (1) + separator (2) are the anchor block.
	const tableDoc = [
		"## Captures",                    // 0
		"| Date | Type | Description |",  // 1
		"| --- | --- | --- |",            // 2
		"| 2026-06-24 | feature | x |",   // 3
	].join("\n");

	const blockAnchor = {
		type: "block" as const,
		value: "| Date | Type | Description |\n| --- | --- | --- |",
	};

	it("after + block lands the new row as the FIRST data row (above existing rows)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, tableDoc);

		const outcome = await insertUnderMarker(
			makeAction({
				anchor: blockAnchor,
				placement: "after",
				content: "| 2026-06-25 | fix | y |",
			}),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe(
			[
				"## Captures",
				"| Date | Type | Description |",
				"| --- | --- | --- |",
				"| 2026-06-25 | fix | y |",
				"| 2026-06-24 | feature | x |",
			].join("\n"),
		);
	});

	it("a second block insert stacks above the previous (anchor never moves → newest-first)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, tableDoc);

		await insertUnderMarker(
			makeAction({ anchor: blockAnchor, placement: "after", content: "| 2026-06-25 | fix | y |" }),
			makeCtx(vault),
		);
		await insertUnderMarker(
			makeAction({ anchor: blockAnchor, placement: "after", content: "| 2026-06-26 | docs | z |" }),
			makeCtx(vault),
		);

		expect(await vault.read(PATH)).toBe(
			[
				"## Captures",
				"| Date | Type | Description |",
				"| --- | --- | --- |",
				"| 2026-06-26 | docs | z |", // newest on top
				"| 2026-06-25 | fix | y |",
				"| 2026-06-24 | feature | x |",
			].join("\n"),
		);
	});

	it("inside + block → failed gracefully, file untouched", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, tableDoc);

		const outcome = await insertUnderMarker(
			makeAction({ anchor: blockAnchor, placement: "inside", content: "| x | y | z |" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe("placement: inside not supported for block anchor");
		}
		expect(await vault.read(PATH)).toBe(tableDoc);
	});

	it("non-matching block → failed 'anchor not found', file untouched", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, tableDoc);

		const outcome = await insertUnderMarker(
			makeAction({
				anchor: { type: "block", value: "| No | Such |\n| --- | --- |" },
				placement: "after",
				content: "| x | y |",
			}),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("failed");
		expect(await vault.read(PATH)).toBe(tableDoc);
	});
});

// ---------------------------------------------------------------------------
// failure / denial paths
// ---------------------------------------------------------------------------

describe("insertUnderMarker — failure paths", () => {
	it("target note missing → failed 'target note missing' (no mutation)", async () => {
		const vault = new FakeVaultFS();
		const outcome = await insertUnderMarker(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") expect(outcome.reason).toBe("target note missing");
	});

	it("null anchor value → failed 'anchor not found (null value)'", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, headingDoc);

		const outcome = await insertUnderMarker(
			makeAction({ anchor: { type: "heading", value: null } }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") expect(outcome.reason).toBe("anchor not found (null value)");
	});

	it("inside + line marker → failed gracefully, file untouched", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, headingDoc);

		const outcome = await insertUnderMarker(
			makeAction({ anchor: { type: "line", value: "- old entry" }, placement: "inside" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe("placement: inside not supported for line anchor");
		}
		expect(await vault.read(PATH)).toBe(headingDoc);
	});

	it("anchor not resolvable → failed 'anchor not found: <value>', file untouched", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, headingDoc);

		const outcome = await insertUnderMarker(
			makeAction({ anchor: { type: "heading", value: "Nonexistent" } }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") expect(outcome.reason).toBe("anchor not found: Nonexistent");
		expect(await vault.read(PATH)).toBe(headingDoc);
	});
});

// ---------------------------------------------------------------------------
// idempotency
// ---------------------------------------------------------------------------

describe("insertUnderMarker — idempotency", () => {
	it("identical block already present → skipped-already (no duplicate)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, headingDoc);

		const action = makeAction({ content: "- old entry" });
		const outcome = await insertUnderMarker(action, makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(PATH)).toBe(headingDoc);
	});
});

// Tomo handoff 2026-12-21 (Ask 2.3): the duplicate check is scoped to the
// section the block lands in. A matching block elsewhere in the note must not
// report skipped-already (the false skip that marks the action applied).
describe("insertUnderMarker — duplicate check is section-scoped", () => {
	it("inserts when the identical block exists only in another section", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, headingDoc);

		const outcome = await insertUnderMarker(makeAction({ content: "- other" }), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect((await vault.read(PATH)).split("\n")).toEqual([
			"# Dev Log",
			"## Captures",
			"- old entry",
			"",
			"- other",
			"## Other",
			"- other",
		]);
	});

	it("after + heading inserts when the block exists only in another section", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, headingDoc);

		const outcome = await insertUnderMarker(
			makeAction({ placement: "after", content: "- other" }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({ kind: "applied" });
		expect((await vault.read(PATH)).split("\n")[2]).toBe("- other");
	});

	it("before + heading skips when the block already sits in the preceding section", async () => {
		const doc = ["# Dev Log", "new", "## Captures", "- old entry"].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const outcome = await insertUnderMarker(
			makeAction({ placement: "before", content: "new" }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({ kind: "skipped-already" });
		expect(await vault.read(PATH)).toBe(doc);
	});

	it("inside + callout skips when the prefixed block is already in the callout", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, calloutDoc);

		const outcome = await insertUnderMarker(
			makeAction({ anchor: { type: "callout", value: "[!note] Captures" }, content: "- old" }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({ kind: "skipped-already" });
		expect(await vault.read(PATH)).toBe(calloutDoc);
	});
});

// Tomo handoff 2026-12-30: a block that holds headings itself (a /review
// section) crosses the heading span the duplicate check used, so a second run
// inserted Hashi's own result again.
describe("insertUnderMarker — a block with headings is not inserted twice", () => {
	const reviewBlock = "## Review 2026-12-30\n\n### Done\n- Shipped X\n\n### Next\n- Y";
	const cases: Array<[string, string, Partial<InsertUnderMarkerAction>]> = [
		["after a heading", headingDoc, { placement: "after" }],
		["before a heading", headingDoc, { placement: "before" }],
		["inside a heading section", headingDoc, { placement: "inside" }],
		["inside a heading section that runs to the end", headingDocEof, { placement: "inside" }],
		["after a callout", calloutDoc, { placement: "after", anchor: { type: "callout", value: "[!note] Captures" } }],
	];

	it.each(cases)("%s: the second run is skipped-already and writes nothing", async (_label, doc, overrides) => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);
		const action = makeAction({ content: reviewBlock, ...overrides });

		expect(await insertUnderMarker(action, makeCtx(vault))).toEqual({ kind: "applied" });
		const once = await vault.read(PATH);

		expect(await insertUnderMarker(action, makeCtx(vault))).toEqual({ kind: "skipped-already" });
		expect(await vault.read(PATH)).toBe(once);
	});

	it.each([
		["inside a heading section", { placement: "inside" }],
		["after a heading", { placement: "after" }],
		["before a heading", { placement: "before" }],
	] as Array<[string, Partial<InsertUnderMarkerAction>]>)(
		"%s: a block with a lead-in line before its heading is not inserted twice",
		async (_label, overrides) => {
			const vault = new FakeVaultFS();
			await vault.create(PATH, headingDoc);
			const action = makeAction({ content: "Weekly review:\n## Review 2026-12-30\n- Shipped X", ...overrides });

			expect(await insertUnderMarker(action, makeCtx(vault))).toEqual({ kind: "applied" });
			const once = await vault.read(PATH);

			expect(await insertUnderMarker(action, makeCtx(vault))).toEqual({ kind: "skipped-already" });
			expect(await vault.read(PATH)).toBe(once);
		},
	);

	it("still inserts when the copy sits in another section", async () => {
		const doc = ["# Dev Log", "## Captures", "- old", "## Other", "## Review 2026-12-30", "- x"].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const outcome = await insertUnderMarker(
			makeAction({ placement: "after", content: "## Review 2026-12-30\n- x" }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({ kind: "applied" });
	});
});

// Tomo handoff 2026-12-21 (Ask 2.4): a heading anchor that occurs twice is
// ambiguous. First-match-wins would edit a section Tomo may not have meant.
describe("insertUnderMarker — ambiguous and frontmatter anchors", () => {
	const dupDoc = ["# A", "## Captures", "- a", "# B", "## Captures", "- b"].join("\n");

	it.each(["inside", "before", "after"] as const)(
		"%s + heading fails without a write when the heading occurs twice",
		async (placement) => {
			const vault = new FakeVaultFS();
			await vault.create(PATH, dupDoc);

			const outcome = await insertUnderMarker(makeAction({ placement }), makeCtx(vault));

			expect(outcome).toEqual({
				kind: "failed",
				reason: "ambiguous anchor: heading 'Captures' occurs 2 times",
			});
			expect(await vault.read(PATH)).toBe(dupDoc);
		},
	);

	it("a duplicate inside a code fence does not make the anchor ambiguous", async () => {
		const doc = ["## Captures", "- a", "```", "## Captures", "```"].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const outcome = await insertUnderMarker(makeAction({ content: "- new" }), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
	});

	it("a YAML `# comment` in frontmatter is not a heading anchor", async () => {
		const doc = ["---", "# Captures", "---", "body"].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const outcome = await insertUnderMarker(
			makeAction({ placement: "after", content: "x" }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({ kind: "failed", reason: "anchor not found: Captures" });
		expect(await vault.read(PATH)).toBe(doc);
	});

	it("a heading inside a callout is not a heading anchor", async () => {
		const doc = ["> [!note] Box", "> ## Captures", "> body"].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const outcome = await insertUnderMarker(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "failed", reason: "anchor not found: Captures" });
	});

	// Pins current behaviour: closing `#`s stay part of the heading text, so
	// Tomo must send the anchor value as it appears in the note.
	it("closing `#`s are part of the heading text", async () => {
		const doc = ["## Captures ##", "- a"].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		expect(await insertUnderMarker(makeAction(), makeCtx(vault))).toEqual({
			kind: "failed",
			reason: "anchor not found: Captures",
		});
		expect(
			await insertUnderMarker(
				makeAction({ anchor: { type: "heading", value: "Captures ##" }, content: "- b" }),
				makeCtx(vault),
			),
		).toEqual({ kind: "applied" });
	});

	// A CRLF note resolves its heading anchor, and the inserted lines take the
	// note's CRLF endings.
	it("resolves a heading anchor in a CRLF note", async () => {
		const doc = "## Captures\r\n- a\r\n";
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const outcome = await insertUnderMarker(
			makeAction({ placement: "after", content: "- b" }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(PATH)).toBe("## Captures\r\n- b\r\n- a\r\n");
	});
});

// ---------------------------------------------------------------------------
// race discipline — resolve on the content process() hands over (#180)
// ---------------------------------------------------------------------------

describe("insertUnderMarker — resolves on the content process() hands over", () => {
	it("follows the heading section when lines were added above it", async () => {
		const vault = await changedUnderneath(PATH, headingDoc, (c) => `stamped\nby a plugin\n${c}`);

		const outcome = await insertUnderMarker(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(PATH)).toBe(
			[
				"stamped",
				"by a plugin",
				"# Dev Log",
				"## Captures",
				"- old entry",
				"",
				"### 2026-06-23",
				"",
				"- Shipped X",
				"## Other",
				"- other",
			].join("\n"),
		);
	});

	it("follows a before-anchor when lines were added above it", async () => {
		const vault = await changedUnderneath(PATH, headingDoc, (c) => `stamped\n${c}`);

		const outcome = await insertUnderMarker(
			makeAction({ placement: "before", content: "new" }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(PATH)).toBe(
			["stamped", "# Dev Log", "new", "## Captures", "- old entry", "", "## Other", "- other"].join(
				"\n",
			),
		);
	});

	it("fails and writes nothing when the anchor no longer resolves on the current content", async () => {
		const vault = await changedUnderneath(PATH, headingDoc, (c) => c.replace("## Captures", "## Renamed"));

		const outcome = await insertUnderMarker(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "failed", reason: "anchor not found: Captures" });
		expect(await vault.read(PATH)).toBe(headingDoc);
	});

	it("is skipped-already, writing nothing, when the current content already holds the block", async () => {
		const vault = await changedUnderneath(PATH, headingDoc, (c) =>
			c.replace("- old entry", "- old entry\n### 2026-06-23\n\n- Shipped X"),
		);

		const outcome = await insertUnderMarker(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "skipped-already" });
		expect(await vault.read(PATH)).toBe(headingDoc);
	});
});

// ---------------------------------------------------------------------------
// expected_absent_marker — stale-write guard (spec 009, schema_version 5)
// ---------------------------------------------------------------------------

describe("insertUnderMarker — expected_absent_marker (v5)", () => {
	const NOTE = "Notes/Child.md";
	const connect = "> [!connect] Your way around";

	const makeGuarded = (overrides?: Partial<InsertUnderMarkerAction>): InsertUnderMarkerAction =>
		makeAction({
			target_path: NOTE,
			anchor: { type: "callout", value: "[!connect] Your way around" },
			placement: "inside",
			content: "up:: [[New MOC]]",
			expected_absent_marker: "up::",
			...overrides,
		});

	const run = async (doc: string, action: InsertUnderMarkerAction) => {
		const vault = new FakeVaultFS();
		await vault.create(NOTE, doc);
		const outcome = await insertUnderMarker(action, makeCtx(vault));
		return { outcome, after: await vault.read(NOTE) };
	};

	const expectRefused = (outcome: Awaited<ReturnType<typeof insertUnderMarker>>) => {
		expect(outcome.kind).toBe("failed");
		if (outcome.kind !== "failed") return;
		expect(outcome.refusal).toEqual({ field: "expected_absent_marker", path: NOTE });
		expect(parseRefusalReason(outcome.reason)).toEqual({
			field: "expected_absent_marker",
			path: NOTE,
		});
		// Names kind, field and note only: no marker, no note text (F6-AC7).
		expect(outcome.reason).not.toContain("up::");
		expect(outcome.reason).not.toContain("User MOC");
	};

	it("marker absent → the block is inserted as today", async () => {
		const doc = ["# Child", connect, "> related:: [[Peer]]", "", "Body"].join("\n");

		const { outcome, after } = await run(doc, makeGuarded());

		expect(outcome).toEqual({ kind: "applied" });
		expect(after).toBe(
			["# Child", connect, "> related:: [[Peer]]", "> up:: [[New MOC]]", "", "Body"].join("\n"),
		);
	});

	it("block already present → skipped-already, before the marker check", async () => {
		// The marker line exists (it IS the block): done wins over refused.
		const doc = ["# Child", connect, "> up:: [[New MOC]]", "", "Body"].join("\n");

		const { outcome, after } = await run(doc, makeGuarded());

		expect(outcome).toEqual({ kind: "skipped-already" });
		expect(after).toBe(doc);
	});

	it("marker line added inside the callout as `> up::` → refused, nothing written [F1-AC3]", async () => {
		const doc = ["# Child", connect, "> up:: [[User MOC]]", "", "Body"].join("\n");

		const { outcome, after } = await run(doc, makeGuarded());

		expectRefused(outcome);
		expect(after).toBe(doc);
	});

	it("marker line added in the body, outside the callout → refused, nothing written [F1-AC3]", async () => {
		const doc = ["# Child", connect, "> related:: [[Peer]]", "", "- up:: [[User MOC]]"].join("\n");

		const { outcome, after } = await run(doc, makeGuarded());

		expectRefused(outcome);
		expect(after).toBe(doc);
	});

	it("marker line in frontmatter → refused, nothing written [F1-AC3]", async () => {
		const doc = ["---", "up:: [[User MOC]]", "---", "# Child", connect, "> x"].join("\n");

		const { outcome, after } = await run(doc, makeGuarded());

		expectRefused(outcome);
		expect(after).toBe(doc);
	});

	it("CRLF note: a marker line refuses, and the note keeps its bytes", async () => {
		const doc = ["# Child", connect, "> up:: [[User MOC]]", "", "Body"].join("\r\n");

		const { outcome, after } = await run(doc, makeGuarded());

		expectRefused(outcome);
		expect(after).toBe(doc);
	});

	it("CRLF note without the marker → inserted with CRLF endings", async () => {
		const doc = ["# Child", connect, "> x", "", "Body"].join("\r\n");

		const { outcome, after } = await run(doc, makeGuarded());

		expect(outcome).toEqual({ kind: "applied" });
		expect(after).toBe(["# Child", connect, "> x", "> up:: [[New MOC]]", "", "Body"].join("\r\n"));
	});

	it("anchor gone → today's failure, no refusal, even when a marker line exists", async () => {
		const doc = ["# Child", "up:: [[User MOC]]"].join("\n");

		const { outcome, after } = await run(doc, makeGuarded());

		expect(outcome).toEqual({
			kind: "failed",
			reason: "anchor not found: [!connect] Your way around",
		});
		expect(after).toBe(doc);
	});

	it("action without the field (v3/v4) → a second marker line is written as today", async () => {
		const doc = ["# Child", connect, "> up:: [[User MOC]]", "", "Body"].join("\n");

		const { outcome, after } = await run(doc, makeGuarded({ expected_absent_marker: undefined }));

		expect(outcome).toEqual({ kind: "applied" });
		expect(after).toBe(
			["# Child", connect, "> up:: [[User MOC]]", "> up:: [[New MOC]]", "", "Body"].join("\n"),
		);
	});
});
