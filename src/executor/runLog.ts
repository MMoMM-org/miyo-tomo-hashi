/**
 * RunLogWriter — writes per-run Markdown log files into the tomo-inbox folder.
 *
 * API:
 *   start(meta)                 → reserve a non-colliding path; return it (NO file write)
 *   appendRecord(record)        → buffer one ActionRecord
 *   appendValidationFailure(f)  → buffer a validation-only failure for a file
 *   appendCleanup(report)       → buffer an opt-in cleanup report (#146)
 *   finalize(endedAt, retention) → create the file once with full content (or nothing, per retention)
 *
 * Write-once lifecycle: the run log is created in a single vault.create() call
 * at finalize(), never before. The pre-write-once design wrote a placeholder in
 * start() and overwrote it in finalize() — so an aborted run (cancel, exception,
 * hard kill) left the placeholder behind as a 190-byte "ghost" log (started set,
 * ended empty, totals: {}, empty body). Deferring all file I/O to finalize()
 * means an aborted run leaves no file at all, and a single create() (instead of
 * create-placeholder + process-overwrite) halves the modify events that external
 * frontmatter automators (Linter, MetaEdit) race against — the race that could
 * clobber a finalized log back to its placeholder.
 *
 * No crypto, no obsidian imports.
 *
 * [ref: PRD/F7; SDD/ADR-8; T4.3]
 */

import type { VaultFS } from "../vault/VaultFS.js";
import type { ActionRecord, ExecutionMode } from "./state.js";
import type { CleanupReport } from "./fullApplyCleanup.js";
import { buildRunLogFilename, resolveCollisionFreePath } from "../util/filenames.js";

export type RunLogRetention = "always" | "only-after-failed";

/**
 * Bump on any breaking change to the run-log frontmatter or table shape
 * (review M16). Future tooling (Tomo, Kokoro, dashboards) keys on this
 * to detect and adapt to format changes; missing it would force silent
 * parse-on-best-effort.
 */
const LOG_FORMAT_VERSION = 1;

/**
 * Informational pointer to the Instruction Fixer (spec-006, ADR-8, T4.3).
 * Pointer only — no link, no click-to-open; the run log is a plain-text
 * artifact and the Fixer is opened via the command, not from here.
 */
const FIXER_POINTER_LINE =
	"Errors can be viewed and repaired in the Instruction Fixer (command: 'Open instruction fixer').";

export interface RunLogStartMeta {
	readonly inboxFolder: string;
	readonly startedAt: Date;
	readonly mode: ExecutionMode;
	readonly sources: readonly string[];
	/**
	 * Set for a run of ONE action of a set (spec 009 ADR-6, "Apply anyway"):
	 * the id of that action. Such a log holds one row and says nothing about
	 * the set's other actions, so a reader must not take it for the last run
	 * of the set — `outcomeSource` lays it over that run instead.
	 */
	readonly singleAction?: string;
}

export interface ValidationFailure {
	readonly fileId: string;
	readonly message: string;
}

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

type BufferedEntry =
	| {
			readonly kind: "record";
			readonly record: ActionRecord;
			// Optional after-hook failure attached to this record (review M18).
			// Pre-fix the executor synthesized a pseudo-record with id
			// `${id}-after-hook` and pushed it as a separate row — read like
			// two outcomes for one action. Now stays a single row with the
			// hook reason concatenated into the error column.
			readonly afterHookFailure?: { readonly reason: string };
			// Free-form note from a hook's "messages" outcome (review L11).
			// Pre-fix these went to console only; users had no way to diagnose
			// hook info/warnings from the run log.
			readonly hookNote?: string;
	  }
	| { readonly kind: "validation"; readonly failure: ValidationFailure };

// ---------------------------------------------------------------------------
// RunLogWriter
// ---------------------------------------------------------------------------

