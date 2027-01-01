/**
 * Replays the hidden-heading vectors Hashi sends to Tomo (#253). Tomo's mirror
 * `hashi_link.py` checks itself against the same file, so a change of the rule
 * here shows as a red test before the file and the code drift apart.
 */

import { describe, expect, it } from "vitest";
import { linkToMoc } from "../../../src/actions/linkToMoc.js";
import type { LinkToMocAction } from "../../../src/schema/types.js";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import vectors from "../../fixtures/052-guard-vectors/link-to-moc-hidden-heading.json";

interface VectorCase {
	readonly name: string;
	readonly moc: string;
	readonly actions: readonly LinkToMocAction[];
	readonly expected: { readonly text: string; readonly kinds: readonly string[] };
}

const cases = vectors.cases as unknown as readonly VectorCase[];
const clock = { now: () => new Date("2026-12-31T10:00:00Z") };

describe("link-to-moc-hidden-heading.json", () => {
	it("has cases", () => {
		expect(cases.length).toBeGreaterThan(0);
	});

	for (const c of cases) {
		it(c.name, async () => {
			const vault = new FakeVaultFS();
			const path = c.actions[0]!.target_moc_path ?? c.actions[0]!.target_moc;
			await vault.create(path, c.moc);

			const kinds: string[] = [];
			for (const action of c.actions) kinds.push((await linkToMoc(action, { vault, clock })).kind);

			expect(kinds).toEqual(c.expected.kinds);
			expect(await vault.read(path)).toBe(c.expected.text);
		});
	}
});
