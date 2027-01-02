/**
 * linkToMoc handler — new contract (2026-05-01).
 *
 * Action shape: anchor: {type: "callout"|"heading"|"line", value} + placement:
 * "inside"|"after". `section_name` is gone. No fallback to "first editable
 * callout" — missing anchor is a hard fail.
 *
 * Insertion rules:
 *   - placement: "inside"  (callout only): line is written WITH `> ` prefix
 *     as the last content line of the callout body.
 *   - placement: "after":  line is written verbatim immediately after the
 *     anchor's terminal line. For callouts: after the closing `>` line. For
 *     headings: after the heading line itself (NOT after section content).
 *     For lines: after the matched body line.
 *
 * [ref: PRD/F4 link_to_moc; Tomo docs/instructions-json.md § Anchor Model]
 */

import { describe, expect, it } from "vitest";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { changedUnderneath } from "./changedUnderneath.js";
import { linkToMoc } from "../../../src/actions/linkToMoc.js";
import type { LinkToMocAction } from "../../../src/schema/types.js";

const makeAction = (overrides?: Partial<LinkToMocAction>): LinkToMocAction => ({
	action: "link_to_moc",
	id: "test-id-003",
	target_moc: "MOCs/projects.md",
	line_to_add: "- [[Notes/Projects/raw-note|Raw Note]]",
	anchor: { type: "callout", value: "[!note] Projects" },
	placement: "inside",
	...overrides,
});

const makeCtx = (vault: FakeVaultFS) => ({
	vault,
	clock: { now: () => new Date("2026-04-28T10:00:00Z") },
});

const MOC_PATH = "MOCs/projects.md";

// Heading "Projects" at line 1, content lines 2..6
const headingMocContent = [
	"# Main MOC",                  // 0
	"## Projects",                 // 1
	"- [[existing]]",              // 2
	"",                            // 3
	"Some text",                   // 4
	"",                            // 5
	"more text",                   // 6
	"## Other",                    // 7
].join("\n");

// Callout `[!note] Projects` at line 1, body lines 2..5, blank 6, line 7 outside
const calloutMocContent = [
	"# Main MOC",                  // 0
	"> [!note] Projects",          // 1
	"> - [[existing]]",            // 2
	">",                           // 3
	"> More text",                 // 4
	"> Last body line",            // 5
	"",                            // 6
	"After callout",               // 7
].join("\n");

// ---------------------------------------------------------------------------

describe("linkToMoc — MOC missing", () => {
	it("MOC target file does not exist → failed 'MOC target missing'", async () => {
		const vault = new FakeVaultFS();
		const outcome = await linkToMoc(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe("MOC target missing");
		}
		expect(await vault.exists(MOC_PATH)).toBe(false);
	});
});

// ---------------------------------------------------------------------------

describe("linkToMoc — target_moc_path priority", () => {
	it("target_moc_path is used when present, regardless of target_moc", async () => {
		const canonicalPath = "MOCs/canonical.md";
		const vault = new FakeVaultFS();
		await vault.create(canonicalPath, calloutMocContent);
		const action = makeAction({
			target_moc: "some/legacy.md",
			target_moc_path: canonicalPath,
		});

		const outcome = await linkToMoc(action, makeCtx(vault));

		expect(outcome.kind).toBe("applied");
	});
});

// ---------------------------------------------------------------------------
// callout anchor × inside placement → line goes inside body with `> ` prefix
// ---------------------------------------------------------------------------

describe("linkToMoc — callout anchor + inside placement", () => {
	it("appends `> <line_to_add>` as last line of callout body", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, calloutMocContent);
		const action = makeAction({
			anchor: { type: "callout", value: "[!note] Projects" },
			placement: "inside",
		});

		const outcome = await linkToMoc(action, makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(MOC_PATH);
		expect(result).toContain("> - [[Notes/Projects/raw-note|Raw Note]]");
		// Verify the new line is INSIDE the callout (before the blank line)
		const lines = result.split("\n");
		const newLineIdx = lines.indexOf("> - [[Notes/Projects/raw-note|Raw Note]]");
		const blankAfterCalloutIdx = lines.indexOf("After callout") - 1;
		expect(newLineIdx).toBeLessThan(blankAfterCalloutIdx);
	});

	it("idempotent: identical `> <line>` already in callout → skipped-already", async () => {
		const bullet = "- [[Notes/Projects/raw-note|Raw Note]]";
		const contentWithBullet = [
			"# Main MOC",
			"> [!note] Projects",
			"> - [[existing]]",
			`> ${bullet}`,
			"> Last body line",
			"",
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, contentWithBullet);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "callout", value: "[!note] Projects" },
			placement: "inside",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(MOC_PATH)).toBe(contentWithBullet);
	});
});

