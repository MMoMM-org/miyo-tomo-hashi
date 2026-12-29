/**
 * editFrontmatter handler tests.
 *
 * The kind exists because a link in a YAML property was unrepairable and
 * reported success anyway (see editNoteText's frontmatter guard). Its own
 * guarantee is optimistic locking: a note that moved since the instruction set
 * was written must FAIL and be left untouched, never silently clobbered.
 *
 * Covered (Constitution L1 — happy path + rejection on every vault-mutating
 * path):
 *   - set: change a scalar, change a list, add an absent key (expected null)
 *   - remove an existing key
 *   - re-writing a value that is already correct → skipped-already
 *   - re-running an ALREADY-APPLIED action → failed, not skipped. The guard
 *     sees the post-apply state and refuses, because `expected` still names the
 *     pre-apply value. Idempotency comes from the planner's `applied: true`
 *     filter, NOT from this handler; see the re-run block below.
 *   - expectation mismatch (wrong value / present-when-absent-expected /
 *     absent-when-value-expected) → failed, and processFrontMatter is never
 *     even OPENED, because opening it re-serialises the block and loses the
 *     note's YAML comments whether or not anything is written. The failure is
 *     a guard refusal: its reason names kind, field and note path only, and it
 *     carries the refusal marker (spec 009, PRD F6-AC7)
 *   - deep comparison: element order matters, key order does not
 *   - non-markdown target, missing note, malformed YAML → failed
 *
 * Note the fake holds frontmatter as a parsed map — YAML round-trip fidelity is
 * a test-vault question, not a unit-test one. See FakeVaultFS's header.
 */

import { describe, expect, it, vi } from "vitest";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { editFrontmatter } from "../../../src/actions/editFrontmatter.js";
import { refusalReason } from "../../../src/actions/guards/refusal.js";
import type { EditFrontmatterAction } from "../../../src/schema/types.js";

const PATH = "Atlas/202 Notes/Tschechien.md";
const OLD_LINK = "[[Efforts/Actual Projects/⛰ Elbsandstein & Tschechien 2026]]";
const NEW_LINK = "[[Elbsandstein & Tschechien 2026 (MOC)]]";

const makeAction = (overrides?: Partial<EditFrontmatterAction>): EditFrontmatterAction => ({
	action: "edit_frontmatter",
	id: "I24",
	path: PATH,
	property: "up",
	operation: "set",
	value: [NEW_LINK],
	expected: [OLD_LINK],
	...overrides,
});

const makeCtx = (vault: FakeVaultFS) => ({
	vault,
	clock: { now: () => new Date("2026-09-01T10:00:00Z") },
});

const REFUSED_EXPECTED = {
	kind: "failed",
	reason: refusalReason("edit_frontmatter", "expected", PATH),
	refusal: { field: "expected", path: PATH },
};
const REFUSED_EXPECTED_ABSENT = {
	kind: "failed",
	reason: refusalReason("edit_frontmatter", "expected_absent", PATH),
	refusal: { field: "expected_absent", path: PATH },
};

/** Seed a note plus its parsed frontmatter. */
const seed = async (vault: FakeVaultFS, fm: Record<string, unknown>, path = PATH) => {
	await vault.create(path, "# body");
	vault.seedFrontMatter(path, fm);
};

// ---------------------------------------------------------------------------
// set — edit and add
// ---------------------------------------------------------------------------

describe("editFrontmatter — set", () => {
	it("replaces a list value when the expectation holds", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { up: [OLD_LINK], related: [] });

		const outcome = await editFrontmatter(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.readFrontMatter(PATH)).toEqual({ up: [NEW_LINK], related: [] });
	});

	it("replaces a scalar value", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { status: "draft" });

		const outcome = await editFrontmatter(
			makeAction({ property: "status", value: "published", expected: "draft" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.readFrontMatter(PATH)).toEqual({ status: "published" });
	});

	it("adds an absent property — expected_absent is how an add is expressed", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { related: [] });

		const outcome = await editFrontmatter(
			makeAction({ expected: undefined, expected_absent: true }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.readFrontMatter(PATH)).toEqual({ related: [], up: [NEW_LINK] });
	});

	it("leaves the other properties alone", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { up: [OLD_LINK], related: ["[[X]]"], created: "2025-11-19" });

		await editFrontmatter(makeAction(), makeCtx(vault));

		expect(await vault.readFrontMatter(PATH)).toEqual({
			up: [NEW_LINK],
			related: ["[[X]]"],
			created: "2025-11-19",
		});
	});

	it("a set whose expectation already names the current value → skipped-already", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { up: [NEW_LINK] });

		const outcome = await editFrontmatter(
			makeAction({ expected: [NEW_LINK] }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("skipped-already");
	});
});

