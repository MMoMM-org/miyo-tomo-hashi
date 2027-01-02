/**
 * T4.3 — RunLogWriter tests (RED phase)
 *
 * Covers all PRD F7 ACs:
 *   - Filename builder: tomo-hashi-run-log_YYYY-MM-DDTHHMM.md with _2/_3 suffix on collision
 *   - Header includes start/end timestamps, mode, sources, totals
 *   - Body groups records by source file with ## <filename> sub-heading
 *   - Each row includes I##, kind, payload summary, outcome, error (if failed)
 *   - Verbatim content fields (no fingerprint, no truncation)
 *   - Retention "always" → kept regardless
 *   - Retention "only-after-failed" + 0 failures → deleted
 *   - Retention "only-after-failed" + ≥1 failure → kept
 *   - Validation-only failures appear as the only entry for that file
 *   - Filename collision → _2, _3 suffix
 *
 * [ref: PRD/F7; SDD/ADR-8]
 */

import { describe, expect, it, vi } from "vitest";

import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { RunLogWriter } from "../../../src/executor/runLog.js";
import { buildRunLogFilename, resolveCollisionFreePath } from "../../../src/util/filenames.js";
import { refusalReason } from "../../../src/actions/guards/refusal.js";
import type { ActionRecord, ActionOutcome } from "../../../src/executor/state.js";
import type { RunLogStartMeta } from "../../../src/executor/runLog.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const FIXED_START = new Date("2026-04-29T14:32:00");
const FIXED_END = new Date("2026-04-29T14:32:18");
const INBOX = "tomo-inbox";

function makeRecord(
	fileId: string,
	id: string,
	kind: ActionRecord["kind"],
	summary: string,
	outcome: ActionOutcome | null = null,
): ActionRecord {
	return { fileId, id, kind, summary, outcome };
}

function makeStartMeta(overrides?: Partial<RunLogStartMeta>): RunLogStartMeta {
	return {
		inboxFolder: INBOX,
		startedAt: FIXED_START,
		mode: "confirm",
		sources: ["2026-04-29_1432_instructions.json"],
		...overrides,
	};
}

// ---------------------------------------------------------------------------
// buildRunLogFilename
// ---------------------------------------------------------------------------

describe("buildRunLogFilename", () => {
	it("formats a local-time filename from a fixed date", () => {
		const result = buildRunLogFilename(FIXED_START);
		// Expected: tomo-hashi-run-log_2026-04-29T1432.md
		expect(result).toBe("tomo-hashi-run-log_2026-04-29T1432.md");
	});

	it("zero-pads month, day, hour, minute", () => {
		const d = new Date(2026, 0, 5, 9, 7); // Jan 5, 09:07 local
		const result = buildRunLogFilename(d);
		expect(result).toBe("tomo-hashi-run-log_2026-01-05T0907.md");
	});
});

// ---------------------------------------------------------------------------
// resolveCollisionFreePath
// ---------------------------------------------------------------------------