// ---------------------------------------------------------------------------
// callout anchor × after placement → line goes after callout closes, no prefix
// ---------------------------------------------------------------------------

describe("linkToMoc — callout anchor + after placement", () => {
	it("inserts <line_to_add> verbatim (no `> ` prefix) after the callout's last `>` line", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, calloutMocContent);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "callout", value: "[!note] Projects" },
			placement: "after",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(MOC_PATH);
		// New line lands after the closing `> Last body line` (line 5), before blank (line 6)
		const lines = result.split("\n");
		const lastBodyIdx = lines.indexOf("> Last body line");
		const newLineIdx = lines.indexOf("- [[Notes/Projects/raw-note|Raw Note]]");
		expect(newLineIdx).toBe(lastBodyIdx + 1);
		// Crucially, no `> ` prefix on the new line
		expect(result).not.toContain("> - [[Notes/Projects/raw-note|Raw Note]]");
	});
});

// ---------------------------------------------------------------------------
// heading anchor × after placement → line goes immediately below heading
// ---------------------------------------------------------------------------

describe("linkToMoc — heading anchor + after placement", () => {
	it("inserts <line_to_add> verbatim immediately after the heading line (NOT at end of section)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, headingMocContent);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "heading", value: "Projects" },
			placement: "after",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(MOC_PATH);
		const lines = result.split("\n");
		const headingIdx = lines.indexOf("## Projects");
		const newLineIdx = lines.indexOf("- [[Notes/Projects/raw-note|Raw Note]]");
		expect(newLineIdx).toBe(headingIdx + 1);
		// No `> ` prefix
		expect(result).not.toContain("> - [[Notes/Projects/raw-note|Raw Note]]");
	});

	it("idempotent: identical line directly after heading → skipped-already", async () => {
		const bullet = "- [[Notes/Projects/raw-note|Raw Note]]";
		const content = [
			"# Main",
			"## Projects",
			bullet,
			"existing body",
			"",
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "heading", value: "Projects" },
			placement: "after",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(MOC_PATH)).toBe(content);
	});
});

// ---------------------------------------------------------------------------
// line anchor × after placement → line goes after matched body line
// ---------------------------------------------------------------------------

describe("linkToMoc — line anchor + after placement", () => {
	it("inserts <line_to_add> after the line matching the anchor value", async () => {
		const content = [
			"# Main",                              // 0
			"random preamble",                     // 1
			"<!-- bookmark: sources -->",          // 2
			"already-here line",                   // 3
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "line", value: "<!-- bookmark: sources -->" },
			placement: "after",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(MOC_PATH);
		const lines = result.split("\n");
		const bookmarkIdx = lines.indexOf("<!-- bookmark: sources -->");
		const newLineIdx = lines.indexOf("- [[Notes/Projects/raw-note|Raw Note]]");
		expect(newLineIdx).toBe(bookmarkIdx + 1);
	});
});

// ---------------------------------------------------------------------------
// anchor not found / invalid → no fallback (per new contract)
// ---------------------------------------------------------------------------

describe("linkToMoc — anchor not found", () => {
	it("anchor not found → failed (no fallback to first callout)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, calloutMocContent);
		const originalContent = await vault.read(MOC_PATH);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "callout", value: "[!nonexistent] Missing" },
			placement: "inside",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toMatch(/anchor not found/i);
		}
		expect(await vault.read(MOC_PATH)).toBe(originalContent);
	});

	it("anchor.value is null → failed (Tomo emission gap)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, calloutMocContent);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "callout", value: null },
			placement: "inside",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
	});

	it("anchor genuinely absent from content → failed (no metadata consulted)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "# MOC\n");

		const outcome = await linkToMoc(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
	});
});

