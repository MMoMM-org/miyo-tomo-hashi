/**
 * Spec 009 T5.1 — a refusal of every guarded kind, from the real executor to
 * everything that reports it.
 *
 * One schema_version 5 set holds one action per guard field; every note was
 * changed since Tomo read it, so each action is refused. The test then looks
 * at every place a refusal is reported outside the Instruction Fixer — the
 * notice, the console, the summary and progress views, the status bar and the
 * run log (of the whole run, and of an Apply anyway single-action run) — and
 * asserts that none of them holds an expected, observed or proposed value or
 * any note text: note, kind and field only (F6-AC7). Every value and every
 * note in the fixture carries the marker `ZZ`, which no path, kind or field
 * name does.
 *
 * It also pins when the notice is sticky: a silent run has no modal, so its
 * refusals must not vanish with a timed notice.
 *
 * [ref: PRD/F6-AC1, F6-AC7; SDD/System-Wide Patterns, Privacy]
 */

import "obsidian";
import type { Plugin } from "obsidian";
import { afterEach, describe, expect, it, vi } from "vitest";

import { executionStore } from "../../../src/executor/executionStore.js";
import { InstructionExecutor } from "../../../src/executor/InstructionExecutor.js";
import { isRefusal } from "../../../src/executor/state.js";
import type { Clock, ExecutionMode, RunState } from "../../../src/executor/state.js";
import { validate } from "../../../src/schema/validator.js";
import { DEFAULT_SETTINGS } from "../../../src/types/index.js";
import { renderProgressView } from "../../../src/ui/modalContent/progressView.js";
import { renderSummaryView } from "../../../src/ui/modalContent/summaryView.js";
import { mountStatusBar } from "../../../src/ui/statusBar.js";
import { Store } from "../../../src/util/store.js";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";

const INBOX = "tomo-inbox";
const JSON_PATH = `${INBOX}/2026-12-29_a_instructions.json`;
const SOURCE = `${INBOX}/source.md`;
const HASH = "0".repeat(64);

/** One action per guard field; each expectation is stale in the vault below. */
const ACTIONS: readonly Record<string, unknown>[] = [
	{
		action: "add_relationship",
		id: "I01",
		target_moc_path: "notes/Rel.md",
		marker: "up::",
		line: "up:: [[ZZproposed]]",
		expected_line: "up:: [[ZZexpected]]",
	},
	{
		action: "update_tracker",
		id: "I02",
		daily_note_path: "daily/2026-12-29.md",
		date: "2026-12-29",
		field: "mood",
		value: "ZZproposed",
		syntax: "inline_field",
		expected_value: "ZZexpected",
	},
	{
		action: "replace_between_markers",
		id: "I03",
		target_path: "notes/Block.md",
		start_marker: "%% start %%",
		end_marker: "%% end %%",
		content: "ZZproposed block",
		expected_block_sha256: HASH,
	},
	{
		action: "replace_section",
		id: "I04",
		target_path: "notes/Section.md",
		anchor: { type: "heading", value: "Summary" },
		content: "ZZproposed section",
		expected_section_sha256: HASH,
	},
	{
		action: "insert_under_marker",
		id: "I05",
		target_path: "notes/Insert.md",
		anchor: { type: "heading", value: "Links" },
		placement: "after",
		content: "related:: [[ZZproposed]]",
		expected_absent_marker: "related::",
	},
	{
		action: "edit_frontmatter",
		id: "I06",
		path: "notes/Fm.md",
		property: "status",
		operation: "set",
		value: "ZZproposed",
		expected: "ZZexpected",
	},
	{
		action: "edit_frontmatter",
		id: "I07",
		path: "notes/FmAbsent.md",
		property: "status",
		operation: "set",
		value: "ZZproposed",
		expected_absent: true,
	},
	{
		action: "delete_source",
		id: "I08",
		source_path: SOURCE,
		reason: "approved",
		depends_on: [],
		expected_body_sha256: HASH,
	},
];

