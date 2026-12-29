/**
 * outcomeSource.resolveOutcomes (spec-006 Phase 2, T2.1) — the trusted-outcome
 * resolver behind the fail-closed edit gate (SDD ADR-4).
 *
 * There is NO durable per-action outcome store: on disk `failed`,
 * `skipped-dependency`, `skipped-cancelled` and never-run all collapse to
 * `applied:false`. This resolver is the only thing that can tell them apart,
 * so its REJECT paths (no log / stale log / fuzzy-matching log) matter more
 * than its happy path — a false positive would unlock editing on actions that
 * never failed. Those cases are first-class tests below.
 *
 * The run-log parsing tests build their logs with the REAL `RunLogWriter`
 * wherever possible, so a format change in `src/executor/runLog.ts` breaks
 * these tests instead of silently un-mapping outcomes in production.
 */

import { describe, expect, it } from "vitest";

import { refusalReason } from "../../../../src/actions/guards/refusal.js";
import { RunLogWriter } from "../../../../src/executor/runLog.js";
import type {
	ActionOutcome,
	ActionRecord,
	RunCounts,
	RunState,
} from "../../../../src/executor/state.js";
import type { InstructionSet } from "../../../../src/schema/types.js";
import { FakeVaultFS } from "../../../../src/vault/FakeVaultFS.js";
import type { VaultFS } from "../../../../src/vault/VaultFS.js";
import {
	editGate,
	NO_TRUSTED_SIGNAL,
	resolveOutcomes,
	type EditGateResult,
	type OutcomeSourceDeps,
} from "../../../../src/ui/instruction-fixer/outcomeSource.js";

const INBOX = "100 Inbox";
const SET_PATH = `${INBOX}/2026-07-20_1015_instructions.json`;
const OTHER_SET_PATH = `${INBOX}/2026-07-19_0900_instructions.json`;

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

function setWithIds(...ids: readonly string[]): InstructionSet {
	return {
		schema_version: "3",
		type: "tomo-instructions",
		generated: "2026-07-20T10:15:00",
		profile: null,
		actions: ids.map((id) => ({
			id,
			action: "skip" as const,
			source_path: null,
		})),
	};
}

function record(
	id: string,
	outcome: ActionOutcome | null,
	fileId = SET_PATH,
): ActionRecord {
	return { fileId, id, kind: "skip", summary: `summary for ${id}`, outcome };
}

const ZERO_COUNTS: RunCounts = {
	applied: 0,
	"skipped-already": 0,
	"skipped-dependency": 0,
	"skipped-cancelled": 0,
	failed: 0,
	pending: 0,
	durationMs: 0,
};

function summaryState(records: readonly ActionRecord[]): RunState {
	return {
		kind: "summary",
		mode: "confirm",
		records,
		counts: ZERO_COUNTS,
		logFilePath: null,
	};
}

function deps(
	vault: Pick<VaultFS, "list" | "read">,
	state: RunState = { kind: "idle" },
	logFolder = INBOX,
): OutcomeSourceDeps {
	return { vault, getRunState: () => state, logFolder };
}

/** Write a run log through the REAL writer, so the parse is format-faithful. */
async function writeRunLog(
	vault: VaultFS,
	opts: {
		startedAt: Date;
		sources: readonly string[];
		records: readonly ActionRecord[];
	},
): Promise<string> {
	const writer = new RunLogWriter(vault);
	const path = await writer.start({
		inboxFolder: INBOX,
		startedAt: opts.startedAt,
		mode: "confirm",
		sources: opts.sources,
	});
	for (const rec of opts.records) writer.appendRecord(rec);
	await writer.finalize(new Date(opts.startedAt.getTime() + 1000), "always");
	return path;
}

/**
 * A hand-written log for shapes `RunLogWriter` cannot emit (a corrupted or
 * externally rewritten file). Mirrors the writer's frontmatter + one-section
 * table so only the deviation under test differs.
 */
function handWrittenLog(rows: readonly string[], sourcePath = SET_PATH): string {
	return [
		"---",
		"log_format_version: 1",
		"started: 2026-07-20T10:30:00",
		"mode: confirm",
		"sources:",
		`  - ${sourcePath}`,
		"---",
		"# Hashi run log",
		"",
		`## ${sourcePath}`,
		"",
		"| I##  | kind | summary | outcome | error |",
		"|------|------|---------|---------|-------|",
		...rows,
		"",
	].join("\n");
}

/** The vault read side with one path faulted — an unreadable log candidate. */
function withUnreadable(base: VaultFS, failPath: string): Pick<VaultFS, "list" | "read"> {
	return {
		list: (folder) => base.list(folder),
		read: async (path) => {
			if (path === failPath) throw new Error("EIO");
			return base.read(path);
		},
	};
}

/** Narrowing helper — a resolution that must be a map, not the sentinel. */
function asMap(
	result: ReadonlyMap<string, ActionOutcome> | typeof NO_TRUSTED_SIGNAL,
): ReadonlyMap<string, ActionOutcome> {
	if (result === NO_TRUSTED_SIGNAL) {
		throw new Error("expected a trusted outcome map, got NO_TRUSTED_SIGNAL");
	}
	return result;
}

// ---------------------------------------------------------------------------
// Trusted source #1 — the in-session executionStore summary
// ---------------------------------------------------------------------------

