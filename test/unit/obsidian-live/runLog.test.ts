// @vitest-environment node
/**
 * Live run log and per-row summary (spec 008 T1.4, SDD ADR-6, PRD F3 AC3, F4 AC2):
 * the reporter writes every result, error and console line to `run.log` and a
 * per-row `summary.md` (manual rows always listed) into the run's output folder.
 */
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TestCase, TestModule } from "vitest/node";
import { DISCOVERY_PREFIX, discoveryBlock } from "../../obsidian-live/discovery";
import type { RowRegistry } from "../../obsidian-live/rows";
import LiveRunReporter, {
	formatDuration,
	formatSummary,
	MAX_LOG_LINE,
	obsidianVersionLine,
	type SummaryCheck,
} from "../../obsidian-live/runLog";

const REG: RowRegistry = {
	all: ["1.5", "6.3", "6.4", "6.5", "7.2", "7.4", "7.9", "9.7", "10.2"],
	manual: ["6.3", "6.4", "6.5", "10.2"],
	automatable: ["1.5", "7.2", "7.4", "7.9", "9.7"],
};

let root: string;
let outputDir: string;

beforeEach(async () => {
	root = await mkdtemp(path.join(tmpdir(), "hashi-live-log-"));
	outputDir = path.join(root, "test", "obsidian-live", "output", "20261210-091200");
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

type Err = { message: string; stack?: string };

function testCase(name: string, state: string, extra: { errors?: Err[]; note?: string; duration?: number } = {}): TestCase {
	return {
		name,
		fullName: `suite > ${name}`,
		result: () => ({ state, errors: extra.errors ?? (state === "failed" ? [] : undefined), note: extra.note }),
		diagnostic: () => (extra.duration === undefined ? undefined : { duration: extra.duration }),
	} as unknown as TestCase;
}

function clock(...isoTimes: string[]): () => Date {
	let i = 0;
	return () => new Date(isoTimes[Math.min(i++, isoTimes.length - 1)] ?? 0);
}

describe("formatDuration", () => {
	it("prints seconds below a minute and minutes plus seconds above", () => {
		expect(formatDuration(0)).toBe("0 s");
		expect(formatDuration(12_400)).toBe("12 s");
		expect(formatDuration(252_000)).toBe("4 min 12 s");
		expect(formatDuration(120_000)).toBe("2 min 0 s");
	});
});

describe("formatSummary", () => {
	const checks: SummaryCheck[] = [
		{ name: "[007 7.4] status shows 1 client", rows: ["7.4"], state: "pass" },
		{ name: "[007 7.2] port locked", rows: ["7.2"], state: "skip", reason: "port 23027 in use" },
		{ name: "[007 1.5, 7.9] open/switch/close", rows: ["1.5", "7.9"], state: "fail", reason: "Timed out" },
	];

	it("reproduces the SDD trace: header, FAIL with folder link, SKIP with reason, MISSING, manual", () => {
		const md = formatSummary({ version: "1.15.0", durationMs: 252_000, output: "test/obsidian-live/output/20261210-091200/", checks, registry: REG });
		expect(md).toContain("Obsidian 1.15.0 · 4 min 12 s · output: test/obsidian-live/output/20261210-091200/");
		expect(md).toContain("- FAIL 1.5, 7.9 → [failures/1.5-open-switch-close/](failures/1.5-open-switch-close/) (Timed out)");
		expect(md).toContain("- SKIP 7.2 (port 23027 in use)");
		expect(md).toContain("- MISSING 9.7");
		expect(md).toContain("- PASS 7.4");
		expect(md).toContain("Manual: 6.3, 6.4, 6.5, 10.2");
		expect(md).toContain("Rows: 1 pass, 2 fail, 1 skip, 1 missing, 4 manual");
	});

	it("lists the manual rows and every automatable row as missing for a run without checks", () => {
		const md = formatSummary({ durationMs: 1_000, output: "out/", checks: [], registry: REG });
		expect(md).toContain("Obsidian unknown · 1 s · output: out/");
		expect(md).toContain("- MISSING 1.5, 7.2, 7.4, 7.9, 9.7");
		expect(md).toContain("Manual: 6.3, 6.4, 6.5, 10.2");
		expect(md).not.toContain("FAIL");
	});

	it("links failed checks without a row id and names suite and unhandled errors", () => {
		const md = formatSummary({
			durationMs: 1_000,
			output: "out/",
			checks: [{ name: "self-test: discovery", rows: [], state: "fail", reason: "boom" }],
			registry: REG,
			suiteErrors: 1,
			unhandledErrors: 2,
		});
		expect(md).toContain("- FAIL (no row) self-test: discovery → [failures/self-test-discovery/](failures/self-test-discovery/) (boom)");
		expect(md).toContain("Errors: 1 suite errors (beforeAll/afterAll; their checks report as skipped), 2 unhandled — see run.log");
	});
});

describe("LiveRunReporter", () => {
	function reporter(available: boolean, announce: (line: string) => void = () => undefined, now = clock("2026-12-10T09:12:00Z")): LiveRunReporter {
		return new LiveRunReporter({ config: { available, outputDir }, registry: REG, repoRoot: root, now, announce });
	}

	it("writes run.log and summary.md into the output folder of a live run", async () => {
		const said: string[] = [];
		const r = reporter(true, (l) => void said.push(l), clock("2026-12-10T09:12:00Z", "2026-12-10T09:16:12Z"));
		expect(existsSync(outputDir), "nothing written before the run starts").toBe(false);

		r.onInit();
		r.onTestModuleStart({ moduleId: path.join(process.cwd(), "test/obsidian-live/settings-bridge.test.ts") } as TestModule);
		r.onUserConsoleLog({ content: `${obsidianVersionLine("1.15.0")}\n`, type: "stdout" });
		r.onUserConsoleLog({ content: "probe: settings window separate\n", type: "stdout" });
		r.onTestCaseResult(testCase("[007 7.4] status shows 1 client", "passed", { duration: 1234.4 }));
		r.onTestCaseResult(testCase("[007 7.2] port locked", "skipped", { note: "port 23027 in use" }));
		r.onTestCaseResult(
			testCase("[007 1.5, 7.9] open/switch/close", "failed", { errors: [{ message: "Timed out\nmore", stack: "Error: Timed out\n    at x.ts:1" }] }),
		);
		r.onTestModuleEnd({
			moduleId: path.join(process.cwd(), "test/obsidian-live/settings-bridge.test.ts"),
			errors: () => [],
			children: { allSuites: () => [][Symbol.iterator]() },
		} as unknown as TestModule);
		r.onTestRunEnd([], []);

		const log = await readFile(path.join(outputDir, "run.log"), "utf8");
		expect(log).toContain("# Hashi live run 2026-12-10T09:12:00.000Z");
		expect(log).toContain(`== ${path.join("test", "obsidian-live", "settings-bridge.test.ts")}`);
		expect(log).toContain("  [stdout] probe: settings window separate\n");
		expect(log).toContain("PASSED suite > [007 7.4] status shows 1 client (1234 ms)");
		expect(log).toContain("SKIPPED suite > [007 7.2] port locked (port 23027 in use)");
		expect(log).toContain("FAILED suite > [007 1.5, 7.9] open/switch/close\n    Error: Timed out\n        at x.ts:1");
		expect(log).toContain("# 1 passed, 1 failed, 1 skipped");

		const summary = await readFile(path.join(outputDir, "summary.md"), "utf8");
		expect(summary).toContain("Obsidian 1.15.0 · 4 min 12 s · output: test/obsidian-live/output/20261210-091200/");
		expect(summary).toContain("- FAIL 1.5, 7.9 → [failures/1.5-open-switch-close/](failures/1.5-open-switch-close/) (Timed out)");
		expect(summary).toContain("- SKIP 7.2 (port 23027 in use)");
		expect(summary).toContain("- MISSING 9.7");
		expect(summary).toContain("Manual: 6.3, 6.4, 6.5, 10.2");

		expect(said).toEqual([
			`[obsidian-live] run log: ${path.join(outputDir, "run.log")}`,
			`[obsidian-live] 1 passed, 1 failed, 1 skipped. Summary: ${path.join(outputDir, "summary.md")}`,
		]);
	});

	it("records suite and unhandled errors", async () => {
		const r = reporter(true);
		r.onInit();
		r.onTestModuleEnd({
			moduleId: path.join(process.cwd(), "test/obsidian-live/a.test.ts"),
			errors: () => [],
			children: { allSuites: () => [{ fullName: "007 IDE bridge", errors: () => [{ message: "launch failed", stack: "Error: launch failed" }] }][Symbol.iterator]() },
		} as unknown as TestModule);
		r.onTestRunEnd([], [{ message: "boom" }]);
		const log = await readFile(path.join(outputDir, "run.log"), "utf8");
		expect(log).toContain("SUITE ERROR 007 IDE bridge (its tests are reported as skipped)\n    Error: launch failed");
		expect(log).toContain("UNHANDLED     boom");
		expect(log).toContain("# 0 passed, 0 failed, 0 skipped, 1 suite errors (beforeAll/afterAll), 1 unhandled errors");
		const summary = await readFile(path.join(outputDir, "summary.md"), "utf8");
		expect(summary).toContain("Errors: 1 suite errors");
	});

	it("cuts a console entry over the line cap", async () => {
		const r = reporter(true);
		r.onInit();
		r.onUserConsoleLog({ content: "x".repeat(MAX_LOG_LINE + 5), type: "stdout" });
		const log = await readFile(path.join(outputDir, "run.log"), "utf8");
		expect(log).toContain(`${"x".repeat(MAX_LOG_LINE)}… [5 more characters cut]`);
		expect(log).not.toContain("x".repeat(MAX_LOG_LINE + 1));
	});

	it("writes the self-test's discovery block verbatim (unindented, one line per probe) for T5.2", async () => {
		const r = reporter(true);
		r.onInit();
		const block = discoveryBlock({ drag: { ok: true, value: { via: "mouse", attempts: 1, tried: [] } } });
		r.onUserConsoleLog({ content: `${block}\n`, type: "stdout" });
		const log = await readFile(path.join(outputDir, "run.log"), "utf8");
		expect(log).toContain(`\n${block}\n`);
		expect(log).not.toContain(`[stdout] ${DISCOVERY_PREFIX}`);
	});

	it("writes nothing and announces nothing when Obsidian is unavailable (container, CI)", () => {
		const said: string[] = [];
		const r = reporter(false, (l) => void said.push(l));
		r.onInit();
		r.onTestCaseResult(testCase("[007 7.4] x", "skipped"));
		r.onUserConsoleLog({ content: "hi", type: "stdout" });
		r.onTestRunEnd([], []);
		expect(existsSync(path.join(root, "test"))).toBe(false);
		expect(said).toEqual([]);
	});
});
