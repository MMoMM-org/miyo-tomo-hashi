// Ported from MMoMM-org/obsidian-manabi test/live/harness.ts (MIT). Changes: Hashi seeds as file maps
// (`launch({files, label})`), CDP bound to 127.0.0.1 (story-forge launchArgs), version gate before any
// check with the version line for summary.md, console tap on the main window and on every settings window
// (ADR-7), readiness timeout with diagnose state + evidence, `restart(mutate)` (ADR-4), the Driver,
// HASHI_OBSIDIAN_KEEP, Obsidian's output in the run folder; decisions moved to launchArgs.ts,
// lifecycle.ts and checkHooks.ts (unit-tested), copyVault/demo vault and perf/dev flags dropped.
/**
 * Live harness: launch, restart and close one temporary Obsidian (spec 008 T2.3,
 * SDD Application Data Models — LiveSession, Runtime View steps 3–5).
 *
 * Why this file exists: it is the only place that spawns Obsidian. Each launch
 * gets a temp vault built from a seed file map (fresh plugin build, Hashi
 * enabled, no restricted-mode prompt) and a temp Electron profile listing only
 * that vault, so the owner's Obsidian, profile and vaults are never touched and
 * a running Obsidian is unaffected (CON-4, CON-6). CDP listens on a free port on
 * 127.0.0.1. Thin glue only — every decision is in a pure module; unit tests must
 * never import this file (module-scope env and file-system reads).
 *
 * Usage (one launch per test file, ADR-4):
 *   beforeAll: s = await launch({ label: "bridge", files: buildVault("standard", { bridge }) });
 *   installCheckHooks(() => s);  // inside the describe; `s` is read lazily (launched in beforeAll)
 *   … s.driver.openSettings(); … await s.restart((v) => v.write(DATA_JSON, json)); … await s.close();
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ReviewShots, SettingsWindowLookup, liveLookupDeps } from "./capture";
import { CdpClient, connectWebSocket, listTargets, showsVaultChooser, type CdpTarget } from "./cdp";
import { unexpectedEntries } from "./checkHooks";
import { loadLiveConfig, type LiveConfig } from "./config";
import { createConsoleTap, type ConsoleTap } from "./consoleTap";
import { Driver } from "./driver";
import { createEmergencyCleanup, removeTempDirSync, type EmergencyEntry } from "./emergency";
import { formatConsole, writeEvidence } from "./evidence";
import type { VaultFiles } from "./fixtures";
import { launchPlan, mainTarget, planWindowTargets, windowLabel } from "./launchArgs";
import {
	ENABLE_BY_API,
	ENABLE_BY_FLAG,
	LAYOUT_READY,
	PLUGIN_READY,
	PLUGINS_ON,
	READINESS_STATE,
	TIMEOUTS,
	gateVersion,
	hasExited,
	readinessFailure,
	restartSequence,
	stopProcess,
} from "./lifecycle";
import { captureOutput, type OutputCapture } from "./output";
import type { SettingsState } from "./page";
import { obsidianVersionLine } from "./runLog";
import { freePort } from "./standins";
import { createTempVault, newVaultId, PLUGIN_ID, vaultWriter, writeProfile, type VaultWriter } from "./vault";
import { readMinAppVersion } from "./version";
import { until } from "./wait";
import { sizeWindow } from "./window";

export { installCheckHooks } from "./checkHooks";
export type { VaultWriter } from "./vault";

export const liveConfig: LiveConfig = loadLiveConfig();

export interface LiveSession {
	/** CDP client of the main (vault) window; replaced by `restart`. */
	readonly cdp: CdpClient;
	/** UI actions; replaced by `restart`. */
	readonly driver: Driver;
	readonly vaultDir: string;
	/** Obsidian version under test (user agent), after the version gate. */
	readonly appVersion: string;
	/** One tap for the whole session (marks stay valid across a restart). */
	readonly console: ConsoleTap;
	readonly label: string;
	/** Run output folder (`LiveConfig.outputDir`). */
	readonly outputDir: string;
	/** Temp profile of the current launch. */
	readonly profileDir: string;
	/** Remote-debugging port of the current launch. */
	readonly port: number;
	/** Temp vault and profile stay on disk after close() (HASHI_OBSIDIAN_KEEP=1 or the launch's `keep`). */
	readonly keep: boolean;
	/** Obsidian's stdout/stderr of the current launch (in the run output folder). */
	readonly logFile: string;
	/** Attaches the console tap to newly opened windows and detaches closed ones; returns the extra windows attached. */
	syncWindows(): Promise<number>;
	/**
	 * Quit (SIGTERM → 10 s → SIGKILL), edit the vault, relaunch with a new temp profile.
	 * Its worst case exceeds the 90 s testTimeout: a check calling it passes RESTART_TEST_TIMEOUT_MS (lifecycle.ts).
	 */
	restart(mutate?: (v: VaultWriter) => Promise<void>): Promise<void>;
	/** Resolves once the current launch's Obsidian process exited (quit by the user or killed). */
	readonly exited: Promise<void>;
	/** Quits Obsidian and deletes the temp vault and profile (kept with HASHI_OBSIDIAN_KEEP=1). Safe to call twice. */
	close(): Promise<void>;
}

