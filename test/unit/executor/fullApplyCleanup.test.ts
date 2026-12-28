/**
 * #146 — opt-in cleanup after a fully successful apply (ADR-018 §4).
 *
 * Covers the per-set cleanup primitive in isolation; the executor gate
 * (setting + 100%-success check) is covered in InstructionExecutor.test.ts.
 */

import { describe, expect, it, vi } from "vitest";

import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import {
	appliedDeletionSources,
	cleanupFullyAppliedSet,
} from "../../../src/executor/fullApplyCleanup.js";
import type { Action } from "../../../src/schema/types.js";

const JSON_PATH = "inbox/2026-10-23_instructions.json";
const MD_PATH = "inbox/2026-10-23_instructions.md";
const SUGGESTIONS = "inbox/2026-10-23_suggestions.md";
const PROPOSAL = "inbox/2026-10-23_moc-proposal.md";
const NOW = new Date("2026-10-23T12:00:00.000Z");
const clock = { now: () => NOW };
const HOOKS_DIR = ".tomo-hashi/hooks";
const INBOX = "inbox";
/** The sources an applied `delete_source` names (spec 009 F4-AC6). */
const allow = (...paths: string[]): ReadonlySet<string> => new Set(paths);
const BOTH = allow(SUGGESTIONS, PROPOSAL);

async function seedSet(
	vault: FakeVaultFS,
	sources: unknown[],
	extraFm: Record<string, unknown> = {},
): Promise<void> {
	await vault.create(JSON_PATH, "{}");
	await vault.create(MD_PATH, "# Instructions");
	vault.seedFrontMatter(MD_PATH, {
		...extraFm,
		tomo: { doc_type: "instructions", state: "pending-apply", run_id: "r1", sources },
	});
}