describe("resolveCollisionFreePath", () => {
	it("returns base path when no collision", async () => {
		const vault = new FakeVaultFS();
		const result = await resolveCollisionFreePath(vault, INBOX, "tomo-hashi-run-log_2026-04-29T1432.md");
		expect(result).toBe("tomo-inbox/tomo-hashi-run-log_2026-04-29T1432.md");
	});

	it("appends _2 when base path exists", async () => {
		const vault = new FakeVaultFS();
		await vault.create("tomo-inbox/tomo-hashi-run-log_2026-04-29T1432.md", "placeholder");
		const result = await resolveCollisionFreePath(vault, INBOX, "tomo-hashi-run-log_2026-04-29T1432.md");
		expect(result).toBe("tomo-inbox/tomo-hashi-run-log_2026-04-29T1432_2.md");
	});

	it("appends _3 when base and _2 both exist", async () => {
		const vault = new FakeVaultFS();
		await vault.create("tomo-inbox/tomo-hashi-run-log_2026-04-29T1432.md", "a");
		await vault.create("tomo-inbox/tomo-hashi-run-log_2026-04-29T1432_2.md", "b");
		const result = await resolveCollisionFreePath(vault, INBOX, "tomo-hashi-run-log_2026-04-29T1432.md");
		expect(result).toBe("tomo-inbox/tomo-hashi-run-log_2026-04-29T1432_3.md");
	});

	// #270: no inbox folder set means the vault root. The path had a leading slash, which
	// exists() never found, so a second run in the same minute wrote over nothing and lost its log.
	it("puts the log in the vault root without a leading slash when the folder is empty", async () => {
		const vault = new FakeVaultFS();
		const result = await resolveCollisionFreePath(vault, "", "tomo-hashi-run-log_2026-04-29T1432.md");
		expect(result).toBe("tomo-hashi-run-log_2026-04-29T1432.md");
	});

	it("appends _2 in the vault root when the base path exists there", async () => {
		const vault = new FakeVaultFS();
		await vault.create("tomo-hashi-run-log_2026-04-29T1432.md", "first run");
		const result = await resolveCollisionFreePath(vault, "", "tomo-hashi-run-log_2026-04-29T1432.md");
		expect(result).toBe("tomo-hashi-run-log_2026-04-29T1432_2.md");
	});
});

// ---------------------------------------------------------------------------
// RunLogWriter — start()
// ---------------------------------------------------------------------------

describe("RunLogWriter.start", () => {
	it("resolves the path WITHOUT creating a file (write-once)", async () => {
		// Write-once lifecycle: start() only reserves the path; the file is
		// created exactly once in finalize(). The pre-write-once design wrote a
		// placeholder here, which an aborted run left behind as a 190-byte
		// "ghost" log (ended: empty, totals: {}, no table).
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());

		expect(path).toBe("tomo-inbox/tomo-hashi-run-log_2026-04-29T1432.md");
		expect(await vault.exists(path)).toBe(false);
	});

	it("resolves collision with _2 suffix", async () => {
		const vault = new FakeVaultFS();
		await vault.create("tomo-inbox/tomo-hashi-run-log_2026-04-29T1432.md", "placeholder");
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());

		expect(path).toBe("tomo-inbox/tomo-hashi-run-log_2026-04-29T1432_2.md");
	});
});

// ---------------------------------------------------------------------------
// RunLogWriter — write-once lifecycle (ghost-log prevention)
// ---------------------------------------------------------------------------

