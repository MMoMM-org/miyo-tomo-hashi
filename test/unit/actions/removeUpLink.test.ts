/**
 * removeUpLink handler tests.
 *
 * remove_up_link removes ONE link from a note's `up::` line while
 * preserving the field itself. Covers happy paths + every failure/denial
 * path (Constitution L1 Testing — happy path + rejection):
 *   - multi-link removal: trailing / leading / middle, whitespace-tolerant
 *   - only-link removal → field kept, empty value (line NOT deleted)
 *   - callout + list-bullet structural prefix preserved
 *   - no up:: line → skipped-already (no mutation)
 *   - link not on the up:: line → skipped-already (no mutation)
 *   - idempotent re-run → skipped-already
 *   - target note missing → failed "target note missing"
 *
 * [ref: tomo-to-hashi handoff 2026-07-23 remove_up_link]
 */

import { describe, expect, it } from "vitest";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { changedUnderneath } from "./changedUnderneath.js";
import { removeUpLink } from "../../../src/actions/removeUpLink.js";
import type { RemoveUpLinkAction } from "../../../src/schema/types.js";

const PATH = "022 Placeholders MOC.md";

const makeAction = (overrides?: Partial<RemoveUpLinkAction>): RemoveUpLinkAction => ({
	action: "remove_up_link",
	id: "I01",
	path: PATH,
	link: "021 Fleeting MOC",
	...overrides,
});

const makeCtx = (vault: FakeVaultFS) => ({
	vault,
	clock: { now: () => new Date("2026-07-23T10:00:00Z") },
});

// ---------------------------------------------------------------------------
// multi-link removal — trailing / leading / middle, whitespace-tolerant
// ---------------------------------------------------------------------------

