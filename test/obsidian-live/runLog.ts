// Ported from MMoMM-org/obsidian-manabi test/live/runLog.ts (MIT). Changes: Hashi output folder
// (config.ts outputDir, shared run stamp) with a fixed `run.log` name, skipped-check notes, the
// Obsidian version line, per-row `summary.md` (rows.ts), no files when Obsidian is unavailable;
// the terminal console filter is dropped; the self-test's discovery block is kept verbatim; the
// run-wide isolation gate (T2.4).
/**
 * Run log and per-row summary of the live Obsidian suite (spec 008 T1.4, SDD ADR-6;
 * PRD F3 AC3, F4 AC2). Registered by path in vitest.obsidian-live.config.ts.
 *
 * Why this file exists: a live run must hand back one folder the maintainer can read
 * or send on — `run.log` (every check with its result, error stacks, suite errors and
 * the checks' console output) and `summary.md` (pass/fail/skip/missing per spec 007
 * checklist row, failure-folder links, and the rows that stay manual, always).
 *
 * It also owns the run-wide isolation gate (isolationGate.ts; T2.4, ADR-8, PRD F1 AC1):
 * `onInit` fingerprints the owner's real files — it runs in the main process before
 * globalSetup and any test file — and `onTestRunEnd` — reported after every file's
 * afterAll closed Obsidian — compares, writes the `Isolation:` lines into summary.md
 * and run.log, prints them and, on a change, sets `process.exitCode = 1` (vitest 4
 * only ever sets the exit code to 1 itself, so the failure survives). One reporter
 * instance per run is the single owner of the gate state; no other module keeps it.
 *
 * Without Obsidian (container, CI) nothing ran, so nothing is written: the banner
 * reporter already printed the skip reason, and an output folder per skipped run
 * would only pile up empty stamps.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Reporter, TestCase, TestModule } from "vitest/node";
import { loadLiveConfig, REPO_ROOT, runStamp, type LiveConfig } from "./config";
import { isDiscoveryLine } from "./discovery";
import { isolationLines, liveIsolationGate, type IsolationGate } from "./isolationGate";
import { aggregate, CHECKLIST_007, failureDirName, loadRegistry, rowsOf, type RowRegistry } from "./rows";

/** Console line the harness prints after launch; the reporter takes the version for the summary header. */
const VERSION_PREFIX = "[obsidian-live] Obsidian version ";

export function obsidianVersionLine(version: string): string {
	return `${VERSION_PREFIX}${version}`;
}

/** Longest console entry kept in the log, so one huge dump cannot swamp it. */
export const MAX_LOG_LINE = 20_000;

export interface SummaryCheck {
	/** The check's title (carries the row ids; names its failure folder). */
	name: string;
	rows: string[];
	state: "pass" | "fail" | "skip";
	reason?: string;
}

export interface SummaryInput {
	version?: string;
	durationMs: number;
	/** Output folder as shown in the header (repo-relative, trailing slash). */
	output: string;
	checks: SummaryCheck[];
	registry: RowRegistry;
	suiteErrors?: number;
	unhandledErrors?: number;
	/** `Isolation:` lines of the run-wide gate (isolationGate.ts `isolationLines`). */
	isolation?: string[];
}

/** `12 s`, `4 min 12 s`. */
export function formatDuration(ms: number): string {
	const total = Math.round(ms / 1000);
	const minutes = Math.floor(total / 60);
	const seconds = total % 60;
	return minutes === 0 ? `${seconds} s` : `${minutes} min ${seconds} s`;
}