// ---------------------------------------------------------------------------
// remove
// ---------------------------------------------------------------------------

describe("editFrontmatter — remove", () => {
	it("deletes the property when the expectation holds", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { up: [OLD_LINK], related: [] });

		const outcome = await editFrontmatter(
			makeAction({ operation: "remove", value: undefined }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.readFrontMatter(PATH)).toEqual({ related: [] });
	});

	it("already gone, with expected_absent → skipped-already", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { related: [] });

		const outcome = await editFrontmatter(
			makeAction({ operation: "remove", value: undefined, expected: undefined, expected_absent: true }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.readFrontMatter(PATH)).toEqual({ related: [] });
	});
});

// ---------------------------------------------------------------------------
// Re-running an action that already applied
//
// Not idempotent, on purpose. `expected` names the PRE-apply value, so once the
// action has run the guard sees a note that no longer matches and refuses. That
// is the same optimistic lock that protects a concurrently-edited note — the
// handler cannot tell "we already did this" from "somebody else did something".
//
// In normal operation this is unreachable: the planner drops every action
// carrying `applied: true` before a handler sees it (planner.ts), so idempotency
// lives there. This path needs a run where the vault edit landed but the applied
// flag did not persist. Documented in troubleshooting.md so the resulting
// "the note changed" failure is not misread as a bad `expected` from Tomo.
// ---------------------------------------------------------------------------

describe("editFrontmatter — re-running an already-applied action", () => {
	it("set: second run of the SAME action fails and leaves the applied value intact", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { up: [OLD_LINK], related: [] });

		const action = makeAction();
		expect((await editFrontmatter(action, makeCtx(vault))).kind).toBe("applied");

		const second = await editFrontmatter(action, makeCtx(vault));

		expect(second).toEqual(REFUSED_EXPECTED);
		expect(await vault.readFrontMatter(PATH)).toEqual({ up: [NEW_LINK], related: [] });
	});

	it("remove: second run of the SAME action fails rather than reporting skipped-already", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { up: [OLD_LINK], related: [] });

		const action = makeAction({ operation: "remove", value: undefined });
		expect((await editFrontmatter(action, makeCtx(vault))).kind).toBe("applied");

		const second = await editFrontmatter(action, makeCtx(vault));

		expect(second).toEqual(REFUSED_EXPECTED);
		expect(await vault.readFrontMatter(PATH)).toEqual({ related: [] });
	});
});

// ---------------------------------------------------------------------------
// The guard — this is the reason the kind carries `expected` at all
// ---------------------------------------------------------------------------