const REFUSALS = [
	["I01", "expected_line", "notes/Rel.md"],
	["I02", "expected_value", "daily/2026-12-29.md"],
	["I03", "expected_block_sha256", "notes/Block.md"],
	["I04", "expected_section_sha256", "notes/Section.md"],
	["I05", "expected_absent_marker", "notes/Insert.md"],
	["I06", "expected", "notes/Fm.md"],
	["I07", "expected_absent", "notes/FmAbsent.md"],
	["I08", "expected_body_sha256", SOURCE],
] as const;

async function vaultWith(actions: readonly Record<string, unknown>[]): Promise<FakeVaultFS> {
	const vault = new FakeVaultFS();
	for (const folder of [INBOX, "notes", "daily"]) await vault.createFolder(folder);
	const set = { schema_version: "5", type: "tomo-instructions", generated: "2026-12-29T10:00:00Z", profile: null, actions };
	await vault.create(JSON_PATH, JSON.stringify(set, null, 2) + "\n");
	await vault.create("notes/Rel.md", "# Rel\nup:: [[ZZobserved]]\n");
	await vault.create("daily/2026-12-29.md", "# Daily\nmood:: ZZobserved\n");
	await vault.create("notes/Block.md", "%% start %%\nZZobserved block\n%% end %%\n");
	await vault.create("notes/Section.md", "# Summary\nZZobserved section\n");
	await vault.create("notes/Insert.md", "# Links\nrelated:: [[ZZobserved]]\n");
	await vault.create("notes/Fm.md", "ZZnote text");
	vault.seedFrontMatter("notes/Fm.md", { status: "ZZobserved" });
	await vault.create("notes/FmAbsent.md", "ZZnote text");
	vault.seedFrontMatter("notes/FmAbsent.md", { status: "ZZobserved" });
	await vault.create(SOURCE, "ZZobserved source body");
	return vault;
}

interface Notice {
	readonly text: string;
	readonly sticky: boolean;
}

function executorFor(vault: FakeVaultFS, mode: ExecutionMode): { executor: InstructionExecutor; notices: Notice[] } {
	let tick = 0;
	const clock: Clock = { now: () => new Date(Date.UTC(2026, 11, 29, 10, 0, tick++)) };
	const notices: Notice[] = [];
	const executor = new InstructionExecutor({
		vault,
		validator: { validate },
		hookRunner: {
			run: vi.fn().mockResolvedValue({ kind: "ok" }),
			preApprove: vi.fn().mockResolvedValue(undefined),
		},
		settings: {
			...DEFAULT_SETTINGS,
			tomoInboxFolder: INBOX,
			executionMode: mode,
			debugLogging: true,
			runLogRetention: "always",
		},
		clock,
		store: new Store<RunState>({ kind: "idle" }),
		notify: (text, options) => notices.push({ text, sticky: options?.sticky === true }),
	});
	return { executor, notices };
}

const CONSOLE_METHODS = ["debug", "log", "info", "warn", "error"] as const;

afterEach(() => {
	vi.restoreAllMocks();
	executionStore.set({ kind: "idle" });
	document.body.innerHTML = "";
});