/** `summary.md`: header, row counts, FAIL/SKIP/MISSING/PASS lines, manual rows (always). */
export function formatSummary(input: SummaryInput): string {
	const { registry } = input;
	const rows = aggregate(input.checks, registry);
	const rowsWith = (result: string): string[] => [...rows.entries()].filter(([, o]) => o.result === result).map(([id]) => id);
	const count = (result: string): number => rowsWith(result).length;

	const lines: string[] = [
		"# Hashi live run summary",
		"",
		`Obsidian ${input.version ?? "unknown"} · ${formatDuration(input.durationMs)} · output: ${input.output}`,
		"",
		`Rows: ${count("pass")} pass, ${count("fail")} fail, ${count("skip")} skip, ${count("missing")} missing, ${registry.manual.length} manual`,
	];
	const suiteErrors = input.suiteErrors ?? 0;
	const unhandled = input.unhandledErrors ?? 0;
	if (suiteErrors > 0 || unhandled > 0) {
		lines.push("", `Errors: ${suiteErrors} suite errors (beforeAll/afterAll; their checks report as skipped), ${unhandled} unhandled — see run.log`);
	}
	if (input.isolation !== undefined && input.isolation.length > 0) lines.push("", ...input.isolation);

	const items: string[] = [];
	for (const check of input.checks.filter((c) => c.state === "fail")) {
		const folder = `failures/${failureDirName(check.name)}/`;
		const what = check.rows.length > 0 ? check.rows.join(", ") : `(no row) ${check.name}`;
		const reason = check.reason === undefined ? "" : ` (${check.reason})`;
		items.push(`- FAIL ${what} → [${folder}](${folder})${reason}`);
	}
	for (const id of rowsWith("skip")) {
		const reasons = rows.get(id)?.reasons ?? [];
		items.push(`- SKIP ${id}${reasons.length > 0 ? ` (${reasons.join("; ")})` : ""}`);
	}
	if (count("missing") > 0) items.push(`- MISSING ${rowsWith("missing").join(", ")}`);
	if (count("pass") > 0) items.push(`- PASS ${rowsWith("pass").join(", ")}`);
	if (items.length > 0) lines.push("", ...items);

	lines.push("", `Manual: ${registry.manual.join(", ")}`, "");
	return lines.join("\n");
}

export interface RunLogOptions {
	/** Default: this process's live config, read when the run starts. */
	config?: Pick<LiveConfig, "available" | "outputDir">;
	/** Default: the spec 007 checklist, read when the run ends. */
	registry?: RowRegistry;
	/** Base of the output path shown in the summary (default: the repo root). */
	repoRoot?: string;
	now?: () => Date;
	/** Prints a line to the terminal (default: stdout). */
	announce?: (line: string) => void;
	/** Run-wide isolation gate (default: the owner's real files, built in onInit for a live run). */
	gate?: IsolationGate;
}

type ErrorLike = { message: string; stack?: string };

export default class LiveRunReporter implements Reporter {
	private readonly options: RunLogOptions;
	private readonly now: () => Date;
	private readonly announce: (line: string) => void;
	private readonly checks: SummaryCheck[] = [];
	private readonly counts = { passed: 0, failed: 0, skipped: 0 };
	private outputDir: string | undefined;
	private startedAt = 0;
	private version: string | undefined;
	private suiteErrors = 0;
	private gate: IsolationGate | undefined;

	constructor(options: RunLogOptions = {}) {
		this.options = options;
		this.now = options.now ?? (() => new Date());
		this.announce = options.announce ?? ((line) => void process.stdout.write(`${line}\n`));
	}

	/**
	 * Creates the log and fingerprints the owner's files when the run starts; stays
	 * inactive (writes nothing, guards nothing) when Obsidian is unavailable.
	 */
	async onInit(): Promise<void> {
		const config = this.options.config ?? defaultConfig();
		if (!config.available) return;
		const started = this.now();
		this.startedAt = started.getTime();
		this.outputDir = config.outputDir;
		mkdirSync(this.outputDir, { recursive: true });
		writeFileSync(this.runLog(), `# Hashi live run ${started.toISOString()}\n# node ${process.version}, ${process.platform}\n`);
		this.announce(`[obsidian-live] run log: ${this.runLog()}`);
		this.gate = this.options.gate ?? liveIsolationGate(config);
		await this.gate.before();
	}

	onTestModuleStart(module: TestModule): void {
		this.append(`\n== ${path.relative(process.cwd(), module.moduleId)}`);
	}

	/**
	 * Errors of the file itself and of its suites (a failing beforeAll or afterAll):
	 * vitest then reports the tests as skipped, so without this the reason would not be in the log.
	 */
	onTestModuleEnd(module: TestModule): void {
		const sources: Array<{ name: string; errors: ReadonlyArray<ErrorLike> }> = [
			{ name: path.relative(process.cwd(), module.moduleId), errors: module.errors() },
			...[...module.children.allSuites()].map((suite) => ({ name: suite.fullName, errors: suite.errors() })),
		];
		for (const { name, errors } of sources) {
			for (const error of errors) {
				this.suiteErrors++;
				this.append(`SUITE ERROR ${name} (its tests are reported as skipped)\n${indent(error.stack ?? error.message)}`);
			}
		}
	}

