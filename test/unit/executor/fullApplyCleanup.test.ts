/**
 * #146 — opt-in cleanup after a fully successful apply (ADR-018 §4).
 *
 * Covers the per-set cleanup primitive in isolation; the executor gate
 * (setting + 100%-success check) is covered in InstructionExecutor.test.ts.
 */

import { describe, expect, it, vi } from "vitest";

import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import {
	cleanupFullyAppliedSet,
	withheldDeletionSources,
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
/** The sources named by a `delete_source` that is not applied (spec 009 F4-AC6). */
const withheld = (...paths: string[]): ReadonlySet<string> => new Set(paths);
const NONE = withheld();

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

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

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
			stopped: false,
		});
	});

	it("warns and continues when a source path is already gone", async () => {
		const vault = new FakeVaultFS();
		await vault.create(PROPOSAL, "p");
		await seedSet(vault, [{ path: SUGGESTIONS }, { path: PROPOSAL }]);

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

		expect(report.trashed).toEqual([PROPOSAL, MD_PATH, JSON_PATH]);
		expect(report.warnings).toEqual([`source already gone: ${SUGGESTIONS}`]);
		expect(await vault.exists(JSON_PATH)).toBe(false);
	});

	it("skips a source in the vault's config folder when the user renamed it", async () => {
		const vault = new FakeVaultFS();
		const inConfig = "inbox/.config-vault/app.json";
		await vault.create(inConfig, "{}");
		await seedSet(vault, [{ path: inConfig }]);

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE, "inbox/.config-vault");

		expect(report.warnings).toEqual([`unsafe source path skipped: ${inConfig}`]);
		expect(await vault.exists(inConfig)).toBe(true);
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

		// Named by a withheld deletion or not: the safety checks come first.
		const kept = withheld("../outside.md", ".obsidian/app.json", MD_PATH);
		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, kept);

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

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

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

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, "/inbox/", NONE);

		expect(report.trashed).toEqual([SUGGESTIONS, MD_PATH, JSON_PATH]);
		expect(report.warnings).toEqual([]);
	});

	it("trashes nothing when the .md peer is missing", async () => {
		const vault = new FakeVaultFS();
		await vault.create(JSON_PATH, "{}");
		const trash = vi.spyOn(vault, "trash");

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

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

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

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

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

		expect(report).toEqual({ fileId: JSON_PATH, trashed: [MD_PATH, JSON_PATH], warnings: [], stopped: false });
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

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

		expect(report.trashed).toEqual([SUGGESTIONS, MD_PATH, JSON_PATH]);
		expect(report.warnings).toEqual([]);
	});

	it("keeps the instructions doc when trashing a source throws", async () => {
		const vault = new FakeVaultFS();
		await vault.create(SUGGESTIONS, "s");
		await seedSet(vault, [{ path: SUGGESTIONS }]);
		vi.spyOn(vault, "trash").mockRejectedValueOnce(new Error("EACCES"));

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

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

		const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

		expect(report.trashed).toEqual([]);
		expect(report.warnings).toEqual([`trash failed: ${MD_PATH}: busy — instructions doc kept`]);
		expect(await vault.exists(JSON_PATH)).toBe(true);
	});

	// `stopped` is what the run-end Notice reports. A warning alone says
	// nothing: a clean-up that removed the set may still have left a source.
	describe("says whether it stopped before the set was removed", () => {
		it("did not stop when sources were kept, already gone, unsafe or outside the inbox", async () => {
			const vault = new FakeVaultFS();
			await vault.create(PROPOSAL, "p");
			await vault.create("Notes/Filed.md", "filed");
			await seedSet(vault, [
				{ path: PROPOSAL },
				{ path: SUGGESTIONS },
				{ path: "../outside.md" },
				{ path: "Notes/Filed.md" },
			]);

			const report = await cleanupFullyAppliedSet(
				vault, JSON_PATH, clock, HOOKS_DIR, INBOX, withheld(PROPOSAL),
			);

			expect(report.warnings).toEqual([
				`source kept: deletion not applied: ${PROPOSAL}`,
				`source already gone: ${SUGGESTIONS}`,
				"unsafe source path skipped: ../outside.md",
				"source outside the inbox skipped: Notes/Filed.md",
			]);
			expect(report.trashed).toEqual([MD_PATH, JSON_PATH]);
			expect(report.stopped).toBe(false);
		});

		it("stopped when the .md peer is missing", async () => {
			const vault = new FakeVaultFS();
			await vault.create(JSON_PATH, "{}");

			const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

			expect(report.stopped).toBe(true);
		});

		it("stopped when the .md peer has no tomo.sources", async () => {
			const vault = new FakeVaultFS();
			await vault.create(JSON_PATH, "{}");
			await vault.create(MD_PATH, "# Instructions");
			vault.seedFrontMatter(MD_PATH, { tomo: { doc_type: "instructions" } });

			const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

			expect(report.stopped).toBe(true);
		});

		it.each([
			["a source", 1],
			["the .md", 2],
			["the .json", 3],
		])("stopped when trashing %s throws", async (_what, failingCall) => {
			const vault = new FakeVaultFS();
			await vault.create(SUGGESTIONS, "s");
			await seedSet(vault, [{ path: SUGGESTIONS }]);
			const realTrash = vault.trash.bind(vault);
			let call = 0;
			vi.spyOn(vault, "trash").mockImplementation(async (path) => {
				call += 1;
				if (call === failingCall) throw new Error("EACCES");
				await realTrash(path);
			});

			const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

			expect(report.trashed).toHaveLength(failingCall - 1);
			expect(report.warnings).toHaveLength(1);
			expect(report.warnings[0]).toContain("trash failed: ");
			expect(report.stopped).toBe(true);
			expect(await vault.exists(JSON_PATH)).toBe(true);
		});

		it("stopped when the clean-up aborts on an unexpected error", async () => {
			const vault = new FakeVaultFS();
			await seedSet(vault, []);
			vi.spyOn(vault, "processFrontMatter").mockRejectedValue(new Error("disk"));

			const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

			expect(report.trashed).toEqual([]);
			expect(report.warnings).toEqual(["cleanup aborted: disk"]);
			expect(report.stopped).toBe(true);
		});
	});

	// Spec 009 F4-AC6: a set counts as fully handled although one deletion was
	// dropped, refused earlier or withheld. Its source is not ours to remove;
	// every other source goes as before.
	describe("keeps the sources of deletions that are not applied (spec 009 F4-AC6)", () => {
		it("keeps a withheld deletion's source and trashes the others", async () => {
			const vault = new FakeVaultFS();
			await vault.create(SUGGESTIONS, "s");
			await vault.create(PROPOSAL, "secret body of the kept note");
			await seedSet(vault, [{ path: SUGGESTIONS }, { path: PROPOSAL }]);
			const order: string[] = [];
			const realTrash = vault.trash.bind(vault);
			vi.spyOn(vault, "trash").mockImplementation(async (path) => {
				order.push(path);
				await realTrash(path);
			});

			const report = await cleanupFullyAppliedSet(
				vault, JSON_PATH, clock, HOOKS_DIR, INBOX, withheld(PROPOSAL),
			);

			expect(await vault.read(PROPOSAL)).toBe("secret body of the kept note");
			expect(order).toEqual([SUGGESTIONS, MD_PATH, JSON_PATH]);
			expect(report.trashed).toEqual([SUGGESTIONS, MD_PATH, JSON_PATH]);
			// Path only: neither the note text nor anything else from the set.
			expect(report.warnings).toEqual([`source kept: deletion not applied: ${PROPOSAL}`]);
		});

		it("trashes a source no deletion names: the suggestions doc must not outlive the set", async () => {
			const vault = new FakeVaultFS();
			await vault.create(SUGGESTIONS, "s");
			await seedSet(vault, [{ path: SUGGESTIONS }]);

			const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, NONE);

			expect(report).toEqual({
				fileId: JSON_PATH,
				trashed: [SUGGESTIONS, MD_PATH, JSON_PATH],
				warnings: [],
				stopped: false,
			});
		});

		it("keeps every withheld source and still removes the set", async () => {
			const vault = new FakeVaultFS();
			await vault.create(SUGGESTIONS, "s");
			await vault.create(PROPOSAL, "p");
			await seedSet(vault, [{ path: SUGGESTIONS }, { path: PROPOSAL }]);

			const report = await cleanupFullyAppliedSet(
				vault, JSON_PATH, clock, HOOKS_DIR, INBOX, withheld(SUGGESTIONS, PROPOSAL),
			);

			expect(await vault.exists(SUGGESTIONS)).toBe(true);
			expect(await vault.exists(PROPOSAL)).toBe(true);
			expect(report.trashed).toEqual([MD_PATH, JSON_PATH]);
			expect(report.warnings).toEqual([
				`source kept: deletion not applied: ${SUGGESTIONS}`,
				`source kept: deletion not applied: ${PROPOSAL}`,
			]);
		});

		it("compares normalized paths and warns once for a source listed twice", async () => {
			const vault = new FakeVaultFS();
			await vault.create(SUGGESTIONS, "s");
			await vault.create(PROPOSAL, "p");
			const backslashed = SUGGESTIONS.replace("/", "\\");
			await seedSet(vault, [{ path: backslashed }, { path: backslashed }, { path: PROPOSAL }]);

			const report = await cleanupFullyAppliedSet(
				vault, JSON_PATH, clock, HOOKS_DIR, INBOX, withheld(SUGGESTIONS),
			);

			expect(await vault.exists(SUGGESTIONS)).toBe(true);
			expect(report.trashed).toEqual([PROPOSAL, MD_PATH, JSON_PATH]);
			expect(report.warnings).toEqual([`source kept: deletion not applied: ${SUGGESTIONS}`]);
		});

		it("reports an outside-inbox source as skipped, not as kept, when a withheld deletion names it", async () => {
			const vault = new FakeVaultFS();
			const filed = "Notes/Filed note.md";
			await vault.create(filed, "body");
			await seedSet(vault, [{ path: filed }]);

			const report = await cleanupFullyAppliedSet(vault, JSON_PATH, clock, HOOKS_DIR, INBOX, withheld(filed));

			expect(await vault.exists(filed)).toBe(true);
			expect(report.warnings).toEqual([`source outside the inbox skipped: ${filed}`]);
		});
	});
});