describe("refusal reporting — every guarded kind through the executor", () => {
	it("names note, kind and field everywhere and never a value or note text (F6-AC7)", async () => {
		const vault = await vaultWith(ACTIONS);
		const { executor, notices } = executorFor(vault, "silent");
		const spies = CONSOLE_METHODS.map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
		let summary: Extract<RunState, { kind: "summary" }> | undefined;
		executor.state.subscribe((state) => {
			if (state.kind === "summary") summary = state;
			if (state.kind === "validation-failed") throw new Error([...state.perFileFailures.values()].join("; "));
		});

		await executor.execute({ kind: "single-file", sourcePath: JSON_PATH });

		// Not vacuous: every action was refused, on its own field and note.
		if (summary === undefined) throw new Error("the run reached no summary");
		expect(
			summary.records
				.map((r) => (isRefusal(r.outcome) ? [r.id, r.outcome.refusal.field, r.outcome.refusal.path] : [r.id, r.outcome]))
				.sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
		).toEqual(REFUSALS);

		const consoleText = spies.flatMap((spy) => spy.mock.calls.map((args) => args.map(String).join(" "))).join("\n");

		const summaryEl = document.createElement("div");
		renderSummaryView(summaryEl, summary, {});
		const progressEl = document.createElement("div");
		renderProgressView(progressEl, { kind: "running", mode: "auto-run", records: summary.records, currentIndex: 0 }, {});

		const statusBarEl = document.createElement("div");
		const plugin = { addStatusBarItem: () => statusBarEl, registerDomEvent: () => {} } as unknown as Plugin;
		const teardown = mountStatusBar(plugin, { onActiveModalFocus: () => {} });
		executionStore.set(summary);
		teardown();

		const reported: Record<string, string> = {
			notice: notices.map((n) => n.text).join("\n"),
			console: consoleText,
			summary: summaryEl.outerHTML,
			progress: progressEl.outerHTML,
			statusBar: statusBarEl.outerHTML,
		};
		for (const [place, text] of Object.entries(reported)) {
			expect(text, place).not.toBe("");
			expect(text, place).not.toContain("ZZ");
			expect(text, place).not.toContain(HASH);
		}

		// What they do say.
		expect(reported["notice"]).toBe(
			"Hashi run complete — 0 applied, 0 failed, 8 refused — decide in the Instruction Fixer",
		);
		expect(notices.map((n) => n.sticky)).toEqual([true]);
		expect(statusBarEl.getAttribute("title")).toBe("Hashi: 8 changes need a decision");
		const listed = Array.from(summaryEl.querySelectorAll(".hashi-execution-modal-refusal-list li")).map(
			(li) => li.textContent ?? "",
		);
		for (const [id, field, path] of REFUSALS) {
			expect(listed.some((line) => line.startsWith(`${id} `) && line.endsWith(`— ${path} · ${field}`))).toBe(true);
			expect(consoleText).toContain(`${field} in ${path} changed since Tomo read it`);
		}
	});
});

/** The run logs in the inbox, oldest first. */
async function runLogs(vault: FakeVaultFS): Promise<string[]> {
	const paths = (await vault.list(INBOX)).filter((p) => p.includes("tomo-hashi-run-log")).sort();
	return Promise.all(paths.map((p) => vault.read(p)));
}

/** The action rows of a run log: `| id | kind | summary | outcome | error |`. */
function logRows(log: string): string[][] {
	return log
		.split("\n")
		.filter((line) => /^\| I\d+ \|/.test(line))
		.map((line) => line.split(" | ").map((cell) => cell.replace(/^\| | \|$/g, "")));
}

function expectNoValue(text: string, place: string): void {
	expect(text, place).not.toBe("");
	expect(text, place).not.toContain("ZZ");
	expect(text, place).not.toContain(HASH);
}

describe("refusal reporting — the run log", () => {
	it("names note, kind and field of every guarded kind and never a value or note text (F6-AC7)", async () => {
		const vault = await vaultWith(ACTIONS);
		const { executor } = executorFor(vault, "silent");
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.spyOn(console, "debug").mockImplementation(() => {});

		await executor.execute({ kind: "single-file", sourcePath: JSON_PATH });

		const logs = await runLogs(vault);
		expect(logs).toHaveLength(1);
		const log = logs[0] ?? "";
		expectNoValue(log, "run log");

		// Not vacuous: one refusal row per action, with the fixed reason only.
		expect(log).toContain("\nrefused: 8\n");
		expect(log).not.toContain("single_action:");
		const rows = logRows(log);
		expect(rows.map((row) => row[0]).sort()).toEqual(REFUSALS.map(([id]) => id));
		for (const [id, field, path] of REFUSALS) {
			const row = rows.find((r) => r[0] === id) ?? [];
			const kind = String(ACTIONS.find((a) => a["id"] === id)?.["action"]);
			expect(row[1]).toBe(kind);
			expect(row[3]).toBe("failed");
			expect(row[4]).toBe(
				`${kind} refused: ${field} in ${path} changed since Tomo read it — decide in the Instruction Fixer`,
			);
		}
	});

	it("keeps the log of every single-action run (Apply anyway) free of values too", async () => {
		const vault = await vaultWith(ACTIONS);
		const { executor } = executorFor(vault, "confirm");
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.spyOn(console, "debug").mockImplementation(() => {});

		for (const [id] of REFUSALS) {
			expect(isRefusal(await executor.executeAction(JSON_PATH, id)), id).toBe(true);
		}

		const logs = await runLogs(vault);
		expect(logs).toHaveLength(REFUSALS.length);
		for (const [index, [id, field, path]] of REFUSALS.entries()) {
			const log = logs[index] ?? "";
			expectNoValue(log, `run log of ${id}`);
			expect(log).toContain(`\nsingle_action: ${id}\n`);
			expect(log).toContain("\nrefused: 1\n");
			const refusedRows = logRows(log).filter((row) => row[3] === "failed");
			expect(refusedRows.map((row) => row[0])).toEqual([id]);
			expect(refusedRows[0]?.[4]).toContain(`refused: ${field} in ${path} changed since Tomo read it`);
		}
	});
});