describe("resolveOutcomes — in-session summary (trusted source #1)", () => {
	it("maps all five outcome kinds, preserving dependsOn and the failure reason", async () => {
		const set = setWithIds("I01", "I02", "I03", "I04", "I05");
		const state = summaryState([
			record("I01", { kind: "applied" }),
			record("I02", { kind: "skipped-already" }),
			record("I03", { kind: "skipped-dependency", dependsOn: "I01" }),
			record("I04", { kind: "skipped-cancelled" }),
			record("I05", { kind: "failed", reason: "anchor not found" }),
		]);

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(new FakeVaultFS(), state)));

		expect(map.get("I01")).toEqual({ kind: "applied" });
		expect(map.get("I02")).toEqual({ kind: "skipped-already" });
		expect(map.get("I03")).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
		expect(map.get("I04")).toEqual({ kind: "skipped-cancelled" });
		expect(map.get("I05")).toEqual({ kind: "failed", reason: "anchor not found" });
		expect(map.size).toBe(5);
	});

	it("ignores records of another source file in the same multi-file run", async () => {
		const set = setWithIds("I01");
		const state = summaryState([
			record("I01", { kind: "failed", reason: "mine" }),
			record("I01", { kind: "applied" }, OTHER_SET_PATH),
			record("I09", { kind: "failed", reason: "theirs" }, OTHER_SET_PATH),
		]);

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(new FakeVaultFS(), state)));

		expect(map.get("I01")).toEqual({ kind: "failed", reason: "mine" });
		expect(map.has("I09")).toBe(false);
		expect(map.size).toBe(1);
	});

	it("omits records whose outcome is still null (pending / never reached)", async () => {
		const set = setWithIds("I01", "I02");
		const state = summaryState([
			record("I01", { kind: "failed", reason: "boom" }),
			record("I02", null),
		]);

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(new FakeVaultFS(), state)));

		expect(map.has("I02")).toBe(false);
		expect(map.size).toBe(1);
	});

	it("ignores summary rows for ids that are not in this set", async () => {
		const set = setWithIds("I01");
		const state = summaryState([
			record("I01", { kind: "applied" }),
			record("I99", { kind: "failed", reason: "stale id" }),
		]);

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(new FakeVaultFS(), state)));

		expect(map.has("I99")).toBe(false);
	});

	it("does not trust a mid-flight run state (running) — falls through, fail closed", async () => {
		const set = setWithIds("I01");
		const running: RunState = {
			kind: "running",
			mode: "confirm",
			records: [record("I01", { kind: "failed", reason: "not final yet" })],
			currentIndex: 0,
		};

		const result = await resolveOutcomes(set, SET_PATH, deps(new FakeVaultFS(), running));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});

	it("falls through to the run log when the summary covers only a different set", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 10, 30),
			sources: [SET_PATH],
			records: [record("I01", { kind: "failed", reason: "from the log" })],
		});
		const state = summaryState([record("I01", { kind: "applied" }, OTHER_SET_PATH)]);

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault, state)));

		expect(map.get("I01")).toEqual({ kind: "failed", reason: "from the log" });
	});
});

// ---------------------------------------------------------------------------
// Trusted source #2 — a confidently source-matched run log
// ---------------------------------------------------------------------------