export class RunLogWriter {
	private readonly vault: VaultFS;
	private logPath: string | null = null;
	private meta: RunLogStartMeta | null = null;
	private readonly entries: BufferedEntry[] = [];
	// Kept apart from `entries`: cleanup is not an action outcome, so it must
	// never feed the totals or the only-after-failed retention gate.
	private readonly cleanups: CleanupReport[] = [];

	constructor(vault: VaultFS) {
		this.vault = vault;
	}

	async start(meta: RunLogStartMeta): Promise<string> {
		this.meta = meta;
		const baseFilename = buildRunLogFilename(meta.startedAt);
		const path = await resolveCollisionFreePath(this.vault, meta.inboxFolder, baseFilename);
		this.logPath = path;

		// Write-once: no file is created here. The path is reserved (resolved
		// against the inbox's current contents) and returned so the UI/summary
		// can reference it; the file itself is created in finalize(). See the
		// module header for why the placeholder was removed.
		return path;
	}

	appendRecord(
		record: ActionRecord,
		opts?: {
			afterHookFailure?: { reason: string };
			hookNote?: string;
		},
	): void {
		this.entries.push({
			kind: "record",
			record,
			...(opts?.afterHookFailure !== undefined
				? { afterHookFailure: opts.afterHookFailure }
				: {}),
			...(opts?.hookNote !== undefined ? { hookNote: opts.hookNote } : {}),
		});
	}

	appendValidationFailure(failure: ValidationFailure): void {
		this.entries.push({ kind: "validation", failure });
	}

	appendCleanup(report: CleanupReport): void {
		this.cleanups.push(report);
	}

	async finalize(endedAt: Date, retention: RunLogRetention): Promise<void> {
		if (this.logPath === null || this.meta === null) {
			throw new Error("RunLogWriter.finalize called before start");
		}

		// Retention gate first — under write-once, a suppressed log is simply
		// never created (the pre-write-once design created a placeholder in
		// start() and trashed it here). Nothing to keep → no file, no I/O.
		if (!keepsLog(retention, computeTotals(this.entries))) return;

		const content = renderLog(this.meta, endedAt, this.entries, this.cleanups);
		await this.vault.create(this.logPath, content);
	}
}

// ---------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------

function renderLog(
	meta: RunLogStartMeta,
	endedAt: Date,
	entries: readonly BufferedEntry[],
	cleanups: readonly CleanupReport[],
): string {
	const totals = computeTotals(entries);
	const front = renderFrontmatter(meta, endedAt, totals);
	const body = renderBody(meta.sources, entries);
	const cleanup = cleanups.length > 0 ? `\n${renderCleanup(cleanups)}` : "";
	return `${front}\n# Hashi run log\n\n${FIXER_POINTER_LINE}\n\n${body}${cleanup}`;
}

// Bulleted, not tabled: outcomeSource reads `|` rows under `## <source>` and
// stops at the next `## ` — this section must never look like action rows.
// Paths and warnings only (Constitution L2: metadata, never note content).
function renderCleanup(cleanups: readonly CleanupReport[]): string {
	const lines = ["## Cleanup", ""];
	for (const c of cleanups) {
		lines.push(`### ${c.fileId}`, "");
		for (const path of c.trashed) lines.push(`- trashed: ${path}`);
		for (const warning of c.warnings) lines.push(`- warning: ${warning}`);
		lines.push("");
	}
	return lines.join("\n");
}