// ---------------------------------------------------------------------------
// metadataCache race (miyo-tomo-hashi#68): resolution works from the freshly
// read content alone — the handler no longer consults the metadataCache at all,
// so a batch of inserts into the same MOC can't lose the cache-rebuild race.
// Pre-fix the second same-MOC insert failed with a spurious "anchor not found".
// ---------------------------------------------------------------------------

describe("linkToMoc — metadataCache race (#68)", () => {
	it("resolves a present callout purely from content (no metadata involved)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, calloutMocContent);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "callout", value: "[!note] Projects" },
			placement: "inside",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toContain("> - [[Notes/Projects/raw-note|Raw Note]]");
	});

	it("two sequential inserts into the SAME MOC both succeed with a null cache (the I36→I38 case)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, calloutMocContent);

		const first = await linkToMoc(makeAction({
			anchor: { type: "callout", value: "[!note] Projects" },
			placement: "inside",
			line_to_add: "- [[First]]",
		}), makeCtx(vault));

		// Second insert re-reads the now-mutated content — no cache to go stale.
		const second = await linkToMoc(makeAction({
			anchor: { type: "callout", value: "[!note] Projects" },
			placement: "inside",
			line_to_add: "- [[Second]]",
		}), makeCtx(vault));

		expect(first.kind).toBe("applied");
		expect(second.kind).toBe("applied");
		const result = await vault.read(MOC_PATH);
		expect(result).toContain("> - [[First]]");
		expect(result).toContain("> - [[Second]]");
	});
});

// ---------------------------------------------------------------------------
// inside placement on non-callout anchor → defensive fail
// ---------------------------------------------------------------------------

describe("linkToMoc — inside placement on non-callout anchor (schema-illegal)", () => {
	it("placement=inside + anchor.type=heading → failed (Tomo schema disallows; Hashi defensive)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, headingMocContent);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "heading", value: "Projects" },
			placement: "inside",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toMatch(/placement.*inside.*callout/i);
		}
	});
});

// ---------------------------------------------------------------------------
// before placement (2026-06-13 insert-primitive generalization) — symmetric
// to after; inserts immediately before the anchor's first line, verbatim.
// ---------------------------------------------------------------------------

describe("linkToMoc — before placement", () => {
	it("callout anchor: block lands directly above the callout opener (no `> ` prefix)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, calloutMocContent);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "callout", value: "[!note] Projects" },
			placement: "before",
			line_to_add: "## Key Concepts",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const lines = (await vault.read(MOC_PATH)).split("\n");
		const calloutIdx = lines.indexOf("> [!note] Projects");
		const newLineIdx = lines.indexOf("## Key Concepts");
		expect(newLineIdx).toBe(calloutIdx - 1);
		// verbatim — no `> ` prefix
		expect(lines).not.toContain("> ## Key Concepts");
	});

	it("heading anchor: line lands immediately above the heading line", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, headingMocContent);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "heading", value: "Projects" },
			placement: "before",
			line_to_add: "- [[before-heading]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const lines = (await vault.read(MOC_PATH)).split("\n");
		const headingIdx = lines.indexOf("## Projects");
		expect(lines.indexOf("- [[before-heading]]")).toBe(headingIdx - 1);
	});

	it("line anchor: block lands immediately above the matched body line", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, headingMocContent);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "line", value: "more text" },
			placement: "before",
			line_to_add: "- [[before-line]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const lines = (await vault.read(MOC_PATH)).split("\n");
		const anchorIdx = lines.indexOf("more text");
		expect(lines.indexOf("- [[before-line]]")).toBe(anchorIdx - 1);
	});

	it("idempotent: identical line already directly before the anchor → skipped-already", async () => {
		const content = [
			"# Main",
			"- [[already-here]]",
			"## Projects",
			"",
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "heading", value: "Projects" },
			placement: "before",
			line_to_add: "- [[already-here]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(MOC_PATH)).toBe(content);
	});
});

// ---------------------------------------------------------------------------
// multi-line line_to_add (2026-06-13) — embedded \n inserts a block; blank
// lines preserved. The #28 "new section before footer" emission shape.
// ---------------------------------------------------------------------------