describe("resolveOutcomes — run-log fallback (trusted source #2)", () => {
	it("parses a run log written by the real RunLogWriter", async () => {
		const set = setWithIds("I01", "I02", "I03", "I04", "I05");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 10, 30),
			sources: [SET_PATH],
			records: [
				record("I01", { kind: "applied" }),
				record("I02", { kind: "skipped-already" }),
				record("I03", { kind: "skipped-dependency", dependsOn: "I01" }),
				record("I04", { kind: "skipped-cancelled" }),
				record("I05", { kind: "failed", reason: "anchor not found" }),
			],
		});

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "applied" });
		expect(map.get("I02")).toEqual({ kind: "skipped-already" });
		expect(map.get("I03")).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
		expect(map.get("I04")).toEqual({ kind: "skipped-cancelled" });
		expect(map.get("I05")).toEqual({ kind: "failed", reason: "anchor not found" });
	});

	it("parses both the plain I## cell (ADR-8, current) and the legacy wikilink I## cell — the dual-format guard", async () => {
		// T4.3 dropped the deep-link: RunLogWriter now emits plain `I##` only.
		// Logs already written to users' vaults still carry the old
		// `[[<peerStem>#<heading>|I##]]` form forever, so parseIdCell must
		// keep accepting both. RunLogWriter can no longer produce the legacy
		// form, so this log is hand-written to exercise that branch directly.
		//
		// I03's heading segment nests a wikilink (`[[Hobbies (MOC)]]`) — this
		// is the literal malformed shape (nested `[[ ]]`) that motivated
		// dropping the deep-link in the first place (ADR-8). parseIdCell's
		// `.*` is greedy and still resolves it today, but nothing else pins
		// that: a later "tightening" of `.*` to exclude brackets would
		// silently stop parsing exactly this class of historical log row
		// without failing a single test. This case exists to catch that.
		const set = setWithIds("I01", "I02", "I03");
		const vault = new FakeVaultFS();
		await vault.create(
			`${INBOX}/tomo-hashi-run-log_2026-07-20T1030.md`,
			handWrittenLog([
				"| I01 | skip | s | failed | current plain form |",
				"| [[2026-07-20_1015_instructions#I02 — Link to Hobbies\\|I02]] | skip | s | failed | legacy wikilink form |",
				"| [[2026-07-20_1015_instructions#I03 — Link to [[Hobbies (MOC)]]\\|I03]] | skip | s | failed | legacy wikilink, nested brackets |",
			]),
		);

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "failed", reason: "current plain form" });
		expect(map.get("I02")).toEqual({ kind: "failed", reason: "legacy wikilink form" });
		expect(map.get("I03")).toEqual({ kind: "failed", reason: "legacy wikilink, nested brackets" });
	});

	it("unescapes pipes inside a failed reason", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 10, 30),
			sources: [SET_PATH],
			records: [record("I01", { kind: "failed", reason: "no match for /a|b/" })],
		});

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "failed", reason: "no match for /a|b/" });
	});

	it("uses the newest matching log by filename timestamp", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 9, 0),
			sources: [SET_PATH],
			records: [record("I01", { kind: "failed", reason: "the old run" })],
		});
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 14, 5),
			sources: [SET_PATH],
			records: [record("I01", { kind: "applied" })],
		});

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "applied" });
	});

	it("tie-breaks same-minute collision logs by their _N suffix", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		const startedAt = new Date(2026, 6, 20, 10, 30);
		const first = await writeRunLog(vault, {
			startedAt,
			sources: [SET_PATH],
			records: [record("I01", { kind: "failed", reason: "the first run" })],
		});
		const second = await writeRunLog(vault, {
			startedAt,
			sources: [SET_PATH],
			records: [record("I01", { kind: "applied" })],
		});
		expect(second).not.toBe(first);

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "applied" });
	});

	it("maps only the section of this exact source path in a multi-source log", async () => {
		const set = setWithIds("I01", "I02");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 10, 30),
			sources: [OTHER_SET_PATH, SET_PATH],
			records: [
				record("I01", { kind: "applied" }, OTHER_SET_PATH),
				record("I02", { kind: "failed", reason: "not ours" }, OTHER_SET_PATH),
				record("I01", { kind: "failed", reason: "ours" }),
			],
		});

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "failed", reason: "ours" });
		expect(map.has("I02")).toBe(false);
		expect(map.size).toBe(1);
	});

	it("ignores a validation-failure row that carries no I##", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		await writer.start({
			inboxFolder: INBOX,
			startedAt: new Date(2026, 6, 20, 10, 30),
			mode: "confirm",
			sources: [SET_PATH],
		});
		writer.appendValidationFailure({ fileId: SET_PATH, message: "schema rejected" });
		await writer.finalize(new Date(2026, 6, 20, 10, 31), "always");

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.size).toBe(0);
		expect(map.has("I01")).toBe(false);
	});

	it("ignores log rows for ids that are not in the set", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 10, 30),
			sources: [SET_PATH],
			records: [
				record("I01", { kind: "applied" }),
				record("I42", { kind: "failed", reason: "id not in this set" }),
			],
		});

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.has("I42")).toBe(false);
	});

	it("omits rows whose outcome column is `pending`", async () => {
		const set = setWithIds("I01", "I02");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 10, 30),
			sources: [SET_PATH],
			records: [record("I01", { kind: "applied" }), record("I02", null)],
		});

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.has("I02")).toBe(false);
	});

	it("is unaffected by an unreadable log older than the newest matching one", async () => {
		// Bounds the cost of the fail-closed read policy: resolution stops at
		// the newest match, so a corrupt older log is never even opened.
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		const older = await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 9, 0),
			sources: [SET_PATH],
			records: [record("I01", { kind: "failed", reason: "superseded" })],
		});
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 14, 5),
			sources: [SET_PATH],
			records: [record("I01", { kind: "applied" })],
		});
		const faulted = withUnreadable(vault, older);

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(faulted)));

		expect(map.get("I01")).toEqual({ kind: "applied" });
	});

	it("orders same-minute collision suffixes numerically (_10 is newer than _9)", async () => {
		// A lexical sort would rank `_9` above `_10` and return the 9th run's
		// `failed` — the stale-outcome false positive this module must not make.
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		const startedAt = new Date(2026, 6, 20, 10, 30);
		let newest = "";
		for (let n = 1; n <= 10; n++) {
			newest = await writeRunLog(vault, {
				startedAt,
				sources: [SET_PATH],
				records: [
					record(
						"I01",
						n === 10 ? { kind: "applied" } : { kind: "failed", reason: `run ${n}` },
					),
				],
			});
		}
		expect(newest.endsWith("_10.md")).toBe(true);

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "applied" });
	});

	it("maps a skipped-dependency row that carries no (dependsOn: …) note", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await vault.create(
			`${INBOX}/tomo-hashi-run-log_2026-07-20T1030.md`,
			handWrittenLog(["| I01 | skip | s | skipped-dependency |  |"]),
		);

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "skipped-dependency", dependsOn: "" });
	});

	it("parses a log written with CRLF line endings (Windows)", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await vault.create(
			`${INBOX}/tomo-hashi-run-log_2026-07-20T1030.md`,
			handWrittenLog(["| I01 | skip | s | failed | anchor not found |"]).replace(/\n/g, "\r\n"),
		);

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "failed", reason: "anchor not found" });
	});

	it("ignores files in the log folder that are not run logs", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await vault.create(`${INBOX}/notes.md`, "---\nsources:\n  - " + SET_PATH + "\n---\n");
		await vault.create(`${INBOX}/tomo-hashi-run-log_draft.md`, "---\nsources:\n  - " + SET_PATH + "\n---\n");

		const result = await resolveOutcomes(set, SET_PATH, deps(vault));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});
});

// ---------------------------------------------------------------------------
// Fail closed — the REJECT paths (ADR-4). A false positive here would unlock
// editing on actions that never failed.
// ---------------------------------------------------------------------------