describe("refusal reporting — the notice", () => {
	const tracker = ACTIONS.filter((a) => a["id"] === "I02");

	it("names kind and note of a single refusal, sticky in silent mode", async () => {
		const { executor, notices } = executorFor(await vaultWith(tracker), "silent");
		await executor.execute({ kind: "single-file", sourcePath: JSON_PATH });
		expect(notices).toEqual([
			{
				text:
					"Hashi run complete — 0 applied, 0 failed, 1 refused: update_tracker in daily/2026-12-29.md " +
					"changed since Tomo read it — decide in the Instruction Fixer",
				sticky: true,
			},
		]);
	});

	it("is not sticky when a modal shows the run", async () => {
		const { executor, notices } = executorFor(await vaultWith(tracker), "auto-run");
		await executor.execute({ kind: "single-file", sourcePath: JSON_PATH });
		expect(notices.map((n) => n.sticky)).toEqual([false]);
		expect(notices[0]?.text).toContain("1 refused");
	});

	it("is not sticky in silent mode when nothing was refused", async () => {
		const vault = await vaultWith(tracker);
		await vault.process("daily/2026-12-29.md", () => "# Daily\nmood:: ZZexpected\n");
		const { executor, notices } = executorFor(vault, "silent");
		await executor.execute({ kind: "single-file", sourcePath: JSON_PATH });
		expect(notices).toEqual([{ text: "Hashi run complete — 1 applied, 0 failed", sticky: false }]);
	});

	it("is not sticky for a single action run from the Fixer, which shows the refusal itself", async () => {
		const { executor, notices } = executorFor(await vaultWith(tracker), "confirm");
		const outcome = await executor.executeAction(JSON_PATH, "I02");
		expect(isRefusal(outcome)).toBe(true);
		expect(notices.map((n) => n.sticky)).toEqual([false]);
	});
});

describe("preview state — dropped actions", () => {
	it("carries the dropped actions beside the pending ones, outside the counts", async () => {
		const actions = [
			ACTIONS[1] as Record<string, unknown>,
			{ action: "move_note", id: "I09", source: "notes/a.md", destination: "notes/b.md", title: "B", dropped: true },
		];
		const { executor } = executorFor(await vaultWith(actions), "confirm");
		let preview: Extract<RunState, { kind: "previewing" }> | undefined;
		executor.state.subscribe((state) => {
			if (state.kind !== "previewing") return;
			preview = state;
			setTimeout(() => executor.cancel(), 0);
		});

		await executor.execute({ kind: "single-file", sourcePath: JSON_PATH });

		if (preview === undefined) throw new Error("the run reached no preview");
		expect(preview.records.map((r) => r.id)).toEqual(["I02"]);
		expect(preview.remaining).toBe(1);
		expect(preview.total).toBe(1);
		expect(preview.dropped).toEqual([
			{ fileId: preview.records[0]?.fileId, id: "I09", kind: "move_note", summary: "notes/a.md → notes/b.md", outcome: null },
		]);
	});
});