describe("cleanupFullyAppliedSet", () => {
	it("flips tomo.state by merge, then trashes sources before the .md and the .json", async () => {
		const vault = new FakeVaultFS();
		await vault.create(SUGGESTIONS, "s");
		await vault.create(PROPOSAL, "p");
		await seedSet(vault, [{ path: SUGGESTIONS, checksum: "abc" }, { path: PROPOSAL }], {
			tags: ["MiYo-Tomo/instructions"],
		});

		const flips: Record<string, unknown>[] = [];
		const order: string[] = [];
		const realProcessFm = vault.processFrontMatter.bind(vault);
		vi.spyOn(vault, "processFrontMatter").mockImplementation(async (path, fn) => {
			await realProcessFm(path, (fm) => {
				fn(fm);
				flips.push(structuredClone(fm));
			});
		});
		const realTrash = vault.trash.bind(vault);
		vi.spyOn(vault, "trash").mockImplementation(async (path) => {
			order.push(path);
			await realTrash(path);
		});

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, BOTH);

		expect(flips).toEqual([
			{
				tags: ["MiYo-Tomo/instructions"],
				tomo: {
					doc_type: "instructions",
					state: "applied",
					run_id: "r1",
					sources: [{ path: SUGGESTIONS, checksum: "abc" }, { path: PROPOSAL }],
					updated_at: NOW.toISOString(),
				},
			},
		]);
		expect(order).toEqual([SUGGESTIONS, PROPOSAL, MD_PATH, JSON_PATH]);
		expect(report).toEqual({
			fileId: JSON_PATH,
			trashed: [SUGGESTIONS, PROPOSAL, MD_PATH, JSON_PATH],
			warnings: [],
		});
	});

	it("warns and continues when a source path is already gone", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PROPOSAL, "p");
		await seedSet(vault, [{ path: SUGGESTIONS }, { path: PROPOSAL }]);

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, BOTH);

		expect(report.trashed).toEqual([PROPOSAL, MD_PATH, JSON_PATH]);
		expect(report.warnings).toEqual([`source already gone: ${SUGGESTIONS}`]);
		expect(await vault.exists(JSON_PATH)).toBe(false);
	});

	it("skips unsafe, denied, duplicate and self-referencing source paths", async () => {
		const vault = new FakeVaultFS();
		await vault.create(SUGGESTIONS, "s");
		await vault.create(".obsidian/app.json", "{}");
		await seedSet(vault, [
			{ path: "../outside.md" },
			{ path: ".obsidian/app.json" },
			{ path: SUGGESTIONS },
			{ path: SUGGESTIONS },
			{ path: MD_PATH },
			{ checksum: "no-path" },
		]);

		// Named by an applied deletion or not: the safety checks come first.
		const allowed = allow("../outside.md", ".obsidian/app.json", SUGGESTIONS, MD_PATH);
		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, allowed);

		expect(report.trashed).toEqual([SUGGESTIONS, MD_PATH, JSON_PATH]);
		expect(report.warnings).toEqual([
			"unsafe source path skipped: ../outside.md",
			"unsafe source path skipped: .obsidian/app.json",
		]);
		expect(await vault.exists(".obsidian/app.json")).toBe(true);
	});

	// Tomo handoff 2026-12-21 (Ask 2.1): an amend set targets a filed note
	// outside the inbox. Even if it were listed as a source, it must survive.
	it("skips a source outside the inbox folder and still cleans up the set", async () => {
		const vault = new FakeVaultFS();
		const filed = "Notes/Filed note.md";
		const lookalike = "inbox-archive/old.md";
		await vault.create(SUGGESTIONS, "s");
		await vault.create(filed, "body");
		await vault.create(lookalike, "old");
		await seedSet(vault, [{ path: filed }, { path: lookalike }, { path: SUGGESTIONS }]);

		const allowed = allow(filed, lookalike, SUGGESTIONS);
		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, allowed);

		expect(report.trashed).toEqual([SUGGESTIONS, MD_PATH, JSON_PATH]);
		expect(report.warnings).toEqual([
			`source outside the inbox skipped: ${filed}`,
			`source outside the inbox skipped: ${lookalike}`,
		]);
		expect(await vault.exists(filed)).toBe(true);
		expect(await vault.exists(lookalike)).toBe(true);
	});

	it("accepts an inbox folder setting with surrounding slashes", async () => {
		const vault = new FakeVaultFS();
		await vault.create(SUGGESTIONS, "s");
		await seedSet(vault, [{ path: SUGGESTIONS }]);

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, "/inbox/", BOTH);

		expect(report.trashed).toEqual([SUGGESTIONS, MD_PATH, JSON_PATH]);
		expect(report.warnings).toEqual([]);
	});

	it("trashes nothing when the .md peer is missing", async () => {
		const vault = new FakeVaultFS();
		await vault.create(JSON_PATH, "{}");
		const trash = vi.spyOn(vault, "trash");

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, BOTH);

		expect(trash).not.toHaveBeenCalled();
		expect(report.trashed).toEqual([]);
		expect(report.warnings).toEqual([`no cleanup: instructions doc missing: ${MD_PATH}`]);
	});

	it("trashes nothing and leaves the frontmatter untouched when the .md peer has no tomo.sources", async () => {
		const vault = new FakeVaultFS();
		await vault.create(JSON_PATH, "{}");
		await vault.create(MD_PATH, "# Instructions");
		vault.seedFrontMatter(MD_PATH, { tomo: { doc_type: "instructions" } });
		const trash = vi.spyOn(vault, "trash");

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, BOTH);

		expect(trash).not.toHaveBeenCalled();
		expect(await vault.readFrontMatter(MD_PATH)).toEqual({ tomo: { doc_type: "instructions" } });
		expect(report.warnings).toEqual([`no cleanup: no tomo.sources on ${MD_PATH}`]);
	});

	// #212: a /note set has no upstream docs, so Tomo stamps `sources: []`
	// (miyo-tomo#302). An empty list is not a missing one: the set itself is
	// cleaned up. Only the absent key keeps it (test above).
	it("cleans up the set itself when tomo.sources is an empty list", async () => {
		const vault = new FakeVaultFS();
		await seedSet(vault, []);

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, BOTH);

		expect(report).toEqual({ fileId: JSON_PATH, trashed: [MD_PATH, JSON_PATH], warnings: [] });
		expect(await vault.exists(MD_PATH)).toBe(false);
		expect(await vault.exists(JSON_PATH)).toBe(false);
	});

	// Real-vault regression (#146 QA): the peer-checkbox ticks rewrite the .md
	// right before cleanup, so Obsidian's metadataCache is mid-rebuild and
	// readFrontMatter returns undefined. Sources must come from the file itself.
	it("reads tomo.sources from the file, not the (possibly stale) metadata cache", async () => {
		const vault = new FakeVaultFS();
		await vault.create(SUGGESTIONS, "s");
		await seedSet(vault, [{ path: SUGGESTIONS }]);
		vi.spyOn(vault, "readFrontMatter").mockResolvedValue(undefined);

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, BOTH);

		expect(report.trashed).toEqual([SUGGESTIONS, MD_PATH, JSON_PATH]);
		expect(report.warnings).toEqual([]);
	});

	it("keeps the instructions doc when trashing a source throws", async () => {
		const vault = new FakeVaultFS();
		await vault.create(SUGGESTIONS, "s");
		await seedSet(vault, [{ path: SUGGESTIONS }]);
		vi.spyOn(vault, "trash").mockRejectedValueOnce(new Error("EACCES"));

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, BOTH);

		expect(report.trashed).toEqual([]);
		expect(report.warnings).toEqual([
			`trash failed: ${SUGGESTIONS}: EACCES — instructions doc kept`,
		]);
		expect(await vault.exists(MD_PATH)).toBe(true);
		expect(await vault.exists(JSON_PATH)).toBe(true);
	});

	it("keeps the .json when trashing the .md throws", async () => {
		const vault = new FakeVaultFS();
		await seedSet(vault, []);
		vi.spyOn(vault, "trash").mockRejectedValueOnce(new Error("busy"));

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, BOTH);

		expect(report.trashed).toEqual([]);
		expect(report.warnings).toEqual([`trash failed: ${MD_PATH}: busy — instructions doc kept`]);
		expect(await vault.exists(JSON_PATH)).toBe(true);
	});

	// Spec 009 F4-AC6: a set counts as fully handled although one deletion was
	// dropped, refused earlier or withheld. Its source is not ours to remove.
	describe("only sources of applied deletions (spec 009 F4-AC6)", () => {
		it("keeps a source no applied deletion names and trashes the others", async () => {
			const vault = new FakeVaultFS();
			await vault.create(SUGGESTIONS, "secret body of the kept note");
			await vault.create(PROPOSAL, "p");
			await seedSet(vault, [{ path: SUGGESTIONS }, { path: PROPOSAL }]);
			const order: string[] = [];
			const realTrash = vault.trash.bind(vault);
			vi.spyOn(vault, "trash").mockImplementation(async (path) => {
				order.push(path);
				await realTrash(path);
			});

			const report = await cleanupFullyAppliedSet(
				vault, JSON_PATH, clock, HOOKS_DIR, INBOX, allow(PROPOSAL),
			);

			expect(await vault.read(SUGGESTIONS)).toBe("secret body of the kept note");
			expect(order).toEqual([PROPOSAL, MD_PATH, JSON_PATH]);
			expect(report.trashed).toEqual([PROPOSAL, MD_PATH, JSON_PATH]);
			// Path only: neither the note text nor anything else from the set.
			expect(report.warnings).toEqual([`source kept: no applied deletion: ${SUGGESTIONS}`]);
		});

		it("keeps every source when no deletion was applied, and still removes the set", async () => {
			const vault = new FakeVaultFS();
			await vault.create(SUGGESTIONS, "s");
			await vault.create(PROPOSAL, "p");
			await seedSet(vault, [{ path: SUGGESTIONS }, { path: PROPOSAL }]);

			const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, allow());

			expect(await vault.exists(SUGGESTIONS)).toBe(true);
			expect(await vault.exists(PROPOSAL)).toBe(true);
			expect(report.trashed).toEqual([MD_PATH, JSON_PATH]);
			expect(report.warnings).toEqual([
				`source kept: no applied deletion: ${SUGGESTIONS}`,
				`source kept: no applied deletion: ${PROPOSAL}`,
			]);
		});

		it("compares normalized paths and warns once for a source listed twice", async () => {
			const vault = new FakeVaultFS();
			await vault.create(SUGGESTIONS, "s");
			await vault.create(PROPOSAL, "p");
			const backslashed = SUGGESTIONS.replace("/", "\\");
			await seedSet(vault, [{ path: backslashed }, { path: PROPOSAL }, { path: PROPOSAL }]);

			const report = await cleanupFullyAppliedSet(
				vault, JSON_PATH, clock, HOOKS_DIR, INBOX, allow(SUGGESTIONS),
			);

			expect(report.trashed).toEqual([SUGGESTIONS, MD_PATH, JSON_PATH]);
			expect(report.warnings).toEqual([`source kept: no applied deletion: ${PROPOSAL}`]);
		});

		it("never treats an outside-inbox source as removable because a deletion names it", async () => {
			const vault = new FakeVaultFS();
			const filed = "Notes/Filed note.md";
			await vault.create(filed, "body");
			await seedSet(vault, [{ path: filed }]);

			const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, allow(filed));

			expect(await vault.exists(filed)).toBe(true);
			expect(report.warnings).toEqual([`source outside the inbox skipped: ${filed}`]);
		});
	});
});