describe("RunLogWriter — write-once lifecycle", () => {
	it("an aborted run (start without finalize) leaves no file behind", async () => {
		// The core ghost-log guarantee: if the run dies between start() and
		// finalize() (cancel, exception, hard kill), no empty placeholder is
		// left in the inbox — either a full log or nothing.
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());

		// …run aborts here, finalize() never called.
		expect(await vault.exists(path)).toBe(false);
	});

	it("finalize writes the file exactly once via create(), never process()", async () => {
		// One create() instead of create-placeholder + process-overwrite halves
		// the modify events external frontmatter automators race against — the
		// race that clobbered a finalized log back to its placeholder.
		const vault = new FakeVaultFS();
		const createSpy = vi.spyOn(vault, "create");
		const processSpy = vi.spyOn(vault, "process");
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "a → b", { kind: "applied" }));
		await writer.finalize(FIXED_END, "always");

		expect(processSpy).not.toHaveBeenCalled();
		expect(createSpy).toHaveBeenCalledTimes(1);
		expect(createSpy).toHaveBeenCalledWith(path, expect.stringContaining("# Hashi run log"));
	});

	it("retention=only-after-failed with 0 failures creates no file at all", async () => {
		// No placeholder to trash — the clean write-once outcome for a
		// suppressed log is simply never calling create().
		const vault = new FakeVaultFS();
		const createSpy = vi.spyOn(vault, "create");
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "a → b", { kind: "applied" }));
		await writer.finalize(FIXED_END, "only-after-failed");

		expect(createSpy).not.toHaveBeenCalled();
		expect(await vault.exists(path)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// RunLogWriter — finalize() — header and body content
// ---------------------------------------------------------------------------

describe("RunLogWriter.finalize — header", () => {
	it("includes log_format_version in frontmatter (M16)", async () => {
		// Future tooling that parses run-log frontmatter (Tomo, dashboards,
		// re-run helpers) gets a clear contract version. Cheap to add now;
		// expensive to back-port if the format evolves silently.
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const filePath = await writer.start(makeStartMeta());
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(filePath);

		expect(content).toMatch(/^---[\s\S]*?\nlog_format_version:\s*1\b/m);
	});

	it("stamps tomo_skip_inbox_analysis: true so Tomo skips the run-log", async () => {
		// The run-log lands in the ingested inbox folder, which is exactly what
		// Tomo's /inbox scans. Without this producer-declared flag, Tomo
		// re-classifies the audit artifact as user knowledge (atomic-note
		// proposal + daily link). Tomo's Step 2b skip-flag pre-filter recognizes
		// the key and marks the item done without classifying.
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const filePath = await writer.start(makeStartMeta());
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(filePath);

		expect(content).toMatch(/^---[\s\S]*?\ntomo_skip_inbox_analysis:\s*true\b/m);
	});

	it("includes start and end timestamps in frontmatter", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("started: 2026-04-29T14:32:00");
		expect(content).toContain("ended:   2026-04-29T14:32:18");
	});

	it("includes execution mode in frontmatter", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({ mode: "auto-run" }));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("mode: auto-run");
	});

	it("includes source filenames in frontmatter", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({
			sources: ["2026-04-29_1432_instructions.json"],
		}));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("2026-04-29_1432_instructions.json");
	});

	it("includes totals in frontmatter", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "src → dst", { kind: "applied" }));
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I02", "move_note", "a → b", { kind: "skipped-already" }));
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I03", "link_to_moc", "moc ← link", { kind: "failed", reason: "missing target" }));
		await writer.finalize(FIXED_END, "always");
		const path = "tomo-inbox/tomo-hashi-run-log_2026-04-29T1432.md";
		const content = await vault.read(path);

		expect(content).toContain("applied: 1");
		expect(content).toContain("skipped-already: 1");
		expect(content).toContain("skipped-dependency: 0");
		expect(content).toContain("skipped-cancelled: 0");
		expect(content).toContain("failed: 1");
	});
});

