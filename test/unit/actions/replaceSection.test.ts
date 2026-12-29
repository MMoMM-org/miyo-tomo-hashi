/**
 * replaceSection handler tests.
 *
 * replace_section OVERWRITES a heading section's body (heading line preserved,
 * next-section boundary respected) — the deliberate "replace, not append"
 * action. Covers the happy path + every failure/denial path (Constitution L1
 * Testing — happy path + rejection):
 *   - heading body replaced in place; content after the next heading untouched
 *   - section running to EOF replaced
 *   - multi-line content
 *   - target missing / null value / non-heading anchor / anchor-not-found → failed
 *   - identical body already present → skipped-already
 *   - the section resolves on the content vault.process hands over, never on an
 *     earlier read (#180)
 *
 * [ref: Tomo handoff 2026-06-25 block-anchor-and-replace-section]
 */

import { describe, expect, it } from "vitest";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { changedUnderneath } from "./changedUnderneath.js";
import { replaceSection } from "../../../src/actions/replaceSection.js";
import { refusalReason } from "../../../src/actions/guards/refusal.js";
import type { ReplaceSectionAction } from "../../../src/schema/types.js";

const PATH = "Efforts/Some Note.md";

const makeAction = (overrides?: Partial<ReplaceSectionAction>): ReplaceSectionAction => ({
	action: "replace_section",
	id: "I01",
	target_path: PATH,
	anchor: { type: "heading", value: "Status" },
	content: "new body",
	...overrides,
});

const makeCtx = (vault: FakeVaultFS) => ({
	vault,
	clock: { now: () => new Date("2026-06-25T10:00:00Z") },
});

// "## Status" section (lines 2..3) bounded by a same-level "## Other".
const doc = [
	"# Note", // 0
	"## Status", // 1
	"old line 1", // 2
	"old line 2", // 3
	"## Other", // 4
	"keep me", // 5
].join("\n");

// "## Status" runs to EOF (no following heading).
const docEof = ["# Note", "## Status", "old"].join("\n");

// ---------------------------------------------------------------------------
// happy path — overwrite in place
// ---------------------------------------------------------------------------

describe("replaceSection — overwrite", () => {
	it("replaces the heading body in place; heading preserved; next section untouched", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const outcome = await replaceSection(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe(
			["# Note", "## Status", "new body", "## Other", "keep me"].join("\n"),
		);
	});

	it("replaces a section that runs to EOF", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, docEof);

		const outcome = await replaceSection(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe(["# Note", "## Status", "new body"].join("\n"));
	});

	it("writes multi-line content verbatim (blank lines preserved)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const outcome = await replaceSection(
			makeAction({ content: "line A\n\nline B" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe(
			["# Note", "## Status", "line A", "", "line B", "## Other", "keep me"].join("\n"),
		);
	});
});

// ---------------------------------------------------------------------------
// failure / denial paths
// ---------------------------------------------------------------------------