describe("removeUpLink — multi-link removal", () => {
	it("removes a trailing link, keeping the remaining one", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, "up:: [[021 Fleeting MOC]], [[999 Other MOC]]");

		const outcome = await removeUpLink(
			makeAction({ link: "999 Other MOC" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe("up:: [[021 Fleeting MOC]]");
	});

	it("removes a leading link, keeping the remaining one", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, "up:: [[999 Other MOC]], [[021 Fleeting MOC]]");

		const outcome = await removeUpLink(
			makeAction({ link: "999 Other MOC" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe("up:: [[021 Fleeting MOC]]");
	});

	it("removes a middle link, keeping both neighbors", async () => {
		const vault = new FakeVaultFS();
		await vault.create(
			PATH,
			"up:: [[021 Fleeting MOC]], [[999 Other MOC]], [[888 Third MOC]]",
		);

		const outcome = await removeUpLink(
			makeAction({ link: "999 Other MOC" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe(
			"up:: [[021 Fleeting MOC]], [[888 Third MOC]]",
		);
	});

	it("is whitespace-tolerant around commas and keeps the rest of the line as written", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, "up::   [[021 Fleeting MOC]],[[999 Other MOC]]");

		const outcome = await removeUpLink(
			makeAction({ link: "999 Other MOC" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe("up::   [[021 Fleeting MOC]]");
	});

	it("substring-stem disambiguation: removes exact stem when a prefix exists", async () => {
		// Regression test: indexOf()-based whole-stem matching vs naive include()-based substring match.
		// If matching were changed to line.includes("[[MOC]]"), this test would fail because
		// "[[MOC]]" appears as a substring inside "[[Old MOC]]".
		const vault = new FakeVaultFS();
		await vault.create(PATH, "up:: [[MOC]], [[Old MOC]]");

		const outcome = await removeUpLink(
			makeAction({ link: "MOC" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe("up:: [[Old MOC]]");
	});

	it("substring-stem disambiguation: reverse case (remove the longer stem)", async () => {
		// Regression test: removing [[Old MOC]] from a line containing both [[MOC]] and [[Old MOC]].
		const vault = new FakeVaultFS();
		await vault.create(PATH, "up:: [[MOC]], [[Old MOC]]");

		const outcome = await removeUpLink(
			makeAction({ link: "Old MOC" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe("up:: [[MOC]]");
	});
});

// ---------------------------------------------------------------------------
// only-link removal — field kept, empty value
// ---------------------------------------------------------------------------

describe("removeUpLink — only-link removal preserves the field", () => {
	it("empties the value but keeps the up:: field when it was the only link", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, "up:: [[021 Fleeting MOC]]");

		const outcome = await removeUpLink(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(PATH);
		// The line still exists and still starts with up:: — never deleted.
		expect(result).toBe("up:: ");
		expect(result.startsWith("up::")).toBe(true);
	});

	it("preserves surrounding lines when emptying the only link", async () => {
		const vault = new FakeVaultFS();
		const doc = ["# Note", "up:: [[021 Fleeting MOC]]", "body text"].join("\n");
		await vault.create(PATH, doc);

		const outcome = await removeUpLink(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe(
			["# Note", "up:: ", "body text"].join("\n"),
		);
	});
});

// ---------------------------------------------------------------------------
// structural prefix preservation — callout + list bullet
// ---------------------------------------------------------------------------

describe("removeUpLink — structural prefix preservation", () => {
	it("preserves the `> ` callout prefix", async () => {
		const vault = new FakeVaultFS();
		const doc = [
			"> [!info] Structure",
			"> up:: [[021 Fleeting MOC]], [[999 Other MOC]]",
		].join("\n");
		await vault.create(PATH, doc);

		const outcome = await removeUpLink(
			makeAction({ link: "999 Other MOC" }),
			makeCtx(vault),
		);

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe(
			["> [!info] Structure", "> up:: [[021 Fleeting MOC]]"].join("\n"),
		);
	});

	it("preserves a `> - ` callout + list-bullet prefix, including on empty-out", async () => {
		const vault = new FakeVaultFS();
		const doc = ["> [!info] Structure", "> - up:: [[021 Fleeting MOC]]"].join("\n");
		await vault.create(PATH, doc);

		const outcome = await removeUpLink(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(PATH)).toBe(
			["> [!info] Structure", "> - up:: "].join("\n"),
		);
	});
});

// ---------------------------------------------------------------------------
// no-op success — skip-and-report, no partial write
// ---------------------------------------------------------------------------

describe("removeUpLink — no-op success (skip-and-report)", () => {
	it("no up:: line present → skipped-already (no mutation)", async () => {
		const vault = new FakeVaultFS();
		const doc = "# Note\nbody text, no up field here";
		await vault.create(PATH, doc);

		const outcome = await removeUpLink(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(PATH)).toBe(doc);
	});

	it("link not present on the up:: line → skipped-already (no mutation)", async () => {
		const vault = new FakeVaultFS();
		const doc = "up:: [[999 Other MOC]]";
		await vault.create(PATH, doc);

		const outcome = await removeUpLink(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(PATH)).toBe(doc);
	});

	it("idempotent re-run: link already absent (emptied by a prior run) → skipped-already", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, "up:: ");

		const outcome = await removeUpLink(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(PATH)).toBe("up:: ");
	});
});

// ---------------------------------------------------------------------------
// failure / denial path
// ---------------------------------------------------------------------------

describe("removeUpLink — failure paths", () => {
	it("target note missing → failed 'target note missing' (no mutation)", async () => {
		const vault = new FakeVaultFS();

		const outcome = await removeUpLink(makeAction(), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") expect(outcome.reason).toBe("target note missing");
	});
});

// ---------------------------------------------------------------------------
// race discipline — resolve on the content process() hands over (#183)
// ---------------------------------------------------------------------------

describe("removeUpLink — resolves on the content process() hands over", () => {
	const content = "# Note\nup:: [[021 Fleeting MOC]], [[999 Other MOC]]\nbody";

	it("rewrites the up:: line when lines were added above it", async () => {
		const vault = await changedUnderneath(PATH, content, (c) => `stamped\nby a plugin\n${c}`);

		const outcome = await removeUpLink(makeAction({ link: "999 Other MOC" }), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(PATH)).toBe("stamped\nby a plugin\n# Note\nup:: [[021 Fleeting MOC]]\nbody");
	});

	it("skips without writing when the link is already gone from the current content", async () => {
		const vault = await changedUnderneath(PATH, content, (c) => c.replace(", [[999 Other MOC]]", ""));

		const outcome = await removeUpLink(makeAction({ link: "999 Other MOC" }), makeCtx(vault));

		expect(outcome).toEqual({ kind: "skipped-already" });
		expect(await vault.read(PATH)).toBe(content);
	});
});

// ---------------------------------------------------------------------------
// regression — only the link and its separator go (Tomo handoff 2026-12-27)
// ---------------------------------------------------------------------------

describe("removeUpLink — keeps everything but the link and its separator", () => {
	const run = async (doc: string, link: string) => {
		const vault = new FakeVaultFS();
		await vault.create(PATH, doc);
		const outcome = await removeUpLink(makeAction({ link }), makeCtx(vault));
		return { outcome, after: await vault.read(PATH) };
	};

	it("keeps plain text before the links", async () => {
		const { outcome, after } = await run("up:: see also [[A]], [[X]]", "X");
		expect(outcome.kind).toBe("applied");
		expect(after).toBe("up:: see also [[A]]");
	});

	it("keeps plain text when the removed link was the first one", async () => {
		const { after } = await run("up:: [[X]], [[A]] (temporary)", "X");
		expect(after).toBe("up:: [[A]] (temporary)");
	});

	it("keeps plain text when the removed link was the only one", async () => {
		const { after } = await run("up:: see also [[X]]", "X");
		expect(after).toBe("up:: see also");
	});

	it("removes an aliased link whose target is the stem", async () => {
		const { outcome, after } = await run("up:: [[A]], [[X|my name]]", "X");
		expect(outcome.kind).toBe("applied");
		expect(after).toBe("up:: [[A]]");
	});

	it("does not remove an aliased link whose alias, not target, is the stem", async () => {
		const doc = "up:: [[A|X]]";
		const { outcome, after } = await run(doc, "X");
		expect(outcome.kind).toBe("skipped-already");
		expect(after).toBe(doc);
	});

	it("an emptied field stays as `up:: `", async () => {
		const { after } = await run("up:: [[X|name]]\nbody", "X");
		expect(after).toBe("up:: \nbody");
	});

	it("keeps the CRLF of the up:: line", async () => {
		const { outcome, after } = await run("up:: [[A]], [[X]]\r\nbody\r\n", "X");
		expect(outcome.kind).toBe("applied");
		expect(after).toBe("up:: [[A]]\r\nbody\r\n");
	});
});