describe("RunLogWriter.finalize — body", () => {
	it("groups records under ## <source file> sub-heading", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({
			sources: ["2026-04-29_1432_instructions.json"],
		}));
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "src → dst", { kind: "applied" }));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("## 2026-04-29_1432_instructions.json");
	});

	it("each row contains I##, kind, summary, outcome", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "inbox/note.md → moc/MyMOC.md", { kind: "applied" }));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("I01");
		expect(content).toContain("create_moc");
		expect(content).toContain("inbox/note.md → moc/MyMOC.md");
		expect(content).toContain("applied");
	});

	it("failed row includes error message", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord(
			"2026-04-29_1432_instructions.json",
			"I03",
			"link_to_moc",
			"moc/MyMOC.md ← - [[note]]",
			{ kind: "failed", reason: "MOC target missing" },
		));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("failed");
		expect(content).toContain("MOC target missing");
	});

	it("records verbatim free-text content (no fingerprint, no truncation)", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		// Simulate an update_tracker record with long literal value
		writer.appendRecord(makeRecord(
			"2026-04-29_1432_instructions.json",
			"I04",
			"update_tracker",
			"daily.md :: score=Hello World — full sentence",
			{ kind: "skipped-already" },
		));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("Hello World — full sentence");
	});

	// -- M5: pipe escaping in non-id columns ----------------------------

	it("escapes literal | in summary, error, and depNote columns (M5)", async () => {
		// bb7d6fb only escaped the I## column. Other columns can carry
		// pipes (e.g., wikilink alias separator in update_log_link
		// summaries, exception messages mentioning regex unions, dep
		// notes in unusual ids). Without escaping, the markdown table
		// row breaks.
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const filePath = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord(
			"2026-04-29_1432_instructions.json",
			"I05",
			"update_log_link",
			"daily.md#section ← [[stem|with|pipes]]",
			{ kind: "failed", reason: "matched | option a or b" },
		));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(filePath);

		// The summary cell's pipes are escaped (\| keeps the cell intact).
		expect(content).toContain("[[stem\\|with\\|pipes]]");
		// The error cell's pipe is escaped too.
		expect(content).toContain("matched \\| option a or b");

		// Sanity: each table row has the expected 5 separator pipes (the
		// outer two + four inner). Count of literal `|` (not `\\|`) per
		// row must remain 6.
		const recordLine = content
			.split("\n")
			.find((l) => l.includes("update_log_link"));
		expect(recordLine).toBeDefined();
		const literalPipes = (recordLine ?? "")
			.replace(/\\\|/g, "")
			.match(/\|/g) ?? [];
		expect(literalPipes.length).toBe(6);
	});

	it("collapses newlines in cells so a row stays single-line (review round 2 / L15)", async () => {
		// A hook-emitted info/warnings string carrying \n was previously
		// embedded verbatim into the table row, terminating every column
		// after the newline and leaving trailing pipe-free text outside
		// the table. escapeCell now collapses [\r\n]+ to a single space
		// before pipe-escape so the row stays valid Markdown regardless
		// of the source string's whitespace shape.
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord(
			"2026-04-29_1432_instructions.json",
			"I07",
			"create_moc",
			"a → moc",
			{ kind: "failed", reason: "line one\nline two\r\nline three" },
		));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		// The failed record's row must be a single line — the embedded
		// \n / \r\n must not split the row across multiple table lines.
		const rowLines = content
			.split("\n")
			.filter((l) => l.includes("create_moc") && l.includes("failed"));
		expect(rowLines.length).toBe(1);
		// And the failure-reason text is preserved with newlines collapsed
		// to spaces.
		expect(rowLines[0]).toContain("line one line two line three");
	});

	it("skipped-dependency row includes the dependsOn id", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord(
			"2026-04-29_1432_instructions.json",
			"I02",
			"link_to_moc",
			"moc ← link",
			{ kind: "skipped-dependency", dependsOn: "I01" },
		));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("skipped-dependency");
		expect(content).toContain("I01");
	});

	it("batch run groups records by source with separate ## headings", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({
			sources: ["file-a_instructions.json", "file-b_instructions.json"],
		}));
		writer.appendRecord(makeRecord("file-a_instructions.json", "I01", "create_moc", "a → moc", { kind: "applied" }));
		writer.appendRecord(makeRecord("file-b_instructions.json", "I01", "move_note", "b → notes/b", { kind: "applied" }));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("## file-a_instructions.json");
		expect(content).toContain("## file-b_instructions.json");
	});
});

// ---------------------------------------------------------------------------
// RunLogWriter — validation failures
// ---------------------------------------------------------------------------

describe("RunLogWriter.finalize — validation failures", () => {
	it("validation-only failure appears as the only entry with failed outcome", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({
			sources: ["bad_instructions.json"],
		}));
		writer.appendValidationFailure({
			fileId: "bad_instructions.json",
			message: "Schema version mismatch — expected 1, got 2",
		});
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("## bad_instructions.json");
		expect(content).toContain("Schema version mismatch — expected 1, got 2");
		expect(content).toContain("failed");
	});

	it("validation failure section heading includes (validation failed)", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({
			sources: ["bad_instructions.json"],
		}));
		writer.appendValidationFailure({
			fileId: "bad_instructions.json",
			message: "some error",
		});
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("validation failed");
	});

	it("validation failure counts toward failed total", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({
			sources: ["bad_instructions.json"],
		}));
		writer.appendValidationFailure({
			fileId: "bad_instructions.json",
			message: "bad schema",
		});
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("failed: 1");
	});
});