describe("replaceSection — failure paths", () => {
	it("target note missing → failed 'target note missing' (no mutation)", async () => {
		const vault = new FakeVaultFS();
		const outcome = await replaceSection(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") expect(outcome.reason).toBe("target note missing");
	});

	it("null anchor value → failed (no mutation)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const outcome = await replaceSection(
			makeAction({ anchor: { type: "heading", value: null } }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("failed");
		expect(await vault.read(PATH)).toBe(doc);
	});

	it("non-heading anchor (heading-scoped v1) → failed gracefully, file untouched", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const outcome = await replaceSection(
			makeAction({ anchor: { type: "callout", value: "[!note] Status" } }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe("replace_section v1 supports heading anchors only");
		}
		expect(await vault.read(PATH)).toBe(doc);
	});

	it("anchor not found → failed 'anchor not found: <value>', file untouched", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const outcome = await replaceSection(
			makeAction({ anchor: { type: "heading", value: "Nonexistent" } }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") expect(outcome.reason).toBe("anchor not found: Nonexistent");
		expect(await vault.read(PATH)).toBe(doc);
	});
});

// ---------------------------------------------------------------------------
// idempotency
// ---------------------------------------------------------------------------

// Tomo handoff 2026-12-21 (Ask 2.4).
describe("replaceSection — ambiguous and frontmatter anchors", () => {
	it("fails without a write when the heading occurs twice", async () => {
		const dupDoc = ["# A", "## Status", "a", "# B", "## Status", "b"].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(PATH, dupDoc);

		const outcome = await replaceSection(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({
			kind: "failed",
			reason: "ambiguous anchor: heading 'Status' occurs 2 times",
		});
		expect(await vault.read(PATH)).toBe(dupDoc);
	});

	it("ignores a YAML `# comment` with the same text and replaces the real section", async () => {
		const fmDoc = ["---", "# Status", "---", "## Status", "old"].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(PATH, fmDoc);

		const outcome = await replaceSection(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(PATH)).toBe(["---", "# Status", "---", "## Status", "new body"].join("\n"));
	});

	it("replaces a section in a CRLF note, keeping CRLF endings", async () => {
		const crlf = "## Status\r\nold\r\n## Other\r\nkeep\r\n";
		const vault = new FakeVaultFS();
		await vault.create(PATH, crlf);

		const outcome = await replaceSection(makeAction({ content: "a\nb" }), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(PATH)).toBe("## Status\r\na\r\nb\r\n## Other\r\nkeep\r\n");
	});

	it("never falls back to a callout with the same title", async () => {
		const calloutOnly = ["> [!note] Status", "> old"].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(PATH, calloutOnly);

		const outcome = await replaceSection(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "failed", reason: "anchor not found: Status" });
		expect(await vault.read(PATH)).toBe(calloutOnly);
	});
});

describe("replaceSection — idempotency", () => {
	it("body already equals content → skipped-already (no rewrite)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);

		const action = makeAction({ content: "old line 1\nold line 2" });
		const outcome = await replaceSection(action, makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(PATH)).toBe(doc);
	});
});

// ---------------------------------------------------------------------------
// race discipline — resolve on the content process() hands over (#180)
// ---------------------------------------------------------------------------

describe("replaceSection — resolves on the content process() hands over", () => {
	it("replaces the right section, keeping the user's lines, when lines were added above it", async () => {
		const vault = await changedUnderneath(PATH, doc, (c) => `stamped\nby a plugin\n${c}`);

		const outcome = await replaceSection(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(PATH)).toBe(
			["stamped", "by a plugin", "# Note", "## Status", "new body", "## Other", "keep me"].join("\n"),
		);
	});

	it("fails and writes nothing when the heading no longer resolves on the current content", async () => {
		const vault = await changedUnderneath(PATH, doc, (c) => c.replace("## Status", "## Renamed"));

		const outcome = await replaceSection(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "failed", reason: "anchor not found: Status" });
		expect(await vault.read(PATH)).toBe(doc);
	});

	it("is skipped-already, writing nothing, when the current body already equals content", async () => {
		const vault = await changedUnderneath(PATH, doc, (c) => c.replace("old line 1\nold line 2", "new body"));

		const outcome = await replaceSection(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "skipped-already" });
		expect(await vault.read(PATH)).toBe(doc);
	});
});

// ---------------------------------------------------------------------------
// v5 section fingerprint (Tomo spec 051; handoff 2026-12-21
// amend-v5-section-fingerprint-contract). The vectors are Tomo's, shared so
// both sides hash the same bytes. Contract order since spec 009 (Tomo spec
// 052): locate, already done, compare, write; a mismatch is a guard refusal.
// ---------------------------------------------------------------------------