describe("linkToMoc — multi-line line_to_add", () => {
	it("before a callout: inserts a verbatim multi-line block (blank line preserved)", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, calloutMocContent);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "callout", value: "[!note] Projects" },
			placement: "before",
			line_to_add: "## Key Concepts\n\n- [[Some Note]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const lines = (await vault.read(MOC_PATH)).split("\n");
		const calloutIdx = lines.indexOf("> [!note] Projects");
		// The three block lines sit directly above the callout opener, in order.
		expect(lines.slice(calloutIdx - 3, calloutIdx)).toEqual([
			"## Key Concepts",
			"",
			"- [[Some Note]]",
		]);
		// verbatim — no `> ` prefixes
		expect(lines).not.toContain("> ## Key Concepts");
	});

	it("inside a callout: each line of the block gets a `> ` prefix", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, calloutMocContent);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "callout", value: "[!note] Projects" },
			placement: "inside",
			line_to_add: "- [[one]]\n- [[two]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const lines = (await vault.read(MOC_PATH)).split("\n");
		// Both lines land inside the callout body, each prefixed.
		const oneIdx = lines.indexOf("> - [[one]]");
		const twoIdx = lines.indexOf("> - [[two]]");
		expect(oneIdx).toBeGreaterThan(-1);
		expect(twoIdx).toBe(oneIdx + 1);
		// land inside the callout (before the trailing blank/After-callout)
		expect(twoIdx).toBeLessThan(lines.indexOf("After callout"));
	});

	it("idempotent: the full multi-line block already present → skipped-already", async () => {
		const content = [
			"# Main MOC",
			"## Key Concepts",
			"",
			"- [[Some Note]]",
			"> [!note] Projects",
			"> - [[existing]]",
			"",
		].join("\n");
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, content);

		const outcome = await linkToMoc(makeAction({
			anchor: { type: "callout", value: "[!note] Projects" },
			placement: "before",
			line_to_add: "## Key Concepts\n\n- [[Some Note]]",
		}), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(MOC_PATH)).toBe(content);
	});
});

// ---------------------------------------------------------------------------
// race discipline — resolve on the content process() hands over (#183)
// ---------------------------------------------------------------------------

describe("linkToMoc — resolves on the content process() hands over", () => {
	async function undisturbed(initial: string, action: LinkToMocAction): Promise<string> {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, initial);
		await linkToMoc(action, makeCtx(vault));
		return vault.read(MOC_PATH);
	}

	it("inserts into the callout when lines were added above it", async () => {
		const vault = await changedUnderneath(MOC_PATH, calloutMocContent, (c) => `stamped\nby a plugin\n${c}`);

		const outcome = await linkToMoc(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(MOC_PATH)).toBe(
			`stamped\nby a plugin\n${await undisturbed(calloutMocContent, makeAction())}`,
		);
	});

	it("inserts after the heading when lines were added above it", async () => {
		const action = makeAction({ anchor: { type: "heading", value: "Projects" }, placement: "after" });
		const vault = await changedUnderneath(MOC_PATH, headingMocContent, (c) => `stamped\n${c}`);

		const outcome = await linkToMoc(action, makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(MOC_PATH)).toBe(`stamped\n${await undisturbed(headingMocContent, action)}`);
	});

	it("fails without writing when the anchor is gone from the current content", async () => {
		const vault = await changedUnderneath(MOC_PATH, calloutMocContent, (c) =>
			c.replace("> [!note] Projects", "> [!note] Renamed"),
		);

		const outcome = await linkToMoc(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "failed", reason: "anchor not found: [!note] Projects" });
		expect(await vault.read(MOC_PATH)).toBe(calloutMocContent);
	});

	it("skips without writing when the block is already in the current content", async () => {
		const vault = await changedUnderneath(MOC_PATH, calloutMocContent, (c) =>
			c.replace("> Last body line", "> Last body line\n> - [[Notes/Projects/raw-note|Raw Note]]"),
		);

		const outcome = await linkToMoc(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "skipped-already" });
		expect(await vault.read(MOC_PATH)).toBe(calloutMocContent);
	});
});

// ---------------------------------------------------------------------------
// regression — CRLF MOCs: no mixed line endings, no duplicate (review of #234)
// ---------------------------------------------------------------------------