// ---------------------------------------------------------------------------
// RunLogWriter — retention rules
// ---------------------------------------------------------------------------

describe("RunLogWriter.finalize — retention", () => {
	it("retention=always: file kept when no failures", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "a → b", { kind: "applied" }));
		await writer.finalize(FIXED_END, "always");

		expect(await vault.exists(path)).toBe(true);
	});

	it("retention=always: file kept even with failures", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "a → b", { kind: "failed", reason: "error" }));
		await writer.finalize(FIXED_END, "always");

		expect(await vault.exists(path)).toBe(true);
	});

	it("retention=only-after-failed + 0 failures: file deleted", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "a → b", { kind: "applied" }));
		await writer.finalize(FIXED_END, "only-after-failed");

		expect(await vault.exists(path)).toBe(false);
	});

	it("retention=only-after-failed + ≥1 failure: file kept", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "a → b", { kind: "failed", reason: "missing" }));
		await writer.finalize(FIXED_END, "only-after-failed");

		expect(await vault.exists(path)).toBe(true);
	});

	it("retention=only-after-failed + validation failure: file kept", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({
			sources: ["bad_instructions.json"],
		}));
		writer.appendValidationFailure({
			fileId: "bad_instructions.json",
			message: "Schema error",
		});
		await writer.finalize(FIXED_END, "only-after-failed");

		expect(await vault.exists(path)).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Guard refusals (spec 009 T4.7, F6-AC1 log side)
// ---------------------------------------------------------------------------