function renderFrontmatter(
	meta: RunLogStartMeta,
	endedAt: Date | null,
	totals: Totals | null,
): string {
	const startIso = formatIso(meta.startedAt);
	const endIso = endedAt !== null ? formatIso(endedAt) : "";
	const sourcesYaml = meta.sources.map((s) => `  - ${s}`).join("\n");

	const totalsYaml =
		totals !== null
			? [
					`  applied: ${totals.applied}`,
					`  skipped-already: ${totals["skipped-already"]}`,
					`  skipped-dependency: ${totals["skipped-dependency"]}`,
					`  skipped-cancelled: ${totals["skipped-cancelled"]}`,
					`  failed: ${totals.failed}`,
			  ].join("\n")
			: "  {}";

	return [
		"---",
		`log_format_version: ${LOG_FORMAT_VERSION}`,
		// Top-level, not under `totals`: by the version policy of Kokoro
		// ADR-014 a new `totals` key needs a version bump, a new optional
		// top-level field does not. Always written, `0` included.
		`refused: ${totals?.refused ?? 0}`,
		// Optional and top-level for the same reason; a run of the whole set
		// omits it, so the logs of such runs are byte-identical to before.
		...(meta.singleAction !== undefined ? [`single_action: ${meta.singleAction}`] : []),
		// Run-logs land in the ingested inbox folder Tomo's /inbox scans.
		// This producer-declared flag is the Tomo↔Hashi contract: Tomo's
		// Step 2b skip-flag pre-filter marks the item done without
		// classifying, so the audit artifact never becomes a note proposal.
		"tomo_skip_inbox_analysis: true",
		`started: ${startIso}`,
		`ended:   ${endIso}`,
		`mode: ${meta.mode}`,
		"sources:",
		sourcesYaml,
		"totals:",
		totalsYaml,
		"---",
	].join("\n");
}

function renderBody(
	sources: readonly string[],
	entries: readonly BufferedEntry[],
): string {
	// M9: pre-group entries once (O(E)). Pre-fix did entries.filter per
	// source (O(S*E)) plus another full scan for "extra" file ids. Map
	// preserves insertion order so the orphan loop stays deterministic.
	const byFile = new Map<string, BufferedEntry[]>();
	for (const e of entries) {
		const id = entryFileId(e);
		const list = byFile.get(id) ?? [];
		list.push(e);
		byFile.set(id, list);
	}

	const sections: string[] = [];
	const seen = new Set<string>();

	for (const fileId of sources) {
		seen.add(fileId);
		const fileEntries = byFile.get(fileId) ?? [];
		sections.push(renderFileSection(fileId, fileEntries));
	}

	// Edge-case guard: files that appear in entries but not in sources.
	for (const [fileId, fileEntries] of byFile) {
		if (seen.has(fileId)) continue;
		sections.push(renderFileSection(fileId, fileEntries));
	}

	return sections.join("\n");
}

function renderFileSection(
	fileId: string,
	entries: readonly BufferedEntry[],
): string {
	const hasValidationFailure = entries.some((e) => e.kind === "validation");
	const heading = hasValidationFailure
		? `## ${fileId} (validation failed)`
		: `## ${fileId}`;

	const header = "| I##  | kind | summary | outcome | error |";
	const divider = "|------|------|---------|---------|-------|";
	const rows = entries.map((e) => renderEntryRow(e));

	return [heading, "", header, divider, ...rows, ""].join("\n");
}

// Markdown-table cells terminate at `|`. Escape literal pipes anywhere
// they may appear in user-derived strings (review M5). bb7d6fb fixed
// idCell only; summary/error/depNote can also carry pipes (alias
// separators in wikilinks, exception messages mentioning regex unions).
// Newlines (review round 2 / L15) also break the table — a hook-emitted
// `info` or `warnings` string carrying \n would terminate the row early
// and leave trailing pipe-free text outside the table; collapse to
// single space before pipe-escape so the row stays valid Markdown.
function escapeCell(s: string): string {
	return s.replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");
}