describe("resolveOutcomes — fail closed (reject paths)", () => {
	it("returns NO_TRUSTED_SIGNAL with no summary and no run log (bare applied:false is never trusted)", async () => {
		const set = setWithIds("I01", "I02");

		const result = await resolveOutcomes(set, SET_PATH, deps(new FakeVaultFS()));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});

	it("returns NO_TRUSTED_SIGNAL when the newest log lists a different set", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 10, 30),
			sources: [OTHER_SET_PATH],
			records: [record("I01", { kind: "failed", reason: "another set" }, OTHER_SET_PATH)],
		});

		const result = await resolveOutcomes(set, SET_PATH, deps(vault));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});

	it.each([
		["basename only", "2026-07-20_1015_instructions.json"],
		["different folder", `200 Archive/2026-07-20_1015_instructions.json`],
		["path prefix", `${INBOX}/2026-07-20_1015_instructions`],
		["path suffix", `vault/${INBOX}/2026-07-20_1015_instructions.json`],
		["trailing slash noise", `${INBOX}//2026-07-20_1015_instructions.json`],
		["case-shifted", `${INBOX}/2026-07-20_1015_INSTRUCTIONS.json`],
	])("never fuzzy-matches a log whose sources only hold a near-miss path (%s)", async (_label, logged) => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 10, 30),
			sources: [logged],
			records: [record("I01", { kind: "failed", reason: "not this set" }, logged)],
		});

		const result = await resolveOutcomes(set, SET_PATH, deps(vault));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});

	it("returns NO_TRUSTED_SIGNAL when the log folder cannot be listed", async () => {
		const set = setWithIds("I01");
		const vault: Pick<VaultFS, "list" | "read"> = {
			list: () => Promise.reject(new Error("folder not found")),
			read: () => Promise.reject(new Error("folder not found")),
		};

		const result = await resolveOutcomes(set, SET_PATH, deps(vault));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});

	it("returns NO_TRUSTED_SIGNAL when a candidate newer than the match cannot be read", async () => {
		// The concrete false positive this policy prevents: the newest log
		// recorded the repaired action as `applied` but is transiently
		// unreadable, while an older log still says `failed`. Handing back the
		// older answer would unlock editing on an action that already succeeded.
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 9, 0),
			sources: [SET_PATH],
			records: [record("I01", { kind: "failed", reason: "superseded" })],
		});
		const newest = await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 14, 5),
			sources: [SET_PATH],
			records: [record("I01", { kind: "applied" })],
		});

		const result = await resolveOutcomes(set, SET_PATH, deps(withUnreadable(vault, newest)));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});

	it("returns NO_TRUSTED_SIGNAL for an unreadable candidate that is not even a match", async () => {
		// Accepted cost of the shared policy: an unrelated corrupt log newer
		// than this set's own log blocks resolution until the user re-runs.
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 9, 0),
			sources: [SET_PATH],
			records: [record("I01", { kind: "failed", reason: "readable, matching" })],
		});
		const unrelated = await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 14, 5),
			sources: [OTHER_SET_PATH],
			records: [record("I01", { kind: "applied" }, OTHER_SET_PATH)],
		});

		const result = await resolveOutcomes(set, SET_PATH, deps(withUnreadable(vault, unrelated)));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});

	it("returns NO_TRUSTED_SIGNAL for a truncated log whose frontmatter never closes", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await vault.create(
			`${INBOX}/tomo-hashi-run-log_2026-07-20T1030.md`,
			["---", "log_format_version: 1", "sources:", `  - ${SET_PATH}`].join("\n"),
		);

		const result = await resolveOutcomes(set, SET_PATH, deps(vault));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});

	it("returns NO_TRUSTED_SIGNAL when the matching log has no section for this path", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		// Frontmatter claims the set, body has no `## <path>` section — an
		// externally mangled log. Mapping it optimistically is exactly the
		// forbidden false positive.
		await vault.create(
			`${INBOX}/tomo-hashi-run-log_2026-07-20T1030.md`,
			[
				"---",
				"log_format_version: 1",
				"sources:",
				`  - ${SET_PATH}`,
				"---",
				"# Hashi run log",
				"",
			].join("\n"),
		);

		const result = await resolveOutcomes(set, SET_PATH, deps(vault));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});

	it("does not fall back to an older log once a newer matching log is found", async () => {
		const set = setWithIds("I01", "I02");
		const vault = new FakeVaultFS();
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 9, 0),
			sources: [SET_PATH],
			records: [
				record("I01", { kind: "failed", reason: "stale failure" }),
				record("I02", { kind: "failed", reason: "stale failure" }),
			],
		});
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 14, 5),
			sources: [SET_PATH],
			records: [record("I01", { kind: "applied" })],
		});

		const map = asMap(await resolveOutcomes(set, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "applied" });
		expect(map.has("I02")).toBe(false);
	});

	it("ignores a `sources:` entry that only starts with the set path (no prefix match)", async () => {
		const set = setWithIds("I01");
		const vault = new FakeVaultFS();
		await vault.create(
			`${INBOX}/tomo-hashi-run-log_2026-07-20T1030.md`,
			[
				"---",
				"sources:",
				`  - ${SET_PATH}.bak`,
				"---",
				"# Hashi run log",
				"",
				`## ${SET_PATH}`,
				"",
				"| I##  | kind | summary | outcome | error |",
				"|------|------|---------|---------|-------|",
				"| I01 | skip | s | failed | boom |",
				"",
			].join("\n"),
		);

		const result = await resolveOutcomes(set, SET_PATH, deps(vault));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});
});

// ---------------------------------------------------------------------------
// editGate (spec-006 T2.2) — the fail-closed per-action editability decision.
// Exhaustive over {appliedFlag} x {outcome-source-shape}: every cell below is
// asserted by construction, not sampled, per Constitution Testing L1.
// ---------------------------------------------------------------------------