/** Kills Obsidian and removes temp dirs when the worker exits or gets Ctrl-C before close() (PRD F1 AC3). */
const emergency = createEmergencyCleanup(process, removeTempDirSync);

const removeDir = (dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "launch";

/** `evaluate` that answers null while the page reloads or has no `app` yet. */
async function tryEvaluate<T>(cdp: CdpClient, expression: string): Promise<T | null> {
	try {
		return await cdp.evaluate<T>(expression, { timeoutMs: 5_000 });
	} catch {
		return null;
	}
}

/** Obsidian is gone (exited, or never started): fails a launch wait at once, with the output tail. */
class ObsidianExited extends Error {}

interface AttachedWindow {
	client: CdpClient;
	label: string;
}

class HarnessSession implements LiveSession {
	readonly console: ConsoleTap = createConsoleTap();
	cdp!: CdpClient;
	driver!: Driver;
	appVersion = "unknown";
	profileDir = "";
	port = 0;
	logFile = "";

	private child: ChildProcess | null = null;
	private childExited: Promise<void> = Promise.resolve();
	/** Obsidian's stdout/stderr → `logFile` of the current launch. */
	private output: OutputCapture | null = null;
	/** The spawn error of the current launch (ENOENT, EACCES), reported by findWindow. */
	private spawnFailure: Error | null = null;
	private mainId = "";
	private readonly windows = new Map<string, AttachedWindow>();
	private syncing: Promise<unknown> = Promise.resolve();
	private launches = 0;
	private closing: Promise<void> | null = null;
	/** Read by the emergency handler at exit time: kept current across restarts. */
	private readonly emergencyEntry: EmergencyEntry;
	private readonly unregister: () => void;

	constructor(
		readonly label: string,
		readonly vaultDir: string,
		private readonly cfg: LiveConfig,
	) {
		this.emergencyEntry = {
			kill: () => {
				if (this.child && !hasExited(this.child)) this.child.kill("SIGKILL");
			},
			dirs: cfg.keep ? [] : [vaultDir],
		};
		this.unregister = emergency.register(this.emergencyEntry);
	}

	get exited(): Promise<void> {
		return this.childExited;
	}

	get outputDir(): string {
		return this.cfg.outputDir;
	}

	get keep(): boolean {
		return this.cfg.keep;
	}

	/** New profile, spawn, CDP, readiness, version gate, console tap, driver. */
	async start(minAppVersion: string): Promise<void> {
		const cfg = this.cfg;
		this.profileDir = await realpath(await mkdtemp(path.join(tmpdir(), "hashi-live-profile-")));
		if (!cfg.keep) this.emergencyEntry.dirs.push(this.profileDir);
		this.port = await freePort();
		const plan = launchPlan({ bin: cfg.bin, ...(cfg.asar === undefined ? {} : { asar: cfg.asar }) }, { profileDir: this.profileDir, port: this.port });
		await writeProfile(this.profileDir, { vaultPath: this.vaultDir, vaultId: newVaultId(), asarPath: plan.asarPath });

		await mkdir(cfg.outputDir, { recursive: true });
		this.logFile = path.join(cfg.outputDir, `obsidian-${slug(this.label)}-${++this.launches}.log`);

		this.spawnFailure = null;
		const child = spawn(plan.bin, plan.args, { stdio: ["ignore", "pipe", "pipe"] });
		this.child = child;
		// A spawn failure (ENOENT/EACCES) emits 'error' and never 'exit'. Only that 'error' (no pid) settles
		// it: an 'error' from a failed kill of a running Obsidian does not mean the process is gone.
		this.childExited = new Promise((resolve) => {
			child.once("exit", () => resolve());
			child.on("error", () => {
				if (child.pid === undefined) resolve();
			});
		});
		// `on`, not `once`: a second 'error' (e.g. a failed kill) must not become uncaught.
		child.on("error", (e) => {
			this.spawnFailure ??= new Error(`Cannot start ${plan.bin}: ${e.message}`);
		});
		this.output = captureOutput([child.stdout, child.stderr], createWriteStream(this.logFile));

		const target = await this.findWindow(child);
		this.mainId = target.id;
		const cdp = new CdpClient(await connectWebSocket(target.webSocketDebuggerUrl ?? ""));
		this.cdp = cdp;
		const launchMark = this.console.mark();
		await this.console.attach(cdp, "main");

		await this.ready(cdp, "workspace layout ready", TIMEOUTS.layout, LAYOUT_READY);
		const opened = await cdp.evaluate<string>(`app.vault.adapter.basePath`);
		if (path.resolve(opened) !== this.vaultDir) throw new Error(`Obsidian opened ${opened}, not the temp vault ${this.vaultDir}`);

		// Version gate before any check (F2 AC3, F9 AC1/AC2).
		this.appVersion = gateVersion({
			userAgent: await cdp.evaluate<string>("navigator.userAgent").catch((error: unknown) => {
				this.assertRunning();
				throw error;
			}),
			minAppVersion,
			bin: cfg.bin,
			...(cfg.expectVersion === undefined ? {} : { expectVersion: cfg.expectVersion }),
			...(cfg.asar === undefined ? {} : { asar: cfg.asar }),
		});

		await this.enableCommunityPlugins(cdp);
		await this.ready(cdp, `plugin "${PLUGIN_ID}" ready (check the build in ${cfg.pluginDir})`, TIMEOUTS.plugin, PLUGIN_READY);

		await sizeWindow(cdp, cfg.window).catch((e: unknown) => console.warn(`[obsidian-live] window sizing failed: ${messageOf(e)}`));
		this.driver = new Driver({
			main: cdp,
			lookup: new SettingsWindowLookup(cdp, liveLookupDeps(this.port, this.mainId)),
			vaultDir: this.vaultDir,
			reviewShots: new ReviewShots({ enabled: cfg.reviewShots, dir: path.join(cfg.outputDir, "review") }),
			onSettingsOpened: (state) => this.afterSettingsOpened(state),
		});

		await this.console.collect();
		const startup = unexpectedEntries(this.console.since(launchMark));
		if (startup.length > 0) console.warn(`[obsidian-live] console errors while "${this.label}" started (no check attributed):\n${formatConsole(startup)}`);
		console.log(obsidianVersionLine(this.appVersion));
		console.log(`[obsidian-live] ${this.label}: Obsidian ${this.appVersion} on ${this.vaultDir} (CDP 127.0.0.1:${this.port}); log ${this.logFile}`);
	}

	syncWindows(): Promise<number> {
		const run = this.syncing.then(() => this.syncWindowsNow());
		this.syncing = run.catch(() => undefined);
		return run;
	}

	async restart(mutate?: (v: VaultWriter) => Promise<void>): Promise<void> {
		if (this.closing) throw new Error(`Session "${this.label}" is closed`);
		const minAppVersion = await readPluginMinAppVersion(this.cfg.pluginDir);
		const oldProfile = this.profileDir;
		await restartSequence({
			stop: () => this.stopObsidian(),
			detach: async () => this.dropClients(),
			dropProfile: async () => {
				if (!this.cfg.keep) await removeDir(oldProfile);
			},
			mutate: async () => {
				if (mutate) await mutate(vaultWriter(this.vaultDir));
			},
			start: () => this.start(minAppVersion),
		});
	}

	close(): Promise<void> {
		this.closing ??= (async () => {
			try {
				this.dropClients();
				await this.stopObsidian();
				if (this.cfg.keep) {
					console.log(`[obsidian-live] kept (HASHI_OBSIDIAN_KEEP=1): vault ${this.vaultDir}, profile ${this.profileDir}`);
				} else {
					if (this.profileDir !== "") await removeDir(this.profileDir);
					await removeDir(this.vaultDir);
				}
			} finally {
				this.unregister();
			}
		})();
		return this.closing;
	}

	/** Readiness wait; a timeout throws with the diagnose state and writes launch evidence. */
	private async ready(cdp: CdpClient, what: string, timeoutMs: number, expression: string): Promise<void> {
		try {
			await until(() => this.probe<boolean>(cdp, expression), { timeoutMs, what });
		} catch (error) {
			if (error instanceof ObsidianExited) throw error; // no page left to diagnose
			const state = (await tryEvaluate<unknown>(cdp, READINESS_STATE)) ?? "(no answer from the main window)";
			let evidenceDir: string | undefined;
			try {
				await this.console.collect();
				const result = await writeEvidence({
					outputDir: this.cfg.outputDir,
					title: `launch ${this.label}`,
					screenshots: { main: () => cdp.screenshot() },
					console: this.console.since(0),
					state: () => state,
				});
				evidenceDir = result.dir;
			} catch (evidenceError) {
				console.warn(`[obsidian-live] launch evidence could not be written: ${messageOf(evidenceError)}`);
			}
			throw new Error(readinessFailure({ error, state, logFile: this.logFile, ...(evidenceDir === undefined ? {} : { evidenceDir }) }));
		}
	}

	/**
	 * A fresh profile starts in restricted mode (and may show the trust prompt): set
	 * Obsidian's per-vault flag and reload, so the vault starts trusted, prompt gone
	 * (manabi's proven path). If the flag name differs in this version, the plugin API.
	 */
	private async enableCommunityPlugins(cdp: CdpClient): Promise<void> {
		if (await tryEvaluate<boolean>(cdp, PLUGINS_ON)) return;
		await cdp.evaluate(ENABLE_BY_FLAG);
		const enabled = await until(() => this.probe<boolean>(cdp, PLUGINS_ON), {
			timeoutMs: TIMEOUTS.layout,
			what: "the workspace to come back with community plugins on after the reload",
		}).catch((error: unknown) => {
			if (error instanceof ObsidianExited) throw error;
			return false;
		});
		if (enabled) return;
		await this.ready(cdp, "workspace layout ready", TIMEOUTS.layout, LAYOUT_READY);
		await cdp.evaluate(ENABLE_BY_API);
	}

	/** Throws when Obsidian is gone, so a wait fails at once instead of running into its timeout. */
	private assertRunning(): void {
		const child = this.child;
		if (child === null || !hasExited(child)) return;
		if (child.pid === undefined) throw new ObsidianExited(`${this.spawnFailure?.message ?? `Obsidian did not start (${this.cfg.bin})`}\nOutput:\n${this.tail()}`);
		throw new ObsidianExited(`Obsidian exited during start (code ${String(child.exitCode)}, signal ${String(child.signalCode)})\nOutput:\n${this.tail()}`);
	}

	/** A readiness probe: null while the page reloads, throws once Obsidian exited. */
	private async probe<T>(cdp: CdpClient, expression: string): Promise<T | null> {
		this.assertRunning();
		const value = await tryEvaluate<T>(cdp, expression);
		if (value === null) this.assertRunning();
		return value;
	}

	private tail(): string {
		return this.output?.tail() ?? "(no output)";
	}

	private async findWindow(child: ChildProcess): Promise<CdpTarget> {
		// A failed spawn has no pid and never exits; its 'error' arrives on the next tick.
		if (child.pid === undefined) {
			await new Promise((resolve) => setImmediate(resolve));
			this.assertRunning();
		}
		let lastTargets: CdpTarget[] = [];
		return until(
			async () => {
				this.assertRunning();
				lastTargets = await listTargets(this.port).catch(() => []);
				return mainTarget(lastTargets);
			},
			{ timeoutMs: TIMEOUTS.window, what: "the vault window's CDP target" },
		).catch((error: unknown) => {
			if (error instanceof ObsidianExited) throw error;
			const chooser = showsVaultChooser(lastTargets) ? " Obsidian shows its vault chooser: the temp profile's vault registry was not used." : "";
			throw new Error(`${messageOf(error)}.${chooser}\nTargets: ${JSON.stringify(lastTargets)}\nOutput:\n${this.tail()}`);
		});
	}

	/** After each settings open: a separate settings window gets the console tap (ADR-7). */
	private async afterSettingsOpened(state: SettingsState): Promise<void> {
		if (state.mainDocument !== false) return; // closed, or a modal in the main document
		await until(async () => (await this.syncWindows()) > 0, {
			timeoutMs: TIMEOUTS.settingsWindow,
			intervalMs: 200,
			what: "the settings window's CDP target",
		}).catch((err: unknown) => console.warn(`[obsidian-live] settings window not attached to the console tap: ${messageOf(err)}`));
	}

	private async syncWindowsNow(): Promise<number> {
		if (this.mainId === "" || this.child === null || hasExited(this.child)) return this.windows.size;
		const plan = planWindowTargets(await listTargets(this.port), { mainId: this.mainId, attachedIds: [...this.windows.keys()] });
		for (const id of plan.gone) {
			const gone = this.windows.get(id);
			if (!gone) continue;
			this.console.detach(gone.client); // closed window: nothing left to buffer
			gone.client.close();
			this.windows.delete(id);
		}
		for (const target of plan.added) {
			let client: CdpClient | null = null;
			try {
				client = new CdpClient(await connectWebSocket(target.webSocketDebuggerUrl ?? ""));
				const label = windowLabel([...this.windows.values()].map((w) => w.label));
				await this.console.attach(client, label);
				this.windows.set(target.id, { client, label });
			} catch (err) {
				client?.close();
				console.warn(`[obsidian-live] could not attach the console tap to window "${target.title}" (${target.url}): ${messageOf(err)}`);
			}
		}
		return this.windows.size;
	}

	/** Every CDP client of this launch: the app is quitting, so detaching here leaks nothing. */
	private dropClients(): void {
		this.driver?.lookup.release();
		for (const { client } of this.windows.values()) {
			this.console.detach(client);
			client.close();
		}
		this.windows.clear();
		if (this.cdp) {
			this.console.detach(this.cdp);
			this.cdp.close();
		}
	}

	private async stopObsidian(): Promise<void> {
		const child = this.child;
		if (child) {
			const result = await stopProcess(child);
			if (result === "unkillable") console.warn(`[obsidian-live] Obsidian (pid ${String(child.pid)}) did not exit after SIGKILL`);
		}
		// Listeners off before the log ends: helpers holding the pipes may still write.
		await this.output?.finish();
	}
}

/** minAppVersion of the plugin build under test. */
async function readPluginMinAppVersion(pluginDir: string): Promise<string> {
	const file = path.join(pluginDir, "manifest.json");
	const text = await readFile(file, "utf8").catch(() => {
		throw new Error(`Plugin build not found: ${file} — run npm run build first (or set HASHI_OBSIDIAN_PLUGIN_DIR).`);
	});
	return readMinAppVersion(text);
}

/**
 * Builds the temp vault from `files`, launches Obsidian on it and resolves once
 * Hashi is loaded and the version gate passed. On any failure Obsidian is
 * stopped and the temp files are removed before the error is thrown.
 */
export async function launch(opts: { files: VaultFiles; label: string; keep?: boolean }): Promise<LiveSession> {
	// `keep` overrides HASHI_OBSIDIAN_KEEP for this launch (obsidian:open --keep).
	const cfg: LiveConfig = opts.keep === undefined ? liveConfig : { ...liveConfig, keep: opts.keep };
	if (!cfg.available) throw new Error(`Live Obsidian checks are unavailable: ${cfg.skipReason ?? "unknown reason"}`);
	const minAppVersion = await readPluginMinAppVersion(cfg.pluginDir);
	const vaultDir = await createTempVault(opts.files, { pluginDir: cfg.pluginDir });
	const session = new HarnessSession(opts.label, vaultDir, cfg);
	try {
		await session.start(minAppVersion);
		return session;
	} catch (error) {
		await session.close().catch((cleanupError: unknown) => console.warn("[obsidian-live] cleanup after a failed launch failed:", cleanupError));
		if (error instanceof Error && session.logFile !== "" && !error.message.includes(session.logFile)) error.message += `\nObsidian log: ${session.logFile}`;
		throw error;
	}
}