describe("linkToMoc — CRLF notes", () => {
	it("inside a callout: the entry gets the note's CRLF", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "> [!note] Projects\r\n> - [[A]]\r\nafter\r\n");

		const outcome = await linkToMoc(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const after = await vault.read(MOC_PATH);
		expect(after).toContain("> - [[Notes/Projects/raw-note|Raw Note]]\r\n");
		expect(after.replace(/\r\n/g, "")).not.toContain("\n");
	});

	it("an entry already present as a CRLF line is skipped-already", async () => {
		const vault = new FakeVaultFS();
		const doc = "> [!note] Projects\r\n> - [[Notes/Projects/raw-note|Raw Note]]\r\nafter\r\n";
		await vault.create(MOC_PATH, doc);

		const outcome = await linkToMoc(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(MOC_PATH)).toBe(doc);
	});

	it("after a heading anchor: the entry gets the note's CRLF", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "# Projects\r\n- [[A]]\r\n");

		const outcome = await linkToMoc(
			makeAction({ anchor: { type: "heading", value: "Projects" }, placement: "after" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect((await vault.read(MOC_PATH)).replace(/\r\n/g, "")).not.toContain("\n");
	});
});

// ---------------------------------------------------------------------------
// new_section (spec 009 ADR-9, Tomo SDD 052 ADR-4)
// ---------------------------------------------------------------------------

const FOOTER = { type: "callout", value: "[!info] Footer" } as const;

const sectionEntry = (id: string, name: string, overrides?: Partial<LinkToMocAction>): LinkToMocAction =>
	makeAction({
		id,
		line_to_add: `- [[${name}]]`,
		anchor: FOOTER,
		placement: "before",
		new_section: "Topics",
		...overrides,
	});

const footerMoc = ["# MOC", "- [[Old]]", "", "> [!info] Footer", "> up:: [[Home]]", ""].join("\n");

describe("linkToMoc — new_section, heading exists (F5-AC6)", () => {
	it("puts the entry after the last list item of that section, not at the anchor", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "# MOC\n### topics\n- [[A]]\n\n## Other\n\n> [!info] Footer\n");

		const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe(
			"# MOC\n### topics\n- [[A]]\n- [[One]]\n\n## Other\n\n> [!info] Footer\n",
		);
	});

	it("writes no second heading for a heading in another case and level", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "# TOPICS\ntext\n\n> [!info] Footer\n");

		await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(await vault.read(MOC_PATH)).toBe("# TOPICS\n- [[One]]\ntext\n\n> [!info] Footer\n");
	});

	it("writes the entry verbatim even when placement is inside a callout", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "## Topics\n- [[A]]\n\n> [!info] Footer\n> x\n");

		const outcome = await linkToMoc(sectionEntry("I01", "One", { placement: "inside" }), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe("## Topics\n- [[A]]\n- [[One]]\n\n> [!info] Footer\n> x\n");
	});

	it("does not need the anchor when the heading exists", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "## Topics\n- [[A]]\n");

		const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe("## Topics\n- [[A]]\n- [[One]]\n");
	});

	it("a null anchor value does not matter when the heading exists", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "## Topics\n- [[A]]\n");

		const outcome = await linkToMoc(
			sectionEntry("I01", "One", { anchor: { type: "heading", value: null } }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe("## Topics\n- [[A]]\n- [[One]]\n");
	});

	it("placement inside on a non-callout anchor does not matter when the heading exists", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "# MOC\n## Topics\n- [[A]]\n");

		const outcome = await linkToMoc(
			sectionEntry("I01", "One", { anchor: { type: "heading", value: "MOC" }, placement: "inside" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe("# MOC\n## Topics\n- [[A]]\n- [[One]]\n");
	});

	it("entry already in that section → skipped-already, nothing written", async () => {
		const vault = new FakeVaultFS();
		const doc = "## Topics\n- [[A]]\n### Sub\n- [[One]]\n## Other\n";
		await vault.create(MOC_PATH, doc);

		const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(MOC_PATH)).toBe(doc);
	});

	it("the same entry elsewhere in the note does not count as already done", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "- [[One]]\n## Topics\n- [[A]]\n## Other\n- [[One]]\n");

		const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe(
			"- [[One]]\n## Topics\n- [[A]]\n- [[One]]\n## Other\n- [[One]]\n",
		);
	});

	it("Straße matches straße; STRASSE does not and gets its own heading", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "## Straße\n- [[A]]\n\n> [!info] Footer\n");

		await linkToMoc(sectionEntry("I01", "One", { new_section: "straße" }), makeCtx(vault));
		await linkToMoc(sectionEntry("I02", "Two", { new_section: "STRASSE" }), makeCtx(vault));

		expect(await vault.read(MOC_PATH)).toBe(
			"## Straße\n- [[A]]\n- [[One]]\n\n## STRASSE\n\n- [[Two]]\n\n> [!info] Footer\n",
		);
	});
});

