// @vitest-environment node
/**
 * The seed of the spec 009 guard walks (test/obsidian-live/guardWalkSeed.ts), proven without Obsidian.
 *
 * Why this file exists: the live suite (stale-write-guards.test.ts) only runs on the owner's macOS
 * host. Whether its seed is sound is decidable here: the set passes Hashi's validator, every
 * expectation is what Hashi's own guards see on the seeded notes, each walk-B edit trips exactly its
 * own guard, and the outcomes the live suite compares against (walks A, B, C and the re-run of walk
 * D) are what the real executor produces on `FakeVaultFS`. A seed that refused by itself would
 * make walk A fail on the host for a reason that has nothing to do with Obsidian.
 */
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

import obsidianConfig from "../../../vitest.obsidian-live.config";

import { EXPECTATIONS, expectationFor } from "../../../src/actions/guards/expectations";
import { locateMarkerLine } from "../../../src/actions/guards/locators";
import { markActionDropped, markActionFields } from "../../../src/executor/jsonAppliedWriter";
import type { Action, InstructionSet } from "../../../src/schema/types";
import { validate } from "../../../src/schema/validator";
import { DEFAULT_SETTINGS } from "../../../src/types/index";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS";
import { lastRunLog, makeHarness, runLogPaths, writeFiles, type RunResult } from "../../integration/stale-write-guards-harness";
import { DATA_JSON } from "../../obsidian-live/fixtures";
import {
	changeMissing,
	changePaths,
	classifyOutcome,
	GUARD_ALLOWED_TOP_LEVEL,
	GUARD_INBOX,
	GUARD_PEER,
	GUARD_SENTINELS,
	GUARD_SET,
	GUARDED_KINDS,
	guardWalkNotes,
	guardWalkSet,
	guardWalkSettings,
	guardWalkVault,
	WALK_A_NOTICE,
	WALK_A_OUTCOMES,
	WALK_B_EDITS,
	WALK_B_NOTICE,
	WALK_B_OUTCOMES,
	WALK_C_OUTCOMES,
	WALK_C_RENAME,
	WALK_D,
	WALK_D_RERUN_OUTCOMES,
	type WalkOutcome,
} from "../../obsidian-live/guardWalkSeed";

const PORTS = { bridge: 41234 };

function instructionSet(): InstructionSet {
	const outcome = validate(JSON.parse(JSON.stringify(guardWalkSet())));
	if (!outcome.ok) throw new Error(outcome.message);
	return outcome.data;
}

function actionOf(id: string): Action {
	const action = instructionSet().actions.find((a) => a.id === id);
	if (action === undefined) throw new Error(`the seeded set has no action ${id}`);
	return action;
}

/** The `key: value` lines of a seeded note's frontmatter (the seed uses plain scalars only). */
function frontmatterOf(content: string): Record<string, unknown> | undefined {
	const lines = content.split("\n");
	if (lines[0] !== "---") return undefined;
	const end = lines.indexOf("---", 1);
	if (end === -1) return undefined;
	const out: Record<string, unknown> = {};
	for (const line of lines.slice(1, end)) {
		const at = line.indexOf(":");
		if (at > 0) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
	}
	return out;
}

/** The seeded notes and set on `FakeVaultFS`, with `notes` replacing seeded content. */
async function seed(notes: Readonly<Record<string, string>> = {}): Promise<FakeVaultFS> {
	const vault = new FakeVaultFS();
	const files = { ...guardWalkNotes(), ...notes, [GUARD_SET]: JSON.stringify(guardWalkSet(), null, 2) + "\n" };
	await writeFiles(vault, files);
	for (const [path, content] of Object.entries(files)) {
		const fm = frontmatterOf(content);
		if (fm !== undefined) vault.seedFrontMatter(path, fm);
	}
	return vault;
}

/** What a user edit does to FakeVaultFS: the content, and the parsed frontmatter the fake keeps apart. */
async function userEdit(vault: FakeVaultFS, path: string, edit: (content: string) => string): Promise<void> {
	await vault.process(path, edit);
	const fm = frontmatterOf(await vault.read(path));
	if (fm !== undefined) vault.seedFrontMatter(path, fm);
}

const harnessFor = (vault: FakeVaultFS) => makeHarness(vault, { tomoInboxFolder: GUARD_INBOX });

function outcomesOf(result: RunResult): Record<string, WalkOutcome> {
	const out: Record<string, WalkOutcome> = {};
	for (const record of result.records) out[record.id] = classifyOutcome(record.outcome);
	return out;
}

