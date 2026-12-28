/**
 * addRelationship handler — replaces a Dataview marker line in a target MOC
 * with the verbatim `line` value.
 *
 * Locator: first line whose stripped content (after optional `> ` callout
 * prefix and whitespace) starts with `marker`. Hashi preserves the leading
 * `> ` prefix when present.
 *
 * Failure cases:
 *   - target MOC missing       → "Relationship target missing"
 *   - marker line not present  → "Marker not found: <marker>"
 *
 * [ref: PRD/F4 add_relationship; Tomo docs/instructions-json.md § add_relationship]
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { changedUnderneath } from "./changedUnderneath.js";
import { addRelationship } from "../../../src/actions/addRelationship.js";
import { EXPECTATIONS } from "../../../src/actions/guards/expectations.js";
import { parseRefusalReason } from "../../../src/actions/guards/refusal.js";
import type { AddRelationshipAction } from "../../../src/schema/types.js";

const makeAction = (overrides?: Partial<AddRelationshipAction>): AddRelationshipAction => ({
	action: "add_relationship",
	id: "test-rel-001",
	target_moc_path: "Atlas/200 Maps/Brettspiele (MOC).md",
	marker: "up::",
	line: "up:: [[Hobbies (MOC)]]",
	...overrides,
});

const makeCtx = (vault: FakeVaultFS) => ({
	vault,
	clock: { now: () => new Date("2026-05-01T08:00:00Z") },
});

const MOC_PATH = "Atlas/200 Maps/Brettspiele (MOC).md";

// ---------------------------------------------------------------------------

describe("addRelationship — target missing", () => {
	it("MOC file does not exist → failed 'Relationship target missing'", async () => {
		const vault = new FakeVaultFS();
		const outcome = await addRelationship(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe("Relationship target missing");
		}
	});
});

// ---------------------------------------------------------------------------

describe("addRelationship — marker line in callout", () => {
	it("replaces `> up::` line inside [!connect] callout, preserving the `> ` prefix", async () => {
		const content = [
			"---",
			"title: Brettspiele (MOC)",
			"---",
			"",
			"> [!connect] Your way around",
			"> up:: ",
			"> related:: ",
			"",
			"# [[Brettspiele (MOC)]]",
		].join("\n") + "\n";
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await addRelationship(makeAction({
			marker: "up::",
			line: "up:: [[Hobbies (MOC)]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(MOC_PATH);
		const lines = result.split("\n");
		expect(lines).toContain("> up:: [[Hobbies (MOC)]]");
		// Old empty marker line should be gone
		expect(lines).not.toContain("> up:: ");
	});

	it("replaces `> related::` line and tolerates trailing whitespace in marker line", async () => {
		const content = [
			"> [!connect] Your way around",
			"> up:: [[Other]]",
			">    related::   ",
			"",
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await addRelationship(makeAction({
			marker: "related::",
			line: "related:: [[Catan]], [[Wingspan]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(MOC_PATH);
		const lines = result.split("\n");
		expect(lines).toContain("> related:: [[Catan]], [[Wingspan]]");
	});
});

// ---------------------------------------------------------------------------

describe("addRelationship — marker line is a callout list item", () => {
	it("fills empty `> - up::` list item, preserving the `> - ` callout+bullet prefix", async () => {
		const content = [
			"> [!METADATA]-",
			"> - Created:: [[2023-05-10]]",
			"> - up::",
			"> - Topics::",
			"",
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await addRelationship(makeAction({
			marker: "up::",
			line: "up:: [[Some MOC]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const lines = (await vault.read(MOC_PATH)).split("\n");
		expect(lines).toContain("> - up:: [[Some MOC]]");
		// Surrounding list items untouched, formatting preserved
		expect(lines).toContain("> - Created:: [[2023-05-10]]");
		expect(lines).toContain("> - Topics::");
		// The bare-callout form must NOT appear (bullet must be preserved)
		expect(lines).not.toContain("> up:: [[Some MOC]]");
	});

	it("supports `*`, `+`, and ordered (`1.`) bullets inside a callout", async () => {
		const content = [
			"> [!METADATA]-",
			"> * up::",
			"> + related::",
			"> 1. down::",
			"",
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		expect((await addRelationship(makeAction({ marker: "up::", line: "up:: [[A]]" }), makeCtx(vault))).kind).toBe("applied");
		expect((await addRelationship(makeAction({ marker: "related::", line: "related:: [[B]]" }), makeCtx(vault))).kind).toBe("applied");
		expect((await addRelationship(makeAction({ marker: "down::", line: "down:: [[C]]" }), makeCtx(vault))).kind).toBe("applied");

		const lines = (await vault.read(MOC_PATH)).split("\n");
		expect(lines).toContain("> * up:: [[A]]");
		expect(lines).toContain("> + related:: [[B]]");
		expect(lines).toContain("> 1. down:: [[C]]");
	});

	it("fills a bare (non-callout) `- up::` list item, preserving the `- ` bullet", async () => {
		const content = [
			"# Some MOC",
			"- up::",
			"",
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await addRelationship(makeAction({
			marker: "up::",
			line: "up:: [[Hobbies (MOC)]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const lines = (await vault.read(MOC_PATH)).split("\n");
		expect(lines).toContain("- up:: [[Hobbies (MOC)]]");
		// Bullet must be kept — the bare (bullet-less) form must NOT appear
		expect(lines).not.toContain("up:: [[Hobbies (MOC)]]");
	});

	it("already-filled `> - up:: [[X]]` list item → skipped-already; no mutation", async () => {
		const content = [
			"> [!METADATA]-",
			"> - up:: [[Hobbies (MOC)]]",
			"",
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await addRelationship(makeAction({
			marker: "up::",
			line: "up:: [[Hobbies (MOC)]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(MOC_PATH)).toBe(content);
	});
});

// ---------------------------------------------------------------------------

describe("addRelationship — marker line outside callout", () => {
	it("replaces a plain `up::` line at top-of-file (no `> ` prefix)", async () => {
		const content = [
			"---",
			"title: Brettspiele (MOC)",
			"---",
			"",
			"up::",
			"related::",
			"",
			"# Brettspiele",
		].join("\n") + "\n";
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await addRelationship(makeAction({
			marker: "up::",
			line: "up:: [[Hobbies (MOC)]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(MOC_PATH);
		const lines = result.split("\n");
		expect(lines).toContain("up:: [[Hobbies (MOC)]]");
		expect(lines).not.toContain("up::");
	});
});

// ---------------------------------------------------------------------------

describe("addRelationship — marker not found", () => {
	it("MOC has no line starting with the marker → failed 'Marker not found: <marker>'", async () => {
		const content = [
			"# Some MOC",
			"body without any relationship markers",
		].join("\n") + "\n";
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await addRelationship(makeAction({
			marker: "up::",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe("Marker not found: up::");
		}
		expect(await vault.read(MOC_PATH)).toBe(content);
	});
});

// ---------------------------------------------------------------------------

describe("addRelationship — idempotency", () => {
	it("marker line already equals target `line` → skipped-already; no mutation", async () => {
		const content = [
			"> [!connect] Your way around",
			"> up:: [[Hobbies (MOC)]]",
			"> related:: ",
			"",
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await addRelationship(makeAction({
			marker: "up::",
			line: "up:: [[Hobbies (MOC)]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(MOC_PATH)).toBe(content);
	});
});

// ---------------------------------------------------------------------------

describe("addRelationship — first match wins", () => {
	it("if multiple lines start with marker, only the first is replaced", async () => {
		const content = [
			"> [!connect] Your way around",
			"> up:: [[A]]",      // ← target (first match)
			"> related:: ",
			"",
			"up:: [[B]]",         // ← duplicate further down, untouched
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await addRelationship(makeAction({
			marker: "up::",
			line: "up:: [[Replaced]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(MOC_PATH);
		const lines = result.split("\n");
		expect(lines[1]).toBe("> up:: [[Replaced]]");
		// Second occurrence untouched
		expect(lines).toContain("up:: [[B]]");
	});
});

// ---------------------------------------------------------------------------
// race discipline — resolve on the content process() hands over (#183)
// ---------------------------------------------------------------------------

describe("addRelationship — resolves on the content process() hands over", () => {
	const content = ["> [!connect] Your way around", "> up:: ", "> related:: ", ""].join("\n");

	it("rewrites the marker line when lines were added above it", async () => {
		const vault = await changedUnderneath(MOC_PATH, content, (c) => `stamped\nby a plugin\n${c}`);

		const outcome = await addRelationship(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(MOC_PATH)).toBe(
			["stamped", "by a plugin", "> [!connect] Your way around", "> up:: [[Hobbies (MOC)]]", "> related:: ", ""].join("\n"),
		);
	});

	it("fails without writing when the marker is gone from the current content", async () => {
		const vault = await changedUnderneath(MOC_PATH, content, (c) => c.replace("> up:: ", "> parent:: "));

		const outcome = await addRelationship(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "failed", reason: "Marker not found: up::" });
		expect(await vault.read(MOC_PATH)).toBe(content);
	});

	it("skips without writing when the current content already carries the line", async () => {
		const vault = await changedUnderneath(MOC_PATH, content, (c) =>
			c.replace("> up:: ", "> up:: [[Hobbies (MOC)]]"),
		);

		const outcome = await addRelationship(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "skipped-already" });
		expect(await vault.read(MOC_PATH)).toBe(content);
	});
});

// ---------------------------------------------------------------------------
// regression — CRLF notes (Tomo handoff 2026-12-27)
// ---------------------------------------------------------------------------

describe("addRelationship — CRLF notes", () => {
	it("a marker line already at the target is skipped-already", async () => {
		const vault = new FakeVaultFS();
		const doc = "# MOC\r\nup:: [[Hobbies (MOC)]]\r\nbody\r\n";
		await vault.create(MOC_PATH, doc);

		const outcome = await addRelationship(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(MOC_PATH)).toBe(doc);
	});

	it("a rewritten marker line keeps its CRLF", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "> [!info]\r\n> up:: [[Old]]\r\nbody\r\n");

		const outcome = await addRelationship(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe("> [!info]\r\n> up:: [[Hobbies (MOC)]]\r\nbody\r\n");
	});
});

// ---------------------------------------------------------------------------
// spec 009 — stale-write guard on `expected_line` (schema_version 5)
// ---------------------------------------------------------------------------

describe("addRelationship — expected_line guard (v5)", () => {
	const NBSP = "\u00a0";

	const run = async (doc: string, overrides: Partial<AddRelationshipAction>) => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, doc);
		const outcome = await addRelationship(makeAction(overrides), makeCtx(vault));
		return { outcome, after: await vault.read(MOC_PATH) };
	};

	it("the marker line is what Tomo read → replaced [F1-AC1]", async () => {
		const { outcome, after } = await run(
			"> [!connect]\n> - up:: [[Old]]\nbody\n",
			{ expected_line: "up:: [[Old]]" },
		);

		expect(outcome.kind).toBe("applied");
		expect(after).toBe("> [!connect]\n> - up:: [[Hobbies (MOC)]]\nbody\n");
	});

	it("the marker line changed since Tomo read it → nothing written, refusal [F1-AC2]", async () => {
		const doc = "# MOC\nup:: [[Edited by the user]]\nbody\n";
		const { outcome, after } = await run(doc, { expected_line: "up:: [[Old]]" });

		expect(after).toBe(doc);
		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.refusal).toEqual({ field: "expected_line", path: MOC_PATH });
			expect(parseRefusalReason(outcome.reason)).toEqual({ field: "expected_line", path: MOC_PATH });
			expect(outcome.reason).not.toContain("Edited by the user");
			expect(outcome.reason).not.toContain("[[Old]]");
		}
	});

	it("the line is already the proposed one → skipped-already, even with a stale expected_line [F1-AC4]", async () => {
		const doc = "# MOC\nup:: [[Hobbies (MOC)]]\nbody\n";
		const { outcome, after } = await run(doc, { expected_line: "up:: [[Old]]" });

		expect(outcome.kind).toBe("skipped-already");
		expect(after).toBe(doc);
	});

	it("the proposed line behind uncanonical prefix spacing is already done, not refused [F1-AC4]", async () => {
		const doc = ">   -   up:: [[Hobbies (MOC)]]  \nbody\n";
		const { outcome, after } = await run(doc, { expected_line: "up:: [[Old]]" });

		expect(outcome.kind).toBe("skipped-already");
		expect(after).toBe(doc);
	});

	it("a difference in trailing spaces only is not a change [F1-AC5]", async () => {
		const { outcome, after } = await run(
			"# MOC\nup:: [[Old]]   \nbody\n",
			{ expected_line: "up:: [[Old]]" },
		);

		expect(outcome.kind).toBe("applied");
		expect(after).toBe("# MOC\nup:: [[Hobbies (MOC)]]\nbody\n");
	});

	it("a trailing NBSP on either side is not a change [F1-AC5]", async () => {
		const onNote = await run(`# MOC\nup:: [[Old]]${NBSP}\nbody\n`, { expected_line: "up:: [[Old]]" });
		expect(onNote.outcome.kind).toBe("applied");
		expect(onNote.after).toBe("# MOC\nup:: [[Hobbies (MOC)]]\nbody\n");

		const onExpectation = await run("# MOC\nup:: [[Old]]\nbody\n", { expected_line: `up:: [[Old]]${NBSP} ` });
		expect(onExpectation.outcome.kind).toBe("applied");
		expect(onExpectation.after).toBe("# MOC\nup:: [[Hobbies (MOC)]]\nbody\n");
	});

	it("a CRLF note: unchanged line → replaced, CRLF kept", async () => {
		const { outcome, after } = await run(
			"# MOC\r\nup:: [[Old]]\r\nbody\r\n",
			{ expected_line: "up:: [[Old]]" },
		);

		expect(outcome.kind).toBe("applied");
		expect(after).toBe("# MOC\r\nup:: [[Hobbies (MOC)]]\r\nbody\r\n");
	});

	it("a CRLF note: changed line → refused, bytes untouched", async () => {
		const doc = "# MOC\r\nup:: [[Edited]]\r\nbody\r\n";
		const { outcome, after } = await run(doc, { expected_line: "up:: [[Old]]" });

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.refusal).toEqual({ field: "expected_line", path: MOC_PATH });
		}
		expect(after).toBe(doc);
	});

	it("no expected_line (v3/v4) → replaced whatever the line holds", async () => {
		const { outcome, after } = await run("# MOC\nup:: [[Edited by the user]]\nbody\n", {});

		expect(outcome.kind).toBe("applied");
		expect(after).toBe("# MOC\nup:: [[Hobbies (MOC)]]\nbody\n");
	});

	it("no expected_line (v3/v4) → uncanonical prefix spacing is still normalised", async () => {
		const { outcome, after } = await run(">   -   up:: [[Hobbies (MOC)]]\nbody\n", {});

		expect(outcome.kind).toBe("applied");
		expect(after).toBe("> - up:: [[Hobbies (MOC)]]\nbody\n");
	});

	it("marker missing → today's 'Marker not found', no refusal", async () => {
		const doc = "# MOC\nbody\n";
		const { outcome, after } = await run(doc, { expected_line: "up:: [[Old]]" });

		expect(outcome).toEqual({ kind: "failed", reason: "Marker not found: up::" });
		expect(after).toBe(doc);
	});

	// Unreachable while handler and registry share the locator; pinned so a
	// registry that cannot observe never lets the write through unguarded.
	describe("registry cannot observe the line", () => {
		afterEach(() => vi.restoreAllMocks());

		it("fails closed: no write, no refusal", async () => {
			vi.spyOn(EXPECTATIONS.add_relationship, "observe").mockReturnValue(null);
			const doc = "# MOC\nup:: [[Old]]\nbody\n";

			const { outcome, after } = await run(doc, { expected_line: "up:: [[Old]]" });

			expect(outcome).toEqual({ kind: "failed", reason: "Marker not found: up::" });
			expect(after).toBe(doc);
		});
	});
});
