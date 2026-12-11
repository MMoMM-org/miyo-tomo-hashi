// Ported from MMoMM-org/obsidian-manabi test/live/harness.ts (MIT). Changes: the process quit ladder,
// readiness expressions, version gate and restart order extracted from the harness into a pure module
// (child process injected), readiness diagnose state and evidence folder in the timeout message.
/**
 * Lifecycle decisions of one live Obsidian launch (spec 008 T2.3, SDD Runtime View).
 *
 * Why this file exists: harness.ts is thin glue that unit tests may not import
 * (module-scope env/FS reads). The parts that decide something — how Obsidian is
 * quit (SIGTERM, 10 s, SIGKILL), in which order a restart happens, how the version
 * gate reads the running version, what "plugin ready" means and what a readiness
 * timeout reports — live here, unit-tested with a fake child process.
 */
import { PLUGIN_ID } from "./vault";
import { versionProblem } from "./version";

/** Time limits of one launch; generous because a cold Electron start on a busy Mac can take a while. */
export const TIMEOUTS = {
	window: 45_000,
	layout: 45_000,
	plugin: 30_000,
	/** SIGTERM → SIGKILL (SDD: 10 s). */
	quit: 10_000,
	kill: 5_000,
	/** A settings window's target appearing in /json/list after the settings opened. */
	settingsWindow: 5_000,
} as const;

/**
 * Worst case of the readiness waits one launch runs in sequence (harness `start`): the vault
 * window's CDP target, workspace layout, community plugins on after the reload, layout again
 * (plugin-API fallback), plugin ready. vitest.obsidian.config.ts `hookTimeout` must exceed it,
 * so a slow launch fails with the harness's diagnose/evidence message, not vitest's hook timeout.
 */
export const LAUNCH_WAITS_MS = TIMEOUTS.window + 3 * TIMEOUTS.layout + TIMEOUTS.plugin;

/** Worst case of `restart`: the quit ladder (SIGTERM, SIGKILL) plus a launch. */
export const RESTART_WAITS_MS = TIMEOUTS.quit + TIMEOUTS.kill + LAUNCH_WAITS_MS;

/**
 * Per-test timeout for a check that calls `LiveSession.restart` in its body: the config's
 * `testTimeout` (90 s, sized for ordinary checks) is shorter than a restart's waits, so such
 * a check passes this as `it(name, fn, RESTART_TEST_TIMEOUT_MS)`. Hooks are covered by the
 * config's `hookTimeout`.
 */
export const RESTART_TEST_TIMEOUT_MS = 270_000;

/** The parts of a `ChildProcess` the quit ladder uses. */
export interface ChildLike {
	/** Undefined when the spawn failed (ENOENT, EACCES): such a child never emits 'exit'. */
	readonly pid?: number | undefined;
	exitCode: number | null;
	signalCode: string | null;
	kill(signal?: NodeJS.Signals): boolean;
	once(event: "exit", cb: () => void): unknown;
}

/** True once the child exited — or never ran at all (failed spawn: no pid, exit/signal code stay null). */
export function hasExited(child: ChildLike): boolean {
	return child.pid === undefined || child.exitCode !== null || child.signalCode !== null;
}

/** True once the child exited, false after `timeoutMs`. */
export function waitForExit(child: ChildLike, timeoutMs: number): Promise<boolean> {
	if (hasExited(child)) return Promise.resolve(true);
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(false), timeoutMs);
		child.once("exit", () => {
			clearTimeout(timer);
			resolve(true);
		});
	});
}

export type StopResult = "not-running" | "terminated" | "killed" | "unkillable";

/** SIGTERM; when Obsidian has not quit after `quitMs`, SIGKILL and wait `killMs`. */
export async function stopProcess(child: ChildLike, timeouts: { quitMs: number; killMs: number } = { quitMs: TIMEOUTS.quit, killMs: TIMEOUTS.kill }): Promise<StopResult> {
	if (hasExited(child)) return "not-running";
	child.kill("SIGTERM");
	if (await waitForExit(child, timeouts.quitMs)) return "terminated";
	child.kill("SIGKILL");
	return (await waitForExit(child, timeouts.killMs)) ? "killed" : "unkillable";
}