async function everyRunLog(vault: FakeVaultFS): Promise<string> {
	const texts: string[] = [];
	for (const path of await runLogPaths(vault, GUARD_INBOX)) texts.push(await vault.read(path));
	return texts.join("\n");
}

const leaked = (text: string): string[] => GUARD_SENTINELS.filter((s) => text.includes(s));

/**
 * `changeMissing` for every action of `ids`, read from the fake vault. FakeVaultFS keeps frontmatter
 * apart from the content, so a frontmatter edit is checked on the parsed value instead.
 */
async function changesMissing(vault: FakeVaultFS, ids: readonly string[]): Promise<string[]> {
	const problems: string[] = [];
	for (const action of instructionSet().actions.filter((a) => ids.includes(a.id))) {
		if (action.action === "edit_frontmatter") {
			const fm = await vault.readFrontMatter(action.path);
			if (fm?.[action.property] !== action.value) problems.push(`${action.id}: ${action.property} is not set`);
			continue;
		}
		const contents = new Map<string, string | null>();
		for (const path of changePaths(action)) contents.set(path, (await vault.exists(path)) ? await vault.read(path) : null);
		const problem = changeMissing(action, (path) => contents.get(path) ?? null);
		if (problem !== null) problems.push(problem);
	}
	return problems;
}

describe("guard walk seed — the instruction set", () => {
	it("passes Hashi's schema validator as a schema_version 5 set with a .md peer in the inbox", () => {
		const set = instructionSet();
		expect(set.schema_version).toBe("5");
		expect(set.action_count).toBe(set.actions.length);
		expect(GUARD_SET.startsWith(`${GUARD_INBOX}/`)).toBe(true);
		expect(GUARD_SET.endsWith("_instructions.json")).toBe(true);
		expect(GUARD_PEER).toBe(GUARD_SET.replace(/\.json$/, ".md"));
		expect(typeof guardWalkNotes()[GUARD_PEER]).toBe("string");
	});

	it("has a peer heading with an open Applied checkbox for every action", () => {
		const peer = guardWalkNotes()[GUARD_PEER] ?? "";
		for (const action of instructionSet().actions) {
			expect(peer).toMatch(new RegExp(`^### ${action.id} [^\\n]*\\n- \\[ \\] Applied$`, "m"));
		}
	});

	it("covers all 7 guarded kinds, each with its guard field, plus unguarded actions with dependents", () => {
		const set = instructionSet();
		const guardFieldOf = (a: Action): string | null => {
			if (a.action === "insert_under_marker") return a.expected_absent_marker === undefined ? null : "expected_absent_marker";
			if (a.action === "edit_frontmatter") return a.expected_absent === true ? "expected_absent" : "expected";
			return expectationFor(a)?.field ?? null;
		};
		const guarded = new Map(set.actions.filter((a) => guardFieldOf(a) !== null).map((a) => [a.action, guardFieldOf(a)]));
		expect([...guarded.keys()].sort()).toEqual([...GUARDED_KINDS].sort());
		expect(Object.fromEntries(guarded)).toEqual({
			add_relationship: "expected_line",
			update_tracker: "expected_value",
			replace_section: "expected_section_sha256",
			replace_between_markers: "expected_block_sha256",
			delete_source: "expected_body_sha256",
			insert_under_marker: "expected_absent_marker",
			edit_frontmatter: "expected",
		});

		const kinds = set.actions.map((a) => a.action);
		expect(kinds).toContain("move_note");
		expect(kinds).toContain("link_to_moc");
		const dependents = set.actions.filter((a) => "depends_on" in a && (a.depends_on?.length ?? 0) > 0);
		expect(dependents.length).toBeGreaterThanOrEqual(3);
	});

	it("carries the expectation Hashi's own registry observes on the seeded notes (no hash is hardcoded)", () => {
		const notes = guardWalkNotes();
		let checked = 0;
		for (const action of instructionSet().actions) {
			const spec = expectationFor(action);
			if (spec === null) continue;
			const observed = spec.observe(notes[spec.path(action)] ?? "", action);
			expect(observed, `${action.id} ${action.action}`).not.toBeNull();
			if (observed === null) continue;
			expect(spec.expected(action), `${action.id} ${action.action}`).toBe(observed.value);
			expect(spec.holds(action, observed), `${action.id} ${action.action}`).toBe(true);
			checked++;
		}
		// add_relationship, update_tracker, replace_section, replace_between_markers and two delete_source.
		expect(checked).toBe(6);
		expect(Object.keys(EXPECTATIONS)).toHaveLength(5);
	});

	it("names an absent marker and a frontmatter value that the seeded notes agree with", () => {
		const notes = guardWalkNotes();
		for (const action of instructionSet().actions) {
			if (action.action === "insert_under_marker" && action.expected_absent_marker !== undefined) {
				expect(locateMarkerLine(notes[action.target_path] ?? "", action.expected_absent_marker)).toBeNull();
			}
			if (action.action === "edit_frontmatter") {
				expect(frontmatterOf(notes[action.path] ?? "")?.[action.property]).toBe(action.expected);
			}
		}
	});
});