describe("editGate — per-action editability (T2.2)", () => {
	const ACTION_ID = "I01";
	const ACTION = { id: ACTION_ID };
	const EMPTY_MAP: ReadonlyMap<string, ActionOutcome> = new Map();

	function outcomeMap(outcome: ActionOutcome): ReadonlyMap<string, ActionOutcome> {
		return new Map([[ACTION_ID, outcome]]);
	}

	interface GateCell {
		readonly appliedLabel: string;
		readonly appliedFlag: boolean | undefined;
		readonly outcomeLabel: string;
		readonly outcomeResult: ReadonlyMap<string, ActionOutcome> | typeof NO_TRUSTED_SIGNAL;
		readonly expected: EditGateResult;
	}

	const CELLS: readonly GateCell[] = [
		// appliedFlag = true -> frozen-applied regardless of outcome (step 1 short-circuits)
		{
			appliedLabel: "true",
			appliedFlag: true,
			outcomeLabel: "NO_TRUSTED_SIGNAL",
			outcomeResult: NO_TRUSTED_SIGNAL,
			expected: "frozen-applied",
		},
		{
			appliedLabel: "true",
			appliedFlag: true,
			outcomeLabel: "absent from map",
			outcomeResult: EMPTY_MAP,
			expected: "frozen-applied",
		},
		{
			appliedLabel: "true",
			appliedFlag: true,
			outcomeLabel: "applied",
			outcomeResult: outcomeMap({ kind: "applied" }),
			expected: "frozen-applied",
		},
		{
			appliedLabel: "true",
			appliedFlag: true,
			outcomeLabel: "skipped-already",
			outcomeResult: outcomeMap({ kind: "skipped-already" }),
			expected: "frozen-applied",
		},
		{
			appliedLabel: "true",
			appliedFlag: true,
			outcomeLabel: "skipped-dependency",
			outcomeResult: outcomeMap({ kind: "skipped-dependency", dependsOn: "I00" }),
			expected: "frozen-applied",
		},
		{
			appliedLabel: "true",
			appliedFlag: true,
			outcomeLabel: "skipped-cancelled",
			outcomeResult: outcomeMap({ kind: "skipped-cancelled" }),
			expected: "frozen-applied",
		},
		{
			appliedLabel: "true",
			appliedFlag: true,
			outcomeLabel: "failed",
			outcomeResult: outcomeMap({ kind: "failed", reason: "boom" }),
			expected: "frozen-applied",
		},

		// appliedFlag = false
		{
			appliedLabel: "false",
			appliedFlag: false,
			outcomeLabel: "NO_TRUSTED_SIGNAL",
			outcomeResult: NO_TRUSTED_SIGNAL,
			expected: "read-only-no-signal",
		},
		{
			appliedLabel: "false",
			appliedFlag: false,
			outcomeLabel: "absent from map",
			outcomeResult: EMPTY_MAP,
			expected: "read-only-no-signal",
		},
		{
			appliedLabel: "false",
			appliedFlag: false,
			outcomeLabel: "applied",
			outcomeResult: outcomeMap({ kind: "applied" }),
			expected: "frozen-applied",
		},
		{
			appliedLabel: "false",
			appliedFlag: false,
			outcomeLabel: "skipped-already",
			outcomeResult: outcomeMap({ kind: "skipped-already" }),
			expected: "editable",
		},
		{
			appliedLabel: "false",
			appliedFlag: false,
			outcomeLabel: "skipped-dependency",
			outcomeResult: outcomeMap({ kind: "skipped-dependency", dependsOn: "I00" }),
			expected: "editable",
		},
		{
			appliedLabel: "false",
			appliedFlag: false,
			outcomeLabel: "skipped-cancelled",
			outcomeResult: outcomeMap({ kind: "skipped-cancelled" }),
			expected: "editable",
		},
		{
			appliedLabel: "false",
			appliedFlag: false,
			outcomeLabel: "failed",
			outcomeResult: outcomeMap({ kind: "failed", reason: "boom" }),
			expected: "editable",
		},

		// appliedFlag = undefined (Action.applied never set)
		{
			appliedLabel: "undefined",
			appliedFlag: undefined,
			outcomeLabel: "NO_TRUSTED_SIGNAL",
			outcomeResult: NO_TRUSTED_SIGNAL,
			expected: "read-only-no-signal",
		},
		{
			appliedLabel: "undefined",
			appliedFlag: undefined,
			outcomeLabel: "absent from map",
			outcomeResult: EMPTY_MAP,
			expected: "read-only-no-signal",
		},
		{
			appliedLabel: "undefined",
			appliedFlag: undefined,
			outcomeLabel: "applied",
			outcomeResult: outcomeMap({ kind: "applied" }),
			expected: "frozen-applied",
		},
		{
			appliedLabel: "undefined",
			appliedFlag: undefined,
			outcomeLabel: "skipped-already",
			outcomeResult: outcomeMap({ kind: "skipped-already" }),
			expected: "editable",
		},
		{
			appliedLabel: "undefined",
			appliedFlag: undefined,
			outcomeLabel: "skipped-dependency",
			outcomeResult: outcomeMap({ kind: "skipped-dependency", dependsOn: "I00" }),
			expected: "editable",
		},
		{
			appliedLabel: "undefined",
			appliedFlag: undefined,
			outcomeLabel: "skipped-cancelled",
			outcomeResult: outcomeMap({ kind: "skipped-cancelled" }),
			expected: "editable",
		},
		{
			appliedLabel: "undefined",
			appliedFlag: undefined,
			outcomeLabel: "failed",
			outcomeResult: outcomeMap({ kind: "failed", reason: "boom" }),
			expected: "editable",
		},
	];

	it.each(CELLS)(
		"appliedFlag=$appliedLabel, outcome=$outcomeLabel -> $expected",
		({ appliedFlag, outcomeResult, expected }) => {
			expect(editGate(ACTION, outcomeResult, appliedFlag)).toBe(expected);
		},
	);

	// -------------------------------------------------------------------------
	// SDD traced walkthrough: I07 failed(anchor not found), I09 applied, I12
	// never reached.
	// -------------------------------------------------------------------------

	it("traced walkthrough — opened from the apply modal (summary present)", () => {
		const map = new Map<string, ActionOutcome>([
			["I07", { kind: "failed", reason: "anchor not found" }],
			["I09", { kind: "applied" }],
			// I12 absent: never reached by the run.
		]);

		expect(editGate({ id: "I07" }, map, false)).toBe("editable");
		expect(editGate({ id: "I09" }, map, true)).toBe("frozen-applied");
		expect(editGate({ id: "I12" }, map, undefined)).toBe("read-only-no-signal");
	});

	it("traced walkthrough — opened cold with no run-log: all read-only (offer run)", () => {
		expect(editGate({ id: "I07" }, NO_TRUSTED_SIGNAL, false)).toBe("read-only-no-signal");
		expect(editGate({ id: "I09" }, NO_TRUSTED_SIGNAL, false)).toBe("read-only-no-signal");
		expect(editGate({ id: "I12" }, NO_TRUSTED_SIGNAL, false)).toBe("read-only-no-signal");
	});

	// -------------------------------------------------------------------------
	// Defensive step 6: outcome `applied` without a true appliedFlag is treated
	// as frozen, not editable — a false positive here would unlock editing on
	// an action the executor actually applied.
	// -------------------------------------------------------------------------

	it("defensive: outcome 'applied' with a falsy appliedFlag stays frozen, never editable", () => {
		const map = outcomeMap({ kind: "applied" });

		expect(editGate(ACTION, map, false)).toBe("frozen-applied");
		expect(editGate(ACTION, map, undefined)).toBe("frozen-applied");
	});
});