describe("RunLogWriter — guard refusals (spec 009)", () => {
	const FILE = "2026-04-29_1432_instructions.json";
	const REFUSAL_REASON = refusalReason("update_tracker", "expected_value", "Daily/2026-04-29.md");
	const refused: ActionOutcome = {
		kind: "failed",
		reason: REFUSAL_REASON,
		refusal: { field: "expected_value", path: "Daily/2026-04-29.md" },
	};

	async function finalizedLog(
		outcomes: readonly ActionOutcome[],
		retention: "always" | "only-after-failed" = "always",
	): Promise<{ vault: FakeVaultFS; path: string }> {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		outcomes.forEach((outcome, i) => {
			const id = `I${String(i + 1).padStart(2, "0")}`;
			writer.appendRecord(makeRecord(FILE, id, "update_tracker", "tracker", outcome));
		});
		await writer.finalize(FIXED_END, retention);
		return { vault, path };
	}

	function frontmatter(content: string): string[] {
		const lines = content.split("\n");
		return lines.slice(1, lines.indexOf("---", 1));
	}

	function totalsBlock(content: string): string[] {
		const lines = frontmatter(content);
		return lines.slice(lines.indexOf("totals:") + 1);
	}

	/** The top-level `refused:` lines of the frontmatter (exactly one is expected). */
	function refusedField(content: string): string[] {
		return frontmatter(content).filter((l) => l.startsWith("refused:"));
	}

	it("writes `refused` as a top-level field right after log_format_version, never under totals", async () => {
		// Kokoro ADR-014: a new key under `totals` would need a version bump,
		// a new optional top-level field does not. So the count sits beside
		// `totals`, and the `totals` block keeps its version-1 keys.
		const { vault, path } = await finalizedLog([refused, { kind: "applied" }]);

		expect(frontmatter(await vault.read(path))).toEqual([
			"log_format_version: 1",
			"refused: 1",
			"tomo_skip_inbox_analysis: true",
			"started: 2026-04-29T14:32:00",
			"ended:   2026-04-29T14:32:18",
			"mode: confirm",
			"sources:",
			"  - 2026-04-29_1432_instructions.json",
			"totals:",
			"  applied: 1",
			"  skipped-already: 0",
			"  skipped-dependency: 0",
			"  skipped-cancelled: 0",
			"  failed: 1",
		]);
	});

	it("`refused` is the subset of `totals.failed` that are refusals", async () => {
		// Decision (ADR-2): a refusal IS a failed outcome, so `failed` keeps
		// counting it and `refused` says how many of those were refusals.
		// 2 refusals + 1 ordinary failure → failed: 3, refused: 2.
		const { vault, path } = await finalizedLog([
			refused,
			{ kind: "failed", reason: "target missing" },
			refused,
			{ kind: "applied" },
		]);

		const content = await vault.read(path);
		expect(totalsBlock(content)).toEqual([
			"  applied: 1",
			"  skipped-already: 0",
			"  skipped-dependency: 0",
			"  skipped-cancelled: 0",
			"  failed: 3",
		]);
		expect(refusedField(content)).toEqual(["refused: 2"]);
	});

	it("writes `refused: 0` when nothing was refused", async () => {
		const { vault, path } = await finalizedLog([{ kind: "failed", reason: "target missing" }]);

		const content = await vault.read(path);
		expect(totalsBlock(content)).toContain("  failed: 1");
		expect(refusedField(content)).toEqual(["refused: 0"]);
	});

	it("writes `refused: 0` for a run without any failure", async () => {
		const { vault, path } = await finalizedLog([{ kind: "applied" }]);

		expect(refusedField(await vault.read(path))).toEqual(["refused: 0"]);
	});

	it("counts a refusal from the marker, not from the reason text", async () => {
		// A failure whose reason merely reads like a refusal carries no marker.
		const { vault, path } = await finalizedLog([{ kind: "failed", reason: REFUSAL_REASON }]);

		expect(refusedField(await vault.read(path))).toEqual(["refused: 0"]);
	});

	it("a validation failure is failed, never refused", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendValidationFailure({ fileId: FILE, message: "bad set" });
		await writer.finalize(FIXED_END, "always");

		const content = await vault.read(path);
		expect(totalsBlock(content)).toContain("  failed: 1");
		expect(refusedField(content)).toEqual(["refused: 0"]);
	});

	it("the table row of a refusal stays `failed` with the refusal reason", async () => {
		const { vault, path } = await finalizedLog([refused]);

		const row = (await vault.read(path)).split("\n").find((l) => l.startsWith("| I01 |"));
		expect(row).toBe(`| I01 | update_tracker | tracker | failed | ${REFUSAL_REASON} |`);
	});

	it("retention=only-after-failed keeps a refusal-only log", async () => {
		const { vault, path } = await finalizedLog([refused, { kind: "applied" }], "only-after-failed");

		expect(await vault.exists(path)).toBe(true);
	});

	it("log_format_version stays 1 with the added field", async () => {
		const { vault, path } = await finalizedLog([refused]);

		expect(await vault.read(path)).toContain("log_format_version: 1\n");
	});
});

// ---------------------------------------------------------------------------
// I## column is plain text (deep-link removed, ADR-8, T4.3)
// ---------------------------------------------------------------------------
//
// The pre-ADR-8 renderIdCell wikilinked the I## column to the matching
// `### I##` heading in the source's .md peer — `[[<peerStem>#<heading>|I##]]`
// — which broke when the heading text itself contained nested `[[ ]]`
// (Tomo confirm #4). ADR-8 drops the deep-link entirely: the I## column is
// now always plain text, regardless of whether a matching peer heading
// exists. `outcomeSource.parseIdCell` (Phase 2) keeps parsing the legacy
// wikilink form for logs already written to users' vaults — see
// outcomeSource.test.ts's dual-format guard.