describe("withheldDeletionSources", () => {
	const del = (id: string, source_path: string, extra: Record<string, unknown> = {}): Action =>
		({ action: "delete_source", id, source_path, reason: "r", ...extra }) as Action;

	it("names deletions neither applied on disk nor completed this run, and no others", () => {
		const actions: Action[] = [
			del("D01", "inbox/on-disk.md", { applied: true }),
			del("D02", "inbox/this-run.md"),
			del("D03", "inbox/pending.md"),
			del("D04", "inbox/dropped.md", { dropped: true }),
			{ action: "move_note", id: "I01", source: "inbox/moved.md", destination: "notes/moved.md" } as unknown as Action,
		];

		expect(withheldDeletionSources(actions, ["D02"])).toEqual(
			new Set(["inbox/pending.md", "inbox/dropped.md"]),
		);
	});

	it("is empty when every deletion is applied or completed, and when the set has none", () => {
		const actions = [del("D01", "inbox/a.md", { applied: true }), del("D02", "inbox/b.md")];

		expect(withheldDeletionSources(actions, ["D02"])).toEqual(new Set());
		expect(withheldDeletionSources([], undefined)).toEqual(new Set());
	});

	it("names every pending deletion when nothing completed this run", () => {
		expect(withheldDeletionSources([del("D01", "inbox/a.md")], undefined)).toEqual(new Set(["inbox/a.md"]));
	});

	it("normalizes the path and leaves out one that escapes the vault", () => {
		const actions = [del("D01", "inbox\\a.md"), del("D02", "../outside.md"), del("D03", "")];

		expect(withheldDeletionSources(actions, [])).toEqual(new Set(["inbox/a.md"]));
	});
});