// ---------------------------------------------------------------------------
// Spec 009 T5.2 — a refusal keeps its marker through both trusted sources
// ---------------------------------------------------------------------------

describe("resolveOutcomes — guard refusals (spec 009, F6-AC8)", () => {
	const NOTE = "Atlas/202 Notes/Kanban.md";

	/** Every guarded kind with each field it can be refused on. */
	const REFUSALS = [
		{ kind: "add_relationship", reason: refusalReason("add_relationship", "expected_line", NOTE), field: "expected_line" },
		{ kind: "update_tracker", reason: refusalReason("update_tracker", "expected_value", NOTE), field: "expected_value" },
		{
			kind: "replace_between_markers",
			reason: refusalReason("replace_between_markers", "expected_block_sha256", NOTE),
			field: "expected_block_sha256",
		},
		{
			kind: "replace_section",
			reason: refusalReason("replace_section", "expected_section_sha256", NOTE),
			field: "expected_section_sha256",
		},
		{
			kind: "delete_source",
			reason: refusalReason("delete_source", "expected_body_sha256", NOTE),
			field: "expected_body_sha256",
		},
		{
			kind: "insert_under_marker",
			reason: refusalReason("insert_under_marker", "expected_absent_marker", NOTE),
			field: "expected_absent_marker",
		},
		{ kind: "edit_frontmatter", reason: refusalReason("edit_frontmatter", "expected", NOTE), field: "expected" },
		{
			kind: "edit_frontmatter",
			reason: refusalReason("edit_frontmatter", "expected_absent", NOTE),
			field: "expected_absent",
		},
	] as const;

	async function fromLog(
		reason: string,
		opts?: { afterHookFailure?: { reason: string }; hookNote?: string },
	): Promise<ActionOutcome | undefined> {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const startedAt = new Date(2026, 6, 20, 10, 30);
		await writer.start({ inboxFolder: INBOX, startedAt, mode: "confirm", sources: [SET_PATH] });
		writer.appendRecord(record("I01", { kind: "failed", reason }), opts);
		await writer.finalize(new Date(startedAt.getTime() + 1000), "always");
		const map = asMap(await resolveOutcomes(setWithIds("I01"), SET_PATH, deps(vault)));
		return map.get("I01");
	}

	it.each(REFUSALS)(
		"run log round trip: $kind refused on $field parses back to a refusal",
		async ({ reason, field }) => {
			expect(await fromLog(reason)).toEqual({
				kind: "failed",
				reason,
				refusal: { field, path: NOTE },
			});
		},
	);

	it("run log round trip survives a pipe in the note path (the row escapes it)", async () => {
		const path = "Atlas/A | B.md";
		const reason = refusalReason("update_tracker", "expected_value", path);

		expect(await fromLog(reason)).toEqual({
			kind: "failed",
			reason,
			refusal: { field: "expected_value", path },
		});
	});

	it.each([
		["after-hook failure", { afterHookFailure: { reason: "hook threw" } }, "; after-hook failed: hook threw"],
		["hook note", { hookNote: "careful" }, "; hook note: careful"],
		[
			"after-hook failure and hook note",
			{ afterHookFailure: { reason: "hook threw" }, hookNote: "careful" },
			"; after-hook failed: hook threw; hook note: careful",
		],
	] as const)("still recognises a refusal whose row also carries a %s", async (_label, opts, appended) => {
		const reason = refusalReason("add_relationship", "expected_line", NOTE);

		expect(await fromLog(reason, opts)).toEqual({
			kind: "failed",
			reason: reason + appended,
			refusal: { field: "expected_line", path: NOTE },
		});
	});

	it.each([
		["a locate failure", "Marker not found: up::"],
		["a heading not found", "anchor not found: ## Tools"],
		["an empty reason", ""],
		["a refusal for a kind that has no guard", `move_note refused: expected_line in ${NOTE} changed since Tomo read it — decide in the Instruction Fixer`],
		["a refusal on a field the kind does not guard", `update_tracker refused: expected_line in ${NOTE} changed since Tomo read it — decide in the Instruction Fixer`],
		["refusal words inside another failure", `write failed: ${refusalReason("update_tracker", "expected_value", NOTE)} (retry)`],
		["a hook note that only quotes a refusal", `Marker not found: up::; hook note: ${refusalReason("update_tracker", "expected_value", NOTE)}`],
	])("run log: %s is a plain failure, not a refusal", async (_label, reason) => {
		const outcome = await fromLog(reason);

		expect(outcome).toEqual({ kind: "failed", reason });
		expect(outcome).not.toHaveProperty("refusal");
	});

	it("only a failed row can be a refusal — an applied row with refusal text in its error column stays applied", async () => {
		const vault = new FakeVaultFS();
		const reason = refusalReason("update_tracker", "expected_value", NOTE);
		await vault.create(
			`${INBOX}/tomo-hashi-run-log_2026-07-20T1030.md`,
			handWrittenLog([`| I01 | update_tracker | s | applied | ${reason} |`]),
		);

		const map = asMap(await resolveOutcomes(setWithIds("I01"), SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "applied" });
	});

	it("in-session summary: the refusal marker is passed through untouched", async () => {
		const reason = refusalReason("update_tracker", "expected_value", NOTE);
		const refused: ActionOutcome = {
			kind: "failed",
			reason,
			refusal: { field: "expected_value", path: NOTE },
		};
		const state = summaryState([
			record("I01", refused),
			record("I02", { kind: "failed", reason: "Marker not found: up::" }),
		]);

		const map = asMap(
			await resolveOutcomes(setWithIds("I01", "I02"), SET_PATH, deps(new FakeVaultFS(), state)),
		);

		expect(map.get("I01")).toEqual(refused);
		expect(map.get("I02")).toEqual({ kind: "failed", reason: "Marker not found: up::" });
	});

	it("in-session summary and run log agree on the same refusal", async () => {
		const reason = refusalReason("delete_source", "expected_body_sha256", NOTE);
		const refused: ActionOutcome = {
			kind: "failed",
			reason,
			refusal: { field: "expected_body_sha256", path: NOTE },
		};
		const fromSummary = asMap(
			await resolveOutcomes(
				setWithIds("I01"),
				SET_PATH,
				deps(new FakeVaultFS(), summaryState([record("I01", refused)])),
			),
		).get("I01");

		expect(await fromLog(reason)).toEqual(fromSummary);
	});
});