describe("replaceSection — expected_section_sha256", () => {
	const VECTOR_NOTE = "# T\n\n## A\nx\n\n### s\ny\n## B\nz\n";
	const SHA_A = "34facf5e30e84d478fd73330747250878f91fd0b39e1e42c4548870494088249";
	const SHA_B = "594e519ae499312b29433b7dd8a97ff068defcba9755b6d5d00e84c524d67b06";
	const SHA_EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

	const withSha = (heading: string, sha: string, content = "new") =>
		makeAction({ anchor: { type: "heading", value: heading }, content, expected_section_sha256: sha });

	it.each([
		["A (sub-heading inside the span)", VECTOR_NOTE, "A", SHA_A, "# T\n\n## A\nnew\n## B\nz\n"],
		["B (section runs to EOF)", VECTOR_NOTE, "B", SHA_B, "# T\n\n## A\nx\n\n### s\ny\n## B\nnew\n"],
		["E (empty section)", "## E\n## F\n", "E", SHA_EMPTY, "## E\nnew\n## F\n"],
	])("replaces when the fingerprint matches — vector %s", async (_label, note, heading, sha, after) => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, note);

		const outcome = await replaceSection(withSha(heading, sha), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(PATH)).toBe(after);
	});

	it("fails and writes nothing when the section changed since Tomo read it", async () => {
		const edited = VECTOR_NOTE.replace("\nx\n", "\nx edited by the user\n");
		const vault = new FakeVaultFS();
		await vault.create(PATH, edited);

		const outcome = await replaceSection(withSha("A", SHA_A), makeCtx(vault));

		expect(outcome).toEqual({
			kind: "failed",
			reason: refusalReason("replace_section", "expected_section_sha256", PATH),
			refusal: { field: "expected_section_sha256", path: PATH },
		});
		expect(await vault.read(PATH)).toBe(edited);
	});

	it.each([
		["anchor not found: A", "# T\n\n## Renamed\nx\n"],
		["ambiguous anchor: heading 'A' occurs 2 times", "## A\nx\n## A\ny\n"],
	])("fails with today's reason and no refusal when the section cannot be located — %s", async (reason, note) => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, note);

		const outcome = await replaceSection(withSha("A", SHA_A), makeCtx(vault));

		expect(outcome).toEqual({ kind: "failed", reason });
		expect(await vault.read(PATH)).toBe(note);
	});

	it("checks the fingerprint inside vault.process, on the content it hands over", async () => {
		const vault = await changedUnderneath(PATH, VECTOR_NOTE, (c) => c.replace("\ny\n", "\ny2\n"));

		const outcome = await replaceSection(withSha("A", SHA_A), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		expect(await vault.read(PATH)).toBe(VECTOR_NOTE);
	});

	it("checks already-done before the fingerprint, so a re-apply is skipped-already", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, VECTOR_NOTE);
		const action = withSha("B", SHA_B, "replaced");

		expect(await replaceSection(action, makeCtx(vault))).toEqual({ kind: "applied" });
		const afterFirst = await vault.read(PATH);

		// The body is the new text now and no longer hashes to SHA_B.
		expect(await replaceSection(action, makeCtx(vault))).toEqual({ kind: "skipped-already" });
		expect(await vault.read(PATH)).toBe(afterFirst);
	});

	it("hashes a CRLF note like its LF twin (one trailing \\r stripped per line)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, VECTOR_NOTE.replace(/\n/g, "\r\n"));

		const outcome = await replaceSection(withSha("A", SHA_A), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
	});

	it("refuses a CRLF note whose section changed and leaves its bytes alone", async () => {
		// The refusing twin of the test above: the same CRLF note, one body line edited.
		const edited = VECTOR_NOTE.replace("\nx\n", "\nx edited by the user\n").replace(/\n/g, "\r\n");
		const vault = new FakeVaultFS();
		await vault.create(PATH, edited);

		const outcome = await replaceSection(withSha("A", SHA_A), makeCtx(vault));

		expect(outcome).toEqual({
			kind: "failed",
			reason: refusalReason("replace_section", "expected_section_sha256", PATH),
			refusal: { field: "expected_section_sha256", path: PATH },
		});
		expect(await vault.read(PATH)).toBe(edited);
	});

	it("never puts content or the hash in the failure reason", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, "## A\nsecret text\n");

		const outcome = await replaceSection(withSha("A", SHA_A), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).not.toContain("secret");
			expect(outcome.reason).not.toMatch(/[0-9a-f]{64}/);
		}
	});

	it("without the field (v3/v4 sets) replaces as before", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, VECTOR_NOTE);

		const outcome = await replaceSection(
			makeAction({ anchor: { type: "heading", value: "B" } }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({ kind: "applied" });
	});
});