function renderEntryRow(entry: BufferedEntry): string {
	if (entry.kind === "validation") {
		const msg = entry.failure.message;
		return `| — | — | (validation failure) | failed | ${escapeCell(msg)} |`;
	}

	const { id, kind, summary, outcome } = entry.record;
	const outcomeStr = outcome !== null ? outcome.kind : "pending";
	const baseError =
		outcome !== null && outcome.kind === "failed" ? outcome.reason : "";
	const depNote =
		outcome !== null && outcome.kind === "skipped-dependency"
			? ` (dependsOn: ${outcome.dependsOn})`
			: "";
	// M18: fold the after-hook failure (if any) into the same row's error
	// column. Outcome stays as the handler's outcome (e.g., "applied")
	// because the after-hook ran AFTER the vault commit and doesn't
	// invalidate it; the failure is recorded but does not flip the row's
	// outcome.
	let error = baseError;
	if (entry.afterHookFailure !== undefined) {
		const hookErr = `after-hook failed: ${entry.afterHookFailure.reason}`;
		error = error !== "" ? `${error}; ${hookErr}` : hookErr;
	}
	if (entry.hookNote !== undefined && entry.hookNote !== "") {
		// L11: surface hook info/warnings from "messages" outcomes.
		const note = `hook note: ${entry.hookNote}`;
		error = error !== "" ? `${error}; ${note}` : note;
	}

	const idCell = renderIdCell(id);
	return `| ${idCell} | ${kind} | ${escapeCell(summary)} | ${escapeCell(outcomeStr + depNote)} | ${escapeCell(error)} |`;
}

/**
 * ADR-8 (T4.3): the I## column is always plain text. The pre-fix wikilink to
 * the source's `.md` peer heading (`[[<peerStem>#<heading>|<id>]]`) was
 * malformed whenever the heading text itself contained nested `[[ ]]`
 * (Tomo confirm #4 = drop the deep-link). `outcomeSource.parseIdCell`
 * (Phase 2) still parses the legacy wikilink form — logs already in users'
 * vaults keep it forever — but this producer never emits it again.
 */
function renderIdCell(id: string): string {
	return id;
}

function entryFileId(entry: BufferedEntry): string {
	return entry.kind === "record" ? entry.record.fileId : entry.failure.fileId;
}

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

interface Totals {
	applied: number;
	"skipped-already": number;
	"skipped-dependency": number;
	"skipped-cancelled": number;
	/** Every failed outcome, guard refusals included (a refusal IS a failure). */
	failed: number;
	/**
	 * The subset of `failed` that are guard refusals — never added on top.
	 * Counted with the totals, but rendered as its own top-level frontmatter
	 * field, never as a key of the `totals:` block (Kokoro ADR-014).
	 */
	refused: number;
}

/**
 * Retention predicate. `only-after-failed` keeps the log of any run with a
 * failed outcome. A refusal-only run must keep its log (it is the user's only
 * record of what was refused), so refusals are named here on their own: the
 * log survives even if `failed` ever stops counting them.
 */
function keepsLog(retention: RunLogRetention, totals: Totals): boolean {
	if (retention === "always") return true;
	return totals.failed > 0 || totals.refused > 0;
}

function computeTotals(entries: readonly BufferedEntry[]): Totals {
	const t: Totals = {
		applied: 0,
		"skipped-already": 0,
		"skipped-dependency": 0,
		"skipped-cancelled": 0,
		failed: 0,
		refused: 0,
	};

	for (const entry of entries) {
		if (entry.kind === "validation") {
			t.failed++;
			continue;
		}
		const { outcome } = entry.record;
		if (outcome === null) continue;
		switch (outcome.kind) {
			case "applied": t.applied++; break;
			case "skipped-already": t["skipped-already"]++; break;
			case "skipped-dependency": t["skipped-dependency"]++; break;
			case "skipped-cancelled": t["skipped-cancelled"]++; break;
			case "failed":
				t.failed++;
				// The marker decides, never the reason text.
				if (outcome.refusal !== undefined) t.refused++;
				break;
		}
	}

	return t;
}

// ---------------------------------------------------------------------------
// Date formatting
// ---------------------------------------------------------------------------

function formatIso(d: Date): string {
	const year = String(d.getFullYear());
	const month = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	const hours = String(d.getHours()).padStart(2, "0");
	const minutes = String(d.getMinutes()).padStart(2, "0");
	const seconds = String(d.getSeconds()).padStart(2, "0");
	return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
}