describe("appliedDeletionSources", () => {
	const del = (id: string, source_path: string, extra: Record<string, unknown> = {}): Action =>
		({ action: "delete_source", id, source_path, reason: "r", ...extra }) as Action;

	it("names deletions applied on disk or completed this run, and no others", () => {
		const actions: Action[] = [
			del("D01", "inbox/on-disk.md", { applied: true }),
			del("D02", "inbox/this-run.md"),
			del("D03", "inbox/pending.md"),
			del("D04", "inbox/dropped.md", { dropped: true }),
			{ action: "move_note", id: "I01", source: "inbox/moved.md", destination: "notes/moved.md", applied: true } as unknown as Action,
		];

		expect(appliedDeletionSources(actions, ["D02", "I01"])).toEqual(
			new Set(["inbox/on-disk.md", "inbox/this-run.md"]),
		);
	});

	it("is empty when nothing completed and nothing is applied", () => {
		expect(appliedDeletionSources([del("D01", "inbox/a.md")], undefined)).toEqual(new Set());
	});

	it("normalizes the path and leaves out one that escapes the vault", () => {
		const actions = [
			del("D01", "inbox\\a.md", { applied: true }),
			del("D02", "../outside.md", { applied: true }),
			del("D03", "", { applied: true }),
		];

		expect(appliedDeletionSources(actions, [])).toEqual(new Set(["inbox/a.md"]));
	});
});