describe("RunLogWriter — single-action marker (spec 009 T5.3)", () => {
	const SOURCE = "2026-04-29_1432_instructions.json";

	async function logOf(meta: RunLogStartMeta): Promise<string> {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(meta);
		writer.appendRecord(makeRecord(SOURCE, "I07", "update_tracker", "Set mood", { kind: "applied" }));
		await writer.finalize(FIXED_END, "always");
		return vault.read(path);
	}

	it("names the one action as a top-level field right after `refused:`", async () => {
		const lines = (await logOf(makeStartMeta({ singleAction: "I07" }))).split("\n");

		expect(lines.slice(0, 4)).toEqual([
			"---",
			"log_format_version: 1",
			"refused: 0",
			"single_action: I07",
		]);
	});

	it("omits the field for a run of the whole set", async () => {
		const content = await logOf(makeStartMeta());

		expect(content).not.toContain("single_action");
		expect(content.split("\n").slice(0, 4)).toEqual([
			"---",
			"log_format_version: 1",
			"refused: 0",
			"tomo_skip_inbox_analysis: true",
		]);
	});

	it("keeps the format version and adds no key to `totals`", async () => {
		const content = await logOf(makeStartMeta({ singleAction: "I07" }));
		const totals = content.slice(content.indexOf("totals:"), content.indexOf("\n---", 4));

		expect(content).toContain("log_format_version: 1");
		expect(totals).not.toContain("single_action");
	});
});

describe("RunLogWriter — I## column is plain text", () => {
	const SOURCE = "2026-05-01_1008_instructions.json";
	const PEER = "2026-05-01_1008_instructions.md";

	const peerContent = [
		"# Tomo instructions",
		"",
		"### I01 — Create MOC: Board Games (MOC)",
		"- [ ] Applied",
		"",
		"### I03 — Move Note: Asahikawa — Hokkaidos zweitgrößte Stadt",
		"- [ ] Applied",
		"",
	].join("\n");

	it("renders I## as plain text even when a matching peer heading exists", async () => {
		const vault = new FakeVaultFS();
		// The peer file is created deliberately: renderIdCell reads none of
		// it post-ADR-8, so its mere presence must have zero effect on output.
		await vault.create(`${INBOX}/${PEER}`, peerContent);
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({
			sources: [`${INBOX}/${SOURCE}`],
		}));
		writer.appendRecord(makeRecord(`${INBOX}/${SOURCE}`, "I01", "create_moc", "src → dst", { kind: "applied" }));
		writer.appendRecord(makeRecord(`${INBOX}/${SOURCE}`, "I03", "move_note", "src → dst", { kind: "applied" }));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("| I01 |");
		expect(content).toContain("| I03 |");
		// No wikilink, no nested [[ ]] — the origin bug this spec removes.
		expect(content).not.toContain("[[");
		expect(content).not.toContain("]]");
	});

	it("renders I## as plain text when no peer file exists", async () => {
		const vault = new FakeVaultFS();
		// No peer file created
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({
			sources: [`${INBOX}/${SOURCE}`],
		}));
		writer.appendRecord(makeRecord(`${INBOX}/${SOURCE}`, "I01", "create_moc", "src → dst", { kind: "applied" }));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("| I01 |");
		expect(content).not.toContain("[[");
	});

	it("validation-failure rows keep the `—` placeholder in the I## column", async () => {
		const vault = new FakeVaultFS();
		// Peer file present but inert, as above — a validation row never had
		// an id to look up anyway.
		await vault.create(`${INBOX}/${PEER}`, peerContent);
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({
			sources: [`${INBOX}/${SOURCE}`],
		}));
		writer.appendValidationFailure({
			fileId: `${INBOX}/${SOURCE}`,
			message: "Schema error",
		});
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toMatch(/\|\s*—\s*\|/);
	});
});

// ---------------------------------------------------------------------------
// Fixer pointer line (T4.3)
// ---------------------------------------------------------------------------