describe("editFrontmatter — expectation mismatch", () => {
	it("fails and writes NOTHING when the current value differs", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { up: ["[[Someone Else Changed This]]"] });

		const outcome = await editFrontmatter(makeAction(), makeCtx(vault));

		expect(outcome).toEqual(REFUSED_EXPECTED);
		expect(await vault.readFrontMatter(PATH)).toEqual({ up: ["[[Someone Else Changed This]]"] });
	});

	it("fails when the property is absent but a value was expected", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { related: [] });

		const outcome = await editFrontmatter(makeAction(), makeCtx(vault));

		expect(outcome).toEqual(REFUSED_EXPECTED);
	});

	it("fails when the property exists but absence was expected", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { up: [OLD_LINK] });

		const outcome = await editFrontmatter(
			makeAction({ expected: undefined, expected_absent: true }),
			makeCtx(vault),
		);

		expect(outcome).toEqual(REFUSED_EXPECTED_ABSENT);
		expect(await vault.readFrontMatter(PATH)).toEqual({ up: [OLD_LINK] });
	});

	it("never opens a write it already knows it will refuse", async () => {
		// The reason this matters is measured, not theoretical: Obsidian's
		// processFrontMatter re-serialises the whole block on entry, and its
		// serialiser drops YAML comments. Entering it only to then refuse would
		// cost the user their comments for nothing.
		const vault = new FakeVaultFS();
		await seed(vault, { up: ["[[Someone Else Changed This]]"] });
		const spy = vi.spyOn(vault, "processFrontMatter");

		const outcome = await editFrontmatter(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		expect(spy).not.toHaveBeenCalled();
	});

	it("still refuses when the pre-check read is unavailable", async () => {
		// The pre-check is an optimisation, never the guard. With it blinded,
		// the authoritative in-callback comparison must still catch the
		// mismatch — this is the stale-cache path.
		const vault = new FakeVaultFS();
		await seed(vault, { up: ["[[Someone Else Changed This]]"] });
		vi.spyOn(vault, "readFrontMatter").mockRejectedValueOnce(new Error("cache miss"));
		const spy = vi.spyOn(vault, "processFrontMatter");

		const outcome = await editFrontmatter(makeAction(), makeCtx(vault));

		expect(outcome).toEqual(REFUSED_EXPECTED);
		// It DID open the write this time — that is the cost of a stale read,
		// and the point of the pre-check is to make this the rare path.
		expect(spy).toHaveBeenCalled();
		expect(await vault.readFrontMatter(PATH)).toEqual({
			up: ["[[Someone Else Changed This]]"],
		});
	});

	it("a stale pre-check that says MATCH is overruled by the real comparison", async () => {
		// The dangerous direction: the cache must never be able to authorise a
		// write the note does not actually permit.
		const vault = new FakeVaultFS();
		await seed(vault, { up: ["[[Actually Something Else]]"] });
		vi.spyOn(vault, "readFrontMatter").mockResolvedValueOnce({ up: [OLD_LINK] });

		const outcome = await editFrontmatter(makeAction(), makeCtx(vault));

		expect(outcome).toEqual(REFUSED_EXPECTED);
		expect(await vault.readFrontMatter(PATH)).toEqual({ up: ["[[Actually Something Else]]"] });
	});

	it.each<[string, Partial<EditFrontmatterAction>, Record<string, unknown>]>([
		["expected: a list against a string", { expected: ["[[Expected Secret]]"] }, { up: "Found Secret" }],
		["expected: a string against null", { expected: "Expected Secret" }, { up: null }],
		["expected: null against a map", { expected: null }, { up: { nested: "Found Secret" } }],
		["expected: a value against an absent property", { expected: ["[[Expected Secret]]"] }, {}],
		[
			"expected_absent against a list",
			{ expected: undefined, expected_absent: true },
			{ up: ["[[Found Secret]]"] },
		],
	])("the refusal reason carries no value and no type name — %s", async (_name, overrides, fm) => {
		// The reason string reaches the run log and the wire (PRD F6-AC7): it is
		// built from kind, field and note path, never from what was expected or
		// found, and not from their shapes either.
		const vault = new FakeVaultFS();
		await seed(vault, fm);

		const outcome = await editFrontmatter(makeAction(overrides), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).not.toContain("Secret");
			expect(outcome.reason).not.toMatch(/\b(string|null|list|map|number|boolean|object|absent|found)\b/);
			expect(outcome.reason).toContain(PATH);
			expect(outcome.reason).toContain("edit_frontmatter");
			expect(outcome.refusal?.path).toBe(PATH);
		}
	});
});

// ---------------------------------------------------------------------------
// deep comparison
// ---------------------------------------------------------------------------