describe("linkToMoc — new_section, heading missing", () => {
	it("placement before: writes ## heading, blank, entry, blank before the anchor", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, footerMoc);

		const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe(
			["# MOC", "- [[Old]]", "", "## Topics", "", "- [[One]]", "", "> [!info] Footer", "> up:: [[Home]]", ""].join("\n"),
		);
	});

	it("placement after: writes the same block after the anchor", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "# MOC\n## Projects\n- [[P]]\n");

		const outcome = await linkToMoc(
			sectionEntry("I01", "One", { anchor: { type: "line", value: "- [[P]]" }, placement: "after" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe("# MOC\n## Projects\n- [[P]]\n## Topics\n\n- [[One]]\n\n");
	});

	it("a new heading is always ## and carries the trimmed text", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "#### Deep\n\n> [!info] Footer\n");

		await linkToMoc(sectionEntry("I01", "One", { new_section: "  New Topics " }), makeCtx(vault));

		expect(await vault.read(MOC_PATH)).toContain("\n## New Topics\n\n- [[One]]\n\n> [!info] Footer\n");
	});

	it("the same entry elsewhere in the note does not stop the new section", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "# MOC\n- [[One]]\n\n> [!info] Footer\n");

		const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe("# MOC\n- [[One]]\n\n## Topics\n\n- [[One]]\n\n> [!info] Footer\n");
	});

	it("anchor not found → failed with today's text, nothing written", async () => {
		const vault = new FakeVaultFS();
		const doc = "# MOC\n- [[Old]]\n";
		await vault.create(MOC_PATH, doc);

		const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(outcome).toEqual({ kind: "failed", reason: "anchor not found: [!info] Footer" });
		expect(await vault.read(MOC_PATH)).toBe(doc);
	});

	it("null anchor value → failed with today's text, nothing written", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, footerMoc);

		const outcome = await linkToMoc(
			sectionEntry("I01", "One", { anchor: { type: "heading", value: null } }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({ kind: "failed", reason: "anchor not found (null value)" });
		expect(await vault.read(MOC_PATH)).toBe(footerMoc);
	});

	it("placement inside on a non-callout anchor → failed with today's text, nothing written", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, footerMoc);

		const outcome = await linkToMoc(
			sectionEntry("I01", "One", { anchor: { type: "heading", value: "MOC" }, placement: "inside" }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({ kind: "failed", reason: "placement: inside requires callout anchor" });
		expect(await vault.read(MOC_PATH)).toBe(footerMoc);
	});

	it("placement inside a callout → failed, nothing written: a section cannot start in a callout", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, footerMoc);

		const outcome = await linkToMoc(sectionEntry("I01", "One", { placement: "inside" }), makeCtx(vault));

		expect(outcome).toEqual({
			kind: "failed",
			reason: "new_section: heading not found and placement: inside cannot hold a new heading",
		});
		expect(await vault.read(MOC_PATH)).toBe(footerMoc);
	});
});