export interface RestartSteps {
	/** Quit Obsidian (stopProcess). */
	stop(): Promise<void>;
	/** Close the CDP clients and detach them from the console tap (their windows are gone). */
	detach(): Promise<void>;
	/** Delete the old temp profile (a restart gets a new one). */
	dropProfile(): Promise<void>;
	/** The caller's file edits in the (same) temp vault. */
	mutate(): Promise<void>;
	/** New profile, spawn, CDP, plugin ready, console tap. */
	start(): Promise<void>;
}

/** The restart order of SDD "fresh-seed relaunch": nothing is relaunched after a failed step. */
export async function restartSequence(steps: RestartSteps): Promise<void> {
	await steps.stop();
	await steps.detach();
	await steps.dropProfile();
	await steps.mutate();
	await steps.start();
}

/** `1.15.2` from Obsidian's user agent (`obsidian/x.y.z`), else "unknown" (the gate rejects it). */
export function appVersionFrom(userAgent: string): string {
	return /obsidian\/([\d.]+)/i.exec(userAgent)?.[1] ?? "unknown";
}

export interface GateFacts {
	userAgent: string;
	minAppVersion: string;
	expectVersion?: string;
	asar?: string;
	/** The installer, named in the abort message. */
	bin: string;
}

/** The running version when usable; otherwise throws naming both versions (F2 AC3, F9 AC2). */
export function gateVersion(facts: GateFacts): string {
	const appVersion = appVersionFrom(facts.userAgent);
	const problem = versionProblem({
		appVersion,
		minAppVersion: facts.minAppVersion,
		...(facts.expectVersion === undefined ? {} : { expectVersion: facts.expectVersion }),
		...(facts.asar === undefined ? {} : { asar: facts.asar }),
	});
	if (problem !== null) throw new Error(`${problem} (installer: ${facts.bin})`);
	return appVersion;
}

// ── Readiness (evaluated in the main target) ─────────────────────────

export const LAYOUT_READY = `typeof app !== "undefined" && app.workspace?.layoutReady === true`;
export const PLUGINS_ON = `(${LAYOUT_READY}) && app.plugins.isEnabled() === true`;
/** Hashi's plugin instance exists and finished `onload` (Component `_loaded`). */
export const PLUGIN_READY = `(${PLUGINS_ON}) && app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}] !== undefined && app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]._loaded !== false`;

/** Restricted mode off for this vault (per-profile flag), then a reload — no trust prompt (manabi). */
export const ENABLE_BY_FLAG = `localStorage.setItem("enable-plugin-" + app.appId, "true"); setTimeout(() => location.reload(), 50); true`;
/** Fallback when the flag name differs in this version: the plugin API. */
export const ENABLE_BY_API = `app.plugins.setEnable(true).then(() => app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)})).then(() => true)`;

/** What a readiness timeout reports: where the launch got stuck. */
export const READINESS_STATE = `(() => {
	const a = typeof app === "undefined" ? null : app;
	const p = a && a.plugins ? a.plugins : null;
	return {
		url: location.href,
		hasApp: a !== null,
		layoutReady: a && a.workspace ? a.workspace.layoutReady === true : false,
		pluginsEnabled: p && typeof p.isEnabled === "function" ? p.isEnabled() : null,
		manifest: p && p.manifests ? Object.prototype.hasOwnProperty.call(p.manifests, ${JSON.stringify(PLUGIN_ID)}) : null,
		enabled: p && p.enabledPlugins ? Array.from(p.enabledPlugins) : null,
		loaded: p && p.plugins ? Object.keys(p.plugins) : null,
		vault: a && a.vault && a.vault.adapter ? a.vault.adapter.basePath : null,
		modals: Array.from(document.querySelectorAll(".modal-container .modal-title")).map((e) => e.textContent),
	};
})()`;

export interface ReadinessReport {
	error: unknown;
	/** READINESS_STATE result, or a note when the page did not answer. */
	state: unknown;
	logFile: string;
	evidenceDir?: string;
}

export function readinessFailure(report: ReadinessReport): string {
	const message = report.error instanceof Error ? report.error.message : String(report.error);
	const state = typeof report.state === "string" ? report.state : JSON.stringify(report.state);
	const evidence = report.evidenceDir === undefined ? "(no evidence written)" : report.evidenceDir;
	return `${message}\nDiagnose: ${state}\nEvidence: ${evidence}\nObsidian log: ${report.logFile}`;
}