describe("editFrontmatter — CRLF note", () => {
	// Every guarded handler has a CRLF test (spec 009, Phase 3). This handler
	// compares PARSED values and never reads the note text, and the fake holds
	// the parsed map apart from the content string (see its header). So what a
	// unit test can show is: the decision is the same on a CRLF note, a refusal
	// opens no write, and the handler itself touches no byte of the text. How
	// Obsidian re-serialises a CRLF block on an applied write is a test-vault
	// question.
	const crlfNote = (link: string) =>
		["---", "up:", `  - "${link}"`, "---", "# body", "second line", ""].join("\r\n");

	const seedCrlf = async (vault: FakeVaultFS, link: string) => {
		const text = crlfNote(link);
		await vault.create(PATH, text);
		vault.seedFrontMatter(PATH, { up: [link] });
		return text;
	};

	it("refuses a changed value, opens no write and leaves the bytes untouched", async () => {
		const vault = new FakeVaultFS();
		const text = await seedCrlf(vault, "[[Someone Else Changed This]]");
		const processFrontMatter = vi.spyOn(vault, "processFrontMatter");
		const process = vi.spyOn(vault, "process");

		const outcome = await editFrontmatter(makeAction(), makeCtx(vault));

		expect(outcome).toEqual(REFUSED_EXPECTED);
		expect(processFrontMatter).not.toHaveBeenCalled();
		expect(process).not.toHaveBeenCalled();
		expect(await vault.read(PATH)).toBe(text);
		expect(await vault.readFrontMatter(PATH)).toEqual({ up: ["[[Someone Else Changed This]]"] });
	});

	it("applies when the expectation holds, through processFrontMatter only", async () => {
		const vault = new FakeVaultFS();
		const text = await seedCrlf(vault, OLD_LINK);
		const process = vi.spyOn(vault, "process");

		const outcome = await editFrontmatter(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.readFrontMatter(PATH)).toEqual({ up: [NEW_LINK] });
		// No text write of the handler's own: the fake's text stays as seeded.
		expect(process).not.toHaveBeenCalled();
		expect(await vault.read(PATH)).toBe(text);
	});
});

describe("editFrontmatter — deep comparison", () => {
	it("list order is significant — a reordered list is a mismatch", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { up: ["[[B]]", "[[A]]"] });

		const outcome = await editFrontmatter(
			makeAction({ expected: ["[[A]]", "[[B]]"] }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("failed");
	});

	it("map key order is not significant", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { meta: { b: 2, a: 1 } });

		const outcome = await editFrontmatter(
			makeAction({ property: "meta", expected: { a: 1, b: 2 }, value: { a: 9 } }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
	});

	it("distinguishes a null value from an absent property — both directions", async () => {
		// The whole reason expected_absent exists (Tomo, 2026-09-01): the old
		// `expected: null` overload could not tell these apart.
		const holdsNull = new FakeVaultFS();
		await seed(holdsNull, { up: null });

		// Expecting ABSENT against a key that holds null → mismatch.
		expect(
			(
				await editFrontmatter(
					makeAction({ expected: undefined, expected_absent: true }),
					makeCtx(holdsNull),
				)
			).kind,
		).toBe("failed");

		// Expecting a literal null against that same key → match. This is the
		// case that was inexpressible before.
		const outcome = await editFrontmatter(makeAction({ expected: null }), makeCtx(holdsNull));
		expect(outcome.kind).toBe("applied");
		expect(await holdsNull.readFrontMatter(PATH)).toEqual({ up: [NEW_LINK] });

		// And expecting a literal null against an ABSENT key → mismatch.
		const absent = new FakeVaultFS();
		await seed(absent, { related: [] });
		expect((await editFrontmatter(makeAction({ expected: null }), makeCtx(absent))).kind).toBe(
			"failed",
		);
	});

	it("distinguishes false from absent", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { pinned: false });

		const outcome = await editFrontmatter(
			makeAction({ property: "pinned", expected: false, value: true }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.readFrontMatter(PATH)).toEqual({ pinned: true });
	});
});

// ---------------------------------------------------------------------------
// failure / denial paths
// ---------------------------------------------------------------------------

describe("editFrontmatter — failure paths", () => {
	it.each([".canvas", ".base", ".png"])("rejects a %s target before touching the vault", async (ext) => {
		const vault = new FakeVaultFS();
		const path = `Atlas/thing${ext}`;
		await seed(vault, {}, path);
		const spy = vi.spyOn(vault, "processFrontMatter");

		const outcome = await editFrontmatter(makeAction({ path }), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe(`edit_frontmatter only handles markdown notes, got: ${path}`);
		}
		expect(spy).not.toHaveBeenCalled();
	});

	it("target note missing → failed", async () => {
		const vault = new FakeVaultFS();

		const outcome = await editFrontmatter(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") expect(outcome.reason).toBe("target note missing");
	});

	it("a malformed YAML block fails the action, it does not abort the run", async () => {
		const vault = new FakeVaultFS();
		await seed(vault, { up: [OLD_LINK] });
		vi.spyOn(vault, "processFrontMatter").mockRejectedValueOnce(
			new Error("YAMLParseError: bad indentation"),
		);

		const outcome = await editFrontmatter(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toContain("could not be parsed");
			expect(outcome.reason).toContain("bad indentation");
		}
	});
});