describe("linkToMoc — entries sharing a new_section, applied in id order", () => {
	const headingCount = (text: string): number => text.split("\n").filter((l) => l === "## Topics").length;

	it("Tomo ADR-4 footer example: the first creates the section before the footer, the second goes after the first entry", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, footerMoc);

		await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));
		const second = await linkToMoc(sectionEntry("I02", "Two"), makeCtx(vault));

		expect(second.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe(
			["# MOC", "- [[Old]]", "", "## Topics", "", "- [[One]]", "- [[Two]]", "", "> [!info] Footer", "> up:: [[Home]]", ""].join("\n"),
		);
	});

	it("three entries → the heading once, the entries in id order", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, footerMoc);

		for (const [id, name] of [["I01", "One"], ["I02", "Two"], ["I03", "Three"]] as const) {
			await linkToMoc(sectionEntry(id, name), makeCtx(vault));
		}

		const after = await vault.read(MOC_PATH);
		expect(headingCount(after)).toBe(1);
		expect(after).toContain("## Topics\n\n- [[One]]\n- [[Two]]\n- [[Three]]\n\n> [!info] Footer");
	});

	it("F5-AC4: the first entry never runs → the next one writes the heading, once, with two entries", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, footerMoc);

		// I01 is withheld by the executor (its dependency failed), so its handler never runs.
		await linkToMoc(sectionEntry("I02", "Two"), makeCtx(vault));
		await linkToMoc(sectionEntry("I03", "Three"), makeCtx(vault));

		const after = await vault.read(MOC_PATH);
		expect(headingCount(after)).toBe(1);
		expect(after).toContain("## Topics\n\n- [[Two]]\n- [[Three]]\n\n> [!info] Footer");
		expect(after).not.toContain("[[One]]");
	});

	it("F5-AC5: an entry that fails writes no heading", async () => {
		const vault = new FakeVaultFS();
		const doc = "# MOC\n- [[Old]]\n";
		await vault.create(MOC_PATH, doc);

		const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		expect(await vault.read(MOC_PATH)).toBe(doc);
	});

	it("a re-run of applied entries writes nothing", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, footerMoc);
		await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));
		await linkToMoc(sectionEntry("I02", "Two"), makeCtx(vault));
		const once = await vault.read(MOC_PATH);

		const first = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));
		const second = await linkToMoc(sectionEntry("I02", "Two"), makeCtx(vault));

		expect(first.kind).toBe("skipped-already");
		expect(second.kind).toBe("skipped-already");
		expect(await vault.read(MOC_PATH)).toBe(once);
	});
});

describe("linkToMoc — without new_section", () => {
	it("an existing heading named like the entry's old target changes nothing: anchor and placement decide", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "## Topics\n- [[A]]\n\n> [!info] Footer\n");

		await linkToMoc(sectionEntry("I01", "One", { new_section: undefined }), makeCtx(vault));

		expect(await vault.read(MOC_PATH)).toBe("## Topics\n- [[A]]\n\n- [[One]]\n> [!info] Footer\n");
	});

	it("a blank new_section counts as not set", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "## Topics\n- [[A]]\n\n> [!info] Footer\n");

		await linkToMoc(sectionEntry("I01", "One", { new_section: "  " }), makeCtx(vault));

		expect(await vault.read(MOC_PATH)).toBe("## Topics\n- [[A]]\n\n- [[One]]\n> [!info] Footer\n");
	});

	it("the whole-note duplicate check still applies", async () => {
		const vault = new FakeVaultFS();
		const doc = "- [[One]]\n## Topics\n\n> [!info] Footer\n";
		await vault.create(MOC_PATH, doc);

		const outcome = await linkToMoc(sectionEntry("I01", "One", { new_section: undefined }), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(MOC_PATH)).toBe(doc);
	});
});

describe("linkToMoc — new_section, heading hidden from the reader (#253)", () => {
	const cases: ReadonlyArray<readonly [string, string]> = [
		["an Obsidian comment", "%%\n## Topics\n- [[A]]\n%%\n"],
		["an HTML comment", "<!--\n## Topics\n- [[A]]\n-->\n"],
		["an HTML block", "<div>\n## Topics\n- [[A]]\n</div>\n"],
	];

	for (const [where, hiddenPart] of cases) {
		it(`does not join a heading inside ${where}: the section is created at the anchor`, async () => {
			const vault = new FakeVaultFS();
			await vault.create(MOC_PATH, `# MOC\n${hiddenPart}\n> [!info] Footer\n`);

			const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

			expect(outcome.kind).toBe("applied");
			expect(await vault.read(MOC_PATH)).toBe(
				`# MOC\n${hiddenPart}\n## Topics\n\n- [[One]]\n\n> [!info] Footer\n`,
			);
		});
	}

	it("joins the visible heading when a hidden one with the same text comes first", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "%%\n## Topics\n%%\n\n## Topics\n- [[A]]\n\n> [!info] Footer\n");

		await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(await vault.read(MOC_PATH)).toBe(
			"%%\n## Topics\n%%\n\n## Topics\n- [[A]]\n- [[One]]\n\n> [!info] Footer\n",
		);
	});

	it("a second entry joins the section the first one created, not the hidden heading", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "%%\n## Topics\n%%\n\n> [!info] Footer\n");

		await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));
		const second = await linkToMoc(sectionEntry("I02", "Two"), makeCtx(vault));

		expect(second.kind).toBe("applied");
		expect(await vault.read(MOC_PATH)).toBe(
			"%%\n## Topics\n%%\n\n## Topics\n\n- [[One]]\n- [[Two]]\n\n> [!info] Footer\n",
		);
	});

	it("a heading anchor inside a comment still resolves: only the join lookup changed", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "%%\n## Hidden\n%%\n");

		const outcome = await linkToMoc(
			makeAction({ anchor: { type: "heading", value: "Hidden" }, placement: "after", line_to_add: "- [[X]]" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
	});
});

