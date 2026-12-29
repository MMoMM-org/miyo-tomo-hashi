/**
 * Canonical text tests — the drift guard between Tomo's hashes and Hashi's.
 *
 * Tomo and Hashi must hash the same bytes, or every v5 guard refuses a note
 * nobody edited. The vectors in test/fixtures/052-guard-vectors/texts.json are
 * Tomo's (spec 052, byte-identical copy); every block and every body runs
 * here, for the canonical text and for its SHA-256. Blocks that name a
 * `section_of` also run through the `replace_section` handler end to end:
 * the expectation registry observes and hashes the section (its `observe` has
 * the same vectors in expectations.test.ts), the handler accepts or refuses.
 *
 * `normalizeLinkTargets` has no Tomo vectors: it is the Hashi-side test for
 * "only link targets differ" after a rename (PRD F5-AC8).
 *
 * [ref: Tomo SDD 052 "Canonical texts"; spec 009 SDD/CanonicalText, ADR-8;
 *  PRD F3-AC3, F4-AC3, F4-AC4]
 */

import { describe, expect, it } from "vitest";
import vectors from "../../../fixtures/052-guard-vectors/texts.json";
import {
	canonicalBlock,
	canonicalBody,
	normalizeLinkTargets,
	sha256Hex,
} from "../../../../src/actions/guards/canonical.js";
import { replaceSection } from "../../../../src/actions/replaceSection.js";
import { FakeVaultFS } from "../../../../src/vault/FakeVaultFS.js";
import type { ReplaceSectionAction } from "../../../../src/schema/types.js";

interface BlockVector {
	name: string;
	lines: string[];
	canonical: string;
	sha256: string;
	section_of?: { note: string; heading: string };
}

interface BodyVector {
	name: string;
	content: string;
	canonical: string;
	sha256: string;
}

const blocks: BlockVector[] = vectors.blocks;
const bodies: BodyVector[] = vectors.bodies;

describe("Tomo's text vectors", () => {
	it("are all here: 14 blocks and 53 bodies", () => {
		expect(blocks).toHaveLength(14);
		expect(bodies).toHaveLength(53);
	});
});

describe("sha256Hex", () => {
	it("hashes the empty text to the known SHA-256", () => {
		expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
	});

	it("hashes UTF-8 bytes in lowercase hex", () => {
		expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
	});
});

describe("canonicalBlock — Tomo's block vectors", () => {
	it.each(blocks)("$name", ({ lines, canonical, sha256 }) => {
		expect(canonicalBlock(lines)).toBe(canonical);
		expect(sha256Hex(canonicalBlock(lines))).toBe(sha256);
	});
});

describe("replace_section accepts and refuses by the registry's section hash", () => {
	const PATH = "Notes/Vector.md";
	const sectionVectors = blocks.filter(
		(block): block is BlockVector & { section_of: { note: string; heading: string } } =>
			block.section_of !== undefined,
	);

	const run = async (note: string, heading: string, sha: string) => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, note);
		const action: ReplaceSectionAction = {
			action: "replace_section",
			id: "I01",
			target_path: PATH,
			anchor: { type: "heading", value: heading },
			content: "replaced by the vector test",
			expected_section_sha256: sha,
		};
		const outcome = await replaceSection(action, {
			vault,
			clock: { now: () => new Date("2026-12-28T10:00:00Z") },
		});
		return { outcome, after: await vault.read(PATH) };
	};

	it("covers the vectors that name a section", () => {
		expect(sectionVectors.length).toBeGreaterThan(0);
	});

	it.each(sectionVectors)("accepts the vector hash — $name", async ({ section_of, sha256 }) => {
		const { outcome } = await run(section_of.note, section_of.heading, sha256);

		expect(outcome).toEqual({ kind: "applied" });
	});

	it.each(sectionVectors)("refuses another hash and writes nothing — $name", async ({ section_of }) => {
		const { outcome, after } = await run(section_of.note, section_of.heading, sha256Hex("something else"));

		expect(outcome.kind).toBe("failed");
		expect(after).toBe(section_of.note);
	});
});

describe("canonicalBody — Tomo's body vectors", () => {
	it.each(bodies)("$name", ({ content, canonical, sha256 }) => {
		expect(canonicalBody(content)).toBe(canonical);
		expect(sha256Hex(canonicalBody(content))).toBe(sha256);
	});
});

describe("normalizeLinkTargets", () => {
	const same = (a: string, b: string) => normalizeLinkTargets(a) === normalizeLinkTargets(b);

	it("treats a link rewritten by a rename as the same text", () => {
		expect(same("up:: [[Old]] [[Home]]", "up:: [[Areas/New|Old]] [[Home]]")).toBe(true);
	});

	it("includes the alias in the placeholder", () => {
		expect(same("see [[Note|one name]]", "see [[Note|another name]]")).toBe(true);
	});

	it("covers embeds", () => {
		expect(same("![[Old.png]] caption", "![[Assets/New.png]] caption")).toBe(true);
		expect(same("![[x]]", "[[x]]")).toBe(false);
	});

	it("covers the target of a Markdown link, not its label", () => {
		expect(same("[label](Old.md) rest", "[label](Areas/New.md) rest")).toBe(true);
		expect(same("[label](Old.md)", "[other label](Old.md)")).toBe(false);
	});

	it("keeps a text change outside the links", () => {
		expect(same("up:: [[Old]] [[Home]]", "up:: [[Areas/New|Old]] [[Home]] [[Inbox]]")).toBe(false);
		expect(same("read [[Old]] today", "read [[Areas/New|Old]] tomorrow")).toBe(false);
	});

	it("replaces every link in a text of several lines", () => {
		expect(same("a [[Old]]\nb ![[Old]]\nc [l](Old.md)", "a [[New]]\nb ![[New]]\nc [l](New.md)")).toBe(true);
	});

	it("leaves a text without links alone", () => {
		expect(normalizeLinkTargets("plain [text] (here)")).toBe("plain [text] (here)");
	});

	it("leaves an unclosed link alone", () => {
		expect(same("[[Old and no end", "[[New and no end")).toBe(false);
	});
});