describe("guard walk seed — loading under the live config", () => {
	it("vitest.obsidian-live.config.ts resolves `obsidian` to the unit-test mock (the guard registry imports src/util/paths)", () => {
		// Without it the live suite cannot even be collected: "Failed to resolve entry for package obsidian".
		const alias = (obsidianConfig.resolve?.alias ?? {}) as Record<string, string>;
		expect(alias["obsidian"]).toMatch(/test\/__mocks__\/obsidian\.ts$/);
		expect(existsSync(alias["obsidian"] ?? "")).toBe(true);
	});
});

describe("guard walk seed — the vault", () => {
	const files = guardWalkVault(PORTS);

	it("holds invented content only, under the allowed top-level folders", () => {
		for (const path of Object.keys(files)) {
			expect(GUARD_ALLOWED_TOP_LEVEL, path).toContain(path.split("/")[0]);
		}
		expect(JSON.stringify(files)).not.toMatch(/test\/Hashi|100 Inbox|\/Users\//);
	});

	it("configures Hashi for the walks and keeps deletions and link updates inside the temp vault", () => {
		const data = JSON.parse(String(files[DATA_JSON])) as Record<string, unknown>;
		expect(data).toMatchObject({
			tomoInboxFolder: GUARD_INBOX,
			executionMode: "confirm",
			runLogRetention: "always",
			hooksPolicy: "disabled",
			cleanupAfterFullApply: false,
			chosenInstanceName: null,
		});
		expect(data["ideBridgePort"]).toBe(PORTS.bridge);
		expect(guardWalkSettings(PORTS, { executionMode: "silent" }).executionMode).toBe("silent");
		expect(Object.keys(data).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());

		// "local": a deleted source goes to the vault's own .trash, never to the owner's system trash.
		expect(JSON.parse(String(files[".obsidian/app.json"]))).toMatchObject({ trashOption: "local", alwaysUpdateLinks: true });
	});

	it("has no note linking to the note walk C renames or to the file the set moves (no link rewrite can touch a guard)", () => {
		const notes = guardWalkNotes();
		const stem = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");
		const moved = instructionSet().actions.flatMap((a) => (a.action === "move_note" ? [stem(a.source)] : []));
		for (const [path, content] of Object.entries(notes)) {
			for (const target of [stem(WALK_C_RENAME.from), ...moved]) {
				expect(content.includes(`[[${target}`), `${path} links to ${target}`).toBe(false);
			}
		}
	});

	it("keeps every sentinel out of paths, markers, headings and field names (those may be logged)", () => {
		const structural = instructionSet()
			.actions.map((a) => {
				const copy: Record<string, unknown> = { ...a };
				for (const key of ["content", "line", "line_to_add", "value", "expected", "expected_line", "expected_value", "reason"]) delete copy[key];
				return JSON.stringify(copy);
			})
			.join("\n");
		expect(leaked(structural)).toEqual([]);
		expect(GUARD_SENTINELS.length).toBeGreaterThan(10);
		const everything = JSON.stringify(guardWalkNotes()) + JSON.stringify(guardWalkSet()) + WALK_B_EDITS.map((e) => e.userTexts.join("\n")).join("\n") + WALK_D.changedAgain.userTexts.join("\n");
		for (const sentinel of GUARD_SENTINELS) expect(everything, sentinel).toContain(sentinel);
	});
});

describe("guard walk seed — the walks on FakeVaultFS (real validator, executor, guards, run log)", () => {
	it("walk A: without an edit every action applies and nothing is refused", async () => {
		const vault = await seed();
		const harness = harnessFor(vault);

		const result = await harness.run(GUARD_SET);

		expect(result.validationFailures).toEqual([]);
		expect(outcomesOf(result)).toEqual(WALK_A_OUTCOMES);
		expect(Object.values(WALK_A_OUTCOMES).every((o) => o === "applied")).toBe(true);
		expect(await changesMissing(vault, Object.keys(WALK_A_OUTCOMES))).toEqual([]);
		const log = await lastRunLog(vault, GUARD_INBOX);
		expect(log).toContain("\nrefused: 0\n");
		expect(leaked(log)).toEqual([]);
		expect(harness.notices.map((n) => n.text)).toEqual([WALK_A_NOTICE]);
	});

	it("changeMissing names every action of an untouched vault, and knows the kinds of the seeded set", async () => {
		const vault = await seed();
		const ids = instructionSet().actions.map((a) => a.id);
		const problems = await changesMissing(vault, ids);
		expect(problems).toHaveLength(ids.length);
		expect(problems.join("\n")).not.toContain("no check for");
		expect(changeMissing({ id: "I99", action: "skip", source_path: null }, () => null)).toBe("I99: no check for skip");
	});

	it("walk B edits: one per guarded kind, each changing its note and naming the text the user typed", () => {
		expect(WALK_B_EDITS.map((e) => e.kind).sort()).toEqual([...GUARDED_KINDS].sort());
		const notes = guardWalkNotes();
		for (const edit of WALK_B_EDITS) {
			const action = actionOf(edit.actionId);
			expect(action.action, edit.actionId).toBe(edit.kind);
			const before = notes[edit.path] ?? "";
			const after = edit.edit(before);
			expect(after, edit.actionId).not.toBe(before);
			expect(edit.userTexts.length, edit.actionId).toBeGreaterThan(0);
			for (const text of edit.userTexts) {
				expect(after, edit.actionId).toContain(text);
				expect(before, edit.actionId).not.toContain(text);
				expect(GUARD_SENTINELS).toContain(text);
			}
		}
	});

	it.each(WALK_B_EDITS.map((e) => [e.kind, e] as const))("walk B: the %s edit alone makes exactly its own action refuse", async (_kind, edit) => {
		const vault = await seed();
		await userEdit(vault, edit.path, edit.edit);
		const edited = await vault.read(edit.path);

		const result = await harnessFor(vault).run(GUARD_SET);

		const refused = result.records.filter((r) => classifyOutcome(r.outcome) === "refused");
		expect(refused.map((r) => r.id)).toEqual([edit.actionId]);
		const outcome = refused[0]?.outcome;
		expect(outcome).toMatchObject({ kind: "failed", refusal: { field: edit.field, path: edit.path } });
		expect(await vault.read(edit.path)).toBe(edited);
		expect(result.records.filter((r) => classifyOutcome(r.outcome) === "failed")).toEqual([]);
	});

	async function walkB(): Promise<{ vault: FakeVaultFS; harness: ReturnType<typeof makeHarness>; edited: Record<string, string>; result: RunResult }> {
		const vault = await seed();
		const edited: Record<string, string> = {};
		for (const edit of WALK_B_EDITS) {
			await userEdit(vault, edit.path, edit.edit);
			edited[edit.path] = await vault.read(edit.path);
		}
		const harness = harnessFor(vault);
		const result = await harness.run(GUARD_SET);
		return { vault, harness, edited, result };
	}

	it("walk B: all seven edits refuse their actions, the user's text stays, the rest applies, nothing leaks", async () => {
		const { vault, harness, edited, result } = await walkB();

		expect(outcomesOf(result)).toEqual(WALK_B_OUTCOMES);
		expect(Object.values(WALK_B_OUTCOMES).filter((o) => o === "refused")).toHaveLength(7);
		expect(await changesMissing(vault, ["I01", "I02"])).toEqual([]);
		for (const [path, content] of Object.entries(edited)) expect(await vault.read(path), path).toBe(content);

		const log = await lastRunLog(vault, GUARD_INBOX);
		expect(log).toContain("\nrefused: 7\n");
		expect(leaked(log)).toEqual([]);
		expect(harness.notices.map((n) => n.text)).toEqual([WALK_B_NOTICE]);
	});

	it("walk C: the renamed target is a plain failure, its dependent waits, and the old path stays empty", async () => {
		const vault = await seed();
		await vault.rename(WALK_C_RENAME.from, WALK_C_RENAME.to);
		const renamed = await vault.read(WALK_C_RENAME.to);

		const result = await harnessFor(vault).run(GUARD_SET);

		expect(outcomesOf(result)).toEqual(WALK_C_OUTCOMES);
		expect(WALK_C_OUTCOMES[WALK_C_RENAME.actionId]).toBe("failed");
		for (const id of WALK_C_RENAME.dependents) expect(WALK_C_OUTCOMES[id]).toBe("skipped-dependency");
		expect(Object.values(WALK_C_OUTCOMES)).not.toContain("refused");
		expect(await vault.exists(WALK_C_RENAME.from)).toBe(false);
		expect(await vault.read(WALK_C_RENAME.to)).toBe(renamed);
		expect(await lastRunLog(vault, GUARD_INBOX)).toContain("\nrefused: 0\n");
	});

	it("walk D names cards the walk-B run really refused, with the decision the Fixer offers for each", () => {
		const offers = (id: string): "apply-and-drop" | "drop-only" => (expectationFor(actionOf(id)) === null ? "drop-only" : "apply-and-drop");
		const picked = [WALK_D.applyAnyway, WALK_D.changedAgain.actionId, WALK_D.drop, ...WALK_D.dropOnly];
		expect(new Set(picked).size).toBe(picked.length);
		for (const id of picked) expect(WALK_B_OUTCOMES[id], id).toBe("refused");
		for (const id of [WALK_D.applyAnyway, WALK_D.changedAgain.actionId, WALK_D.drop]) expect(offers(id), id).toBe("apply-and-drop");
		for (const id of WALK_D.dropOnly) expect(offers(id), id).toBe("drop-only");
		expect(WALK_D.dropOnly.map((id) => actionOf(id).action).sort()).toEqual(["edit_frontmatter", "insert_under_marker"]);
		expect(WALK_D.changedAgain.path).toBe(expectationFor(actionOf(WALK_D.changedAgain.actionId))?.path(actionOf(WALK_D.changedAgain.actionId)));
		for (const id of WALK_D.dropDependents) expect(actionOf(id)).toMatchObject({ depends_on: [WALK_D.drop] });
	});

	it("walk D: Apply anyway writes one change, the dropped change and its dependent stay out, nothing is entered twice", async () => {
		const { vault, harness, edited } = await walkB();
		const set = (): Promise<InstructionSet> => vault.readJSON<InstructionSet>(GUARD_SET);

		// Apply anyway, as the Fixer does it: the text shown becomes the expectation, then that one action runs.
		const apply = actionOf(WALK_D.applyAnyway);
		const spec = expectationFor(apply);
		if (spec === null) throw new Error("the Apply anyway action is not guarded");
		const shown = spec.observe(await vault.read(spec.path(apply)), apply);
		if (shown === null) throw new Error("nothing to show");
		await markActionFields(vault, GUARD_SET, apply.id, spec.patch(shown));
		expect(await harness.executor.executeAction(GUARD_SET, apply.id)).toEqual({ kind: "applied" });
		for (const [path, content] of Object.entries(edited)) {
			if (path === spec.path(apply)) expect(await vault.read(path)).toContain(WALK_D.applied.text);
			else expect(await vault.read(path), path).toBe(content);
		}

		// The note changes again; Drop.
		await userEdit(vault, WALK_D.changedAgain.path, WALK_D.changedAgain.edit);
		expect(await markActionDropped(vault, GUARD_SET, WALK_D.drop)).toBe(true);

		harness.hookRun.mockClear();
		const rerun = await harness.run(GUARD_SET);

		expect(outcomesOf(rerun)).toEqual(WALK_D_RERUN_OUTCOMES);
		expect(Object.keys(WALK_D_RERUN_OUTCOMES)).not.toContain(WALK_D.drop);
		expect(Object.keys(WALK_D_RERUN_OUTCOMES)).not.toContain(WALK_D.applyAnyway);
		for (const id of WALK_D.dropDependents) expect(WALK_D_RERUN_OUTCOMES[id]).toBe("skipped-dependency");
		expect(harness.attemptedIds()).not.toContain(WALK_D.drop);

		const count = (text: string, part: string): number => text.split(part).length - 1;
		for (const once of WALK_D.enteredOnce) expect(count(await vault.read(once.path), once.text), once.path).toBe(1);
		expect((await set()).actions.find((a) => a.id === WALK_D.drop)).toMatchObject({ dropped: true });
		expect(leaked(await everyRunLog(vault))).toEqual([]);
	});
});