describe("resolveOutcomes — single-action run logs overlay the last run of the set (spec 009 T5.3)", () => {
	const NOTE = "Atlas/202 Notes/Kanban.md";
	const REFUSED: ActionOutcome = {
		kind: "failed",
		reason: refusalReason("update_tracker", "expected_value", NOTE),
		refusal: { field: "expected_value", path: NOTE },
	};

	/** The run of the whole set: I01 and I02 refused, I03 withheld by I01. */
	async function fullRun(vault: VaultFS, minute = 0): Promise<string> {
		return writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 10, minute),
			sources: [SET_PATH],
			records: [
				record("I01", REFUSED),
				record("I02", REFUSED),
				record("I03", { kind: "skipped-dependency", dependsOn: "I01" }),
			],
		});
	}

	/** The log of an "Apply anyway" on `id`: one row, marked with the action. */
	async function singleActionRun(
		vault: VaultFS,
		id: string,
		outcome: ActionOutcome,
		minute: number,
		sources: readonly string[] = [SET_PATH],
	): Promise<string> {
		const writer = new RunLogWriter(vault);
		const startedAt = new Date(2026, 6, 20, 11, minute);
		const path = await writer.start({
			inboxFolder: INBOX,
			startedAt,
			mode: "silent",
			sources,
			singleAction: id,
		});
		writer.appendRecord(record(id, outcome, sources[0]));
		await writer.finalize(new Date(startedAt.getTime() + 1000), "always");
		return path;
	}

	const SET = setWithIds("I01", "I02", "I03");

	it("keeps the other actions' refusals and takes the one action from its own log", async () => {
		const vault = new FakeVaultFS();
		await fullRun(vault);
		await singleActionRun(vault, "I01", { kind: "applied" }, 0);

		const map = asMap(await resolveOutcomes(SET, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "applied" });
		expect(map.get("I02")).toEqual(REFUSED);
		expect(map.get("I03")).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
	});

	it("overlays several single-action logs, the newest winning per action", async () => {
		const vault = new FakeVaultFS();
		await fullRun(vault);
		await singleActionRun(vault, "I01", REFUSED, 0);
		await singleActionRun(vault, "I02", { kind: "applied" }, 1);
		await singleActionRun(vault, "I01", { kind: "applied" }, 2);

		const map = asMap(await resolveOutcomes(SET, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "applied" });
		expect(map.get("I02")).toEqual({ kind: "applied" });
		expect(map.get("I03")).toEqual({ kind: "skipped-dependency", dependsOn: "I01" });
	});

	it("takes nothing but the marked action's row from a single-action log", async () => {
		// A hand-edited log: the marker says I01, the table also carries I02.
		const vault = new FakeVaultFS();
		await fullRun(vault);
		const marked = handWrittenLog([
			"| I01 | skip | s | applied |  |",
			"| I02 | skip | s | applied |  |",
		]).replace("log_format_version: 1", "log_format_version: 1\nrefused: 0\nsingle_action: I01");
		await vault.create(`${INBOX}/tomo-hashi-run-log_2026-07-20T1200.md`, marked);

		const map = asMap(await resolveOutcomes(SET, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual({ kind: "applied" });
		expect(map.get("I02")).toEqual(REFUSED);
	});

	it("ignores a single-action log older than the last run of the set", async () => {
		const vault = new FakeVaultFS();
		await singleActionRun(vault, "I01", { kind: "applied" }, 0); // 11:00
		await writeRunLog(vault, {
			startedAt: new Date(2026, 6, 20, 12, 0),
			sources: [SET_PATH],
			records: [record("I01", REFUSED)],
		});

		const map = asMap(await resolveOutcomes(SET, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual(REFUSED);
	});

	it("skips a single-action log of another set", async () => {
		const vault = new FakeVaultFS();
		await fullRun(vault);
		await singleActionRun(vault, "I01", { kind: "applied" }, 0, [OTHER_SET_PATH]);

		const map = asMap(await resolveOutcomes(SET, SET_PATH, deps(vault)));

		expect(map.get("I01")).toEqual(REFUSED);
	});

	it("fails closed when only single-action logs exist", async () => {
		const vault = new FakeVaultFS();
		await singleActionRun(vault, "I01", { kind: "applied" }, 0);
		await singleActionRun(vault, "I02", REFUSED, 1);

		expect(await resolveOutcomes(SET, SET_PATH, deps(vault))).toBe(NO_TRUSTED_SIGNAL);
	});

	it("fails closed when the underlying log of the set cannot be read", async () => {
		const vault = new FakeVaultFS();
		const underlying = await fullRun(vault);
		await singleActionRun(vault, "I01", { kind: "applied" }, 0);

		const result = await resolveOutcomes(SET, SET_PATH, deps(withUnreadable(vault, underlying)));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});

	it("fails closed when the underlying log has no section for the set", async () => {
		const vault = new FakeVaultFS();
		const sectionless = handWrittenLog(["| I01 | skip | s | failed | boom |"]).replace(
			`## ${SET_PATH}`,
			"## some/other/heading.json",
		);
		await vault.create(`${INBOX}/tomo-hashi-run-log_2026-07-20T1000.md`, sectionless);
		await singleActionRun(vault, "I01", { kind: "applied" }, 0);

		expect(await resolveOutcomes(SET, SET_PATH, deps(vault))).toBe(NO_TRUSTED_SIGNAL);
	});

	it("fails closed when a single-action log cannot be read", async () => {
		const vault = new FakeVaultFS();
		await fullRun(vault);
		const single = await singleActionRun(vault, "I01", { kind: "applied" }, 0);

		const result = await resolveOutcomes(SET, SET_PATH, deps(withUnreadable(vault, single)));

		expect(result).toBe(NO_TRUSTED_SIGNAL);
	});

	it("fails closed when a single-action log has no section for the set or names no action", async () => {
		const sectionless = new FakeVaultFS();
		await fullRun(sectionless);
		const single = await singleActionRun(sectionless, "I01", { kind: "applied" }, 0);
		await sectionless.process(single, (raw) => raw.replace(`## ${SET_PATH}`, "## elsewhere.json"));
		expect(await resolveOutcomes(SET, SET_PATH, deps(sectionless))).toBe(NO_TRUSTED_SIGNAL);

		const nameless = new FakeVaultFS();
		await fullRun(nameless);
		const blank = await singleActionRun(nameless, "I01", { kind: "applied" }, 0);
		await nameless.process(blank, (raw) => raw.replace("single_action: I01", "single_action:"));
		expect(await resolveOutcomes(SET, SET_PATH, deps(nameless))).toBe(NO_TRUSTED_SIGNAL);
	});

	it("does not read a `single_action` line in the body as the marker", async () => {
		const vault = new FakeVaultFS();
		const full = await fullRun(vault);
		await vault.process(full, (raw) => `${raw}\nsingle_action: I01\n`);

		const map = asMap(await resolveOutcomes(SET, SET_PATH, deps(vault)));

		expect(map.get("I02")).toEqual(REFUSED);
	});
});

describe("editGate — refused and dropped actions (spec 009 T5.2)", () => {
	const NOTE = "Atlas/202 Notes/Kanban.md";
	const REFUSED: ActionOutcome = {
		kind: "failed",
		reason: refusalReason("update_tracker", "expected_value", NOTE),
		refusal: { field: "expected_value", path: NOTE },
	};

	it("a refused action is gated exactly like any other failed one", () => {
		const map = new Map<string, ActionOutcome>([["I01", REFUSED]]);

		expect(editGate({ id: "I01" }, map, false)).toBe("editable");
		expect(editGate({ id: "I01" }, map, undefined)).toBe("editable");
		expect(editGate({ id: "I01" }, map, true)).toBe("frozen-applied");
	});

	it("a dropped action is never editable, whatever the last run said about it", () => {
		const dropped = { id: "I01", dropped: true } as const;

		expect(editGate(dropped, new Map([["I01", REFUSED]]), false)).toBe("dropped");
		expect(editGate(dropped, new Map([["I01", { kind: "skipped-cancelled" }]]), undefined)).toBe("dropped");
		expect(editGate(dropped, new Map(), undefined)).toBe("dropped");
		expect(editGate(dropped, NO_TRUSTED_SIGNAL, undefined)).toBe("dropped");
	});

	it("applied wins over dropped (the schema forbids both; the change was made)", () => {
		expect(editGate({ id: "I01", dropped: true }, NO_TRUSTED_SIGNAL, true)).toBe("frozen-applied");
	});
});