	onUserConsoleLog(log: { content: string; type: string }): void {
		const content = log.content.replace(/\n$/, "");
		if (content.startsWith(VERSION_PREFIX)) this.version = content.slice(VERSION_PREFIX.length).trim();
		// The self-test's discovery block (discovery.ts, ADR-11) goes in verbatim, so T5.2 can grep it.
		if (isDiscoveryLine(content)) return this.append(content);
		this.append(`  [${log.type}] ${capLine(content)}`);
	}

	onTestCaseResult(testCase: TestCase): void {
		const result = testCase.result();
		const state = result.state === "passed" || result.state === "failed" ? result.state : "skipped";
		this.counts[state]++;
		const errors: ReadonlyArray<ErrorLike> = result.errors ?? [];
		const note = result.state === "skipped" ? result.note : undefined;
		const reason = state === "failed" ? firstLine(errors[0]?.message) : note;
		const check: SummaryCheck = { name: testCase.name, rows: rowsOf(testCase.name), state: STATE[state] };
		if (reason !== undefined && reason !== "") check.reason = reason;
		this.checks.push(check);

		const duration = testCase.diagnostic()?.duration;
		const time = duration === undefined ? "" : ` (${Math.round(duration)} ms)`;
		const noteText = note === undefined || note === "" ? "" : ` (${note})`;
		this.append(`${state.toUpperCase()} ${testCase.fullName}${time}${noteText}`);
		for (const error of errors) this.append(indent(error.stack ?? error.message));
	}

	async onTestRunEnd(_modules: ReadonlyArray<TestModule>, errors: ReadonlyArray<ErrorLike>): Promise<void> {
		if (this.outputDir === undefined) return;
		const isolation = await this.gate?.after();
		const isolationText = isolation === null || isolation === undefined ? [] : isolationLines(isolation);
		if (isolation?.ok === false) process.exitCode = 1;
		for (const error of errors) this.append(`UNHANDLED ${indent(error.stack ?? error.message)}`);
		const { passed, failed, skipped } = this.counts;
		const extra = [
			this.suiteErrors > 0 ? `${this.suiteErrors} suite errors (beforeAll/afterAll)` : "",
			errors.length > 0 ? `${errors.length} unhandled errors` : "",
		].filter((part) => part !== "");
		const totals = [`${passed} passed, ${failed} failed, ${skipped} skipped`, ...extra].join(", ");
		this.append(`\n# ${totals}`);
		if (isolationText.length > 0) this.append(isolationText.join("\n"));

		const repoRoot = this.options.repoRoot ?? REPO_ROOT;
		const summaryInput: SummaryInput = {
			durationMs: this.now().getTime() - this.startedAt,
			output: `${path.relative(repoRoot, this.outputDir).split(path.sep).join("/")}/`,
			checks: this.checks,
			registry: this.options.registry ?? loadRegistry(path.join(repoRoot, CHECKLIST_007)),
			suiteErrors: this.suiteErrors,
			unhandledErrors: errors.length,
		};
		if (this.version !== undefined) summaryInput.version = this.version;
		if (isolationText.length > 0) summaryInput.isolation = isolationText;
		const summaryFile = path.join(this.outputDir, "summary.md");
		writeFileSync(summaryFile, formatSummary(summaryInput));
		for (const line of isolationText) this.announce(`[obsidian-live] ${line}`);
		this.announce(`[obsidian-live] ${totals}. Summary: ${summaryFile}`);
	}

	private runLog(): string {
		return path.join(this.outputDir ?? "", "run.log");
	}

	private append(text: string): void {
		if (this.outputDir === undefined) return;
		appendFileSync(this.runLog(), `${text}\n`);
	}
}

const STATE = { passed: "pass", failed: "fail", skipped: "skip" } as const;

/** The live config of this run; fixes the shared run stamp first, as globalSetup does, so all writers agree. */
function defaultConfig(): LiveConfig {
	process.env["HASHI_OBSIDIAN_RUN_STAMP"] ??= runStamp(new Date());
	return loadLiveConfig();
}

function firstLine(text: string | undefined): string | undefined {
	return text?.split("\n")[0];
}

function capLine(text: string): string {
	return text.length <= MAX_LOG_LINE ? text : `${text.slice(0, MAX_LOG_LINE)}… [${text.length - MAX_LOG_LINE} more characters cut]`;
}

function indent(text: string): string {
	return text
		.split("\n")
		.map((line) => `    ${line}`)
		.join("\n");
}