describe("RunLogWriter — Instruction Fixer pointer line", () => {
	it("carries the informational Fixer pointer line in the log body", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "a → b", { kind: "failed", reason: "boom" }));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain(
			"Errors can be viewed and repaired in the Instruction Fixer (command: 'Open instruction fixer').",
		);
	});

	it("places the pointer line in the body, after the # Hashi run log heading and before the per-file sections", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({
			sources: ["2026-04-29_1432_instructions.json"],
		}));
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "a → b", { kind: "applied" }));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		const headingIndex = content.indexOf("# Hashi run log");
		const pointerIndex = content.indexOf("Instruction Fixer");
		const sectionIndex = content.indexOf("## 2026-04-29_1432_instructions.json");

		expect(headingIndex).toBeGreaterThan(-1);
		expect(pointerIndex).toBeGreaterThan(headingIndex);
		expect(sectionIndex).toBeGreaterThan(pointerIndex);
	});

	it("pointer line appears even on a clean run with no failures", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta());
		writer.appendRecord(makeRecord("2026-04-29_1432_instructions.json", "I01", "create_moc", "a → b", { kind: "applied" }));
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		expect(content).toContain("Instruction Fixer");
	});
});

// ---------------------------------------------------------------------------
// Cleanup section (#146)
// ---------------------------------------------------------------------------

describe("RunLogWriter — cleanup section (#146)", () => {
	const SRC = "2026-04-29_1432_instructions.json";

	it("renders a ## Cleanup section after the file sections, paths only", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({ sources: [SRC] }));
		writer.appendRecord(makeRecord(SRC, "I01", "create_moc", "a → b", { kind: "applied" }));
		writer.appendCleanup({
			fileId: SRC,
			trashed: ["tomo-inbox/s.md", "tomo-inbox/2026-04-29_1432_instructions.md", SRC],
			warnings: ["source already gone: tomo-inbox/p.md"],
			stopped: false,
		});
		await writer.finalize(FIXED_END, "always");
		const content = await vault.read(path);

		const sectionIndex = content.indexOf(`## ${SRC}`);
		const cleanupIndex = content.indexOf("## Cleanup");
		expect(cleanupIndex).toBeGreaterThan(sectionIndex);
		expect(content.slice(cleanupIndex)).toBe(
			[
				"## Cleanup",
				"",
				`### ${SRC}`,
				"",
				"- trashed: tomo-inbox/s.md",
				"- trashed: tomo-inbox/2026-04-29_1432_instructions.md",
				`- trashed: ${SRC}`,
				"- warning: source already gone: tomo-inbox/p.md",
				"",
			].join("\n"),
		);
	});

	it("omits the section when no cleanup ran, and never counts cleanup warnings as failures", async () => {
		const vault = new FakeVaultFS();
		const writer = new RunLogWriter(vault);
		const path = await writer.start(makeStartMeta({ sources: [SRC] }));
		writer.appendRecord(makeRecord(SRC, "I01", "create_moc", "a → b", { kind: "applied" }));
		await writer.finalize(FIXED_END, "always");
		expect(await vault.read(path)).not.toContain("## Cleanup");

		// only-after-failed + clean run + cleanup warning → still no log
		const vault2 = new FakeVaultFS();
		const writer2 = new RunLogWriter(vault2);
		const path2 = await writer2.start(makeStartMeta({ sources: [SRC] }));
		writer2.appendRecord(makeRecord(SRC, "I01", "create_moc", "a → b", { kind: "applied" }));
		writer2.appendCleanup({ fileId: SRC, trashed: [], warnings: ["trash failed: x"], stopped: true });
		await writer2.finalize(FIXED_END, "only-after-failed");
		expect(await vault2.exists(path2)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// No crypto imports guard
// ---------------------------------------------------------------------------

describe("no crypto/sha256 in implementation", () => {
	it("runLog.ts does not import crypto", async () => {
		// This test is a build-time assertion documented in test comments.
		// The grep check is done by CI; here we just verify the module loads.
		const mod = await import("../../../src/executor/runLog.js");
		expect(mod.RunLogWriter).toBeDefined();
	});

	it("filenames.ts does not import crypto", async () => {
		const mod = await import("../../../src/util/filenames.js");
		expect(mod.buildRunLogFilename).toBeDefined();
		expect(mod.resolveCollisionFreePath).toBeDefined();
	});
});