describe("linkToMoc — new_section never written into hidden text (review of #254)", () => {
	it("fails instead of writing a heading at an anchor inside a comment", async () => {
		const vault = new FakeVaultFS();
		const moc = "# MOC\n%%\n- anchor line\n%%\n";
		await vault.create(MOC_PATH, moc);

		const outcome = await linkToMoc(
			sectionEntry("I01", "One", { anchor: { type: "line", value: "- anchor line" }, placement: "after" }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({
			kind: "failed",
			reason: "new_section: heading not found and the anchor is in hidden text, where a new heading could not be found again",
		});
		expect(await vault.read(MOC_PATH)).toBe(moc);
	});

	it("joins after the last visible list item, not after one inside a comment", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "## Topics\n- [[A]]\n%%\n- [[Hidden]]\n%%\n\n> [!info] Footer\n");

		await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(await vault.read(MOC_PATH)).toBe(
			"## Topics\n- [[A]]\n- [[One]]\n%%\n- [[Hidden]]\n%%\n\n> [!info] Footer\n",
		);
	});
});

describe("linkToMoc — a %% in prose hides nothing (#259)", () => {
	it("joins the list below a %% in prose", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "100 %% sure.\n\n## Topics\n\n- [[Old]]\n");

		const outcome = await linkToMoc(
			sectionEntry("I01", "One", { anchor: { type: "line", value: "- [[Old]]" }, placement: "after" }),
			makeCtx(vault),
		);

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(MOC_PATH)).toBe("100 %% sure.\n\n## Topics\n\n- [[Old]]\n- [[One]]\n");
	});

	it("a %% after the last item's text opens no comment: the entry joins before the %% line", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "## Topics\n- [[A]] %%\n- [[B]]\n%%\n");

		await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(await vault.read(MOC_PATH)).toBe("## Topics\n- [[A]] %%\n- [[B]]\n- [[One]]\n%%\n");
	});
});

describe("linkToMoc — an entry that would change which text is hidden (#259 review)", () => {
	it("fails and writes nothing when the entry would turn a <div> below it into a list continuation", async () => {
		const vault = new FakeVaultFS();
		const moc = "## Topics\n<div>\n## Hidden\n</div>\n";
		await vault.create(MOC_PATH, moc);

		const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(outcome).toEqual({
			kind: "failed",
			reason: "new_section: an entry here would change which text of the note is hidden",
		});
		expect(await vault.read(MOC_PATH)).toBe(moc);
	});

	it("a second entry of the set does not land inside the <div> either", async () => {
		const vault = new FakeVaultFS();
		const moc = "## Topics\n<div>\n- [[Old]]\n</div>\n";
		await vault.create(MOC_PATH, moc);

		const first = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));
		const second = await linkToMoc(sectionEntry("I02", "Two"), makeCtx(vault));

		expect([first.kind, second.kind]).toEqual(["failed", "failed"]);
		expect(await vault.read(MOC_PATH)).toBe(moc);
	});

	it("joins above a %% line: the comment below still opens", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "## Topics\n%%\n## Hidden\n%%\n");

		const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(MOC_PATH)).toBe("## Topics\n- [[One]]\n%%\n## Hidden\n%%\n");
	});

	it("joins when a blank line keeps the <div> below apart", async () => {
		const vault = new FakeVaultFS();
		await vault.create(MOC_PATH, "## Topics\n- [[A]]\n\n<div>\n## Hidden\n</div>\n");

		const outcome = await linkToMoc(sectionEntry("I01", "One"), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(MOC_PATH)).toBe("## Topics\n- [[A]]\n- [[One]]\n\n<div>\n## Hidden\n</div>\n");
	});
});
