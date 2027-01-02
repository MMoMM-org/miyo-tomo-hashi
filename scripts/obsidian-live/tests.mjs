// The command "test": the live tests with vitest in an Obsidian that obsidian-e2e starts.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { basename, join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { EXIT_FAILED, LIMITS, LiveError } from "./base.mjs";
import { caught, cleanUp, ending, endProcesses, listProcesses, report, run } from "./processes.mjs";
import { obsidianFlags, packageProgram } from "./repo.mjs";
import {
	createFolder,
	pluginIsLoaded,
	preparePage,
	seconds,
	temporaryFiles,
	waitForPage,
	withLastOutput,
} from "./start.mjs";

/**
 * Keeps hold of the log of an Obsidian that starts below `profiles`:
 * obsidian-e2e deletes it together with the profile when a start fails.
 */
function followLog(profiles) {
	let file = null;
	const open = () => {
		if (file !== null) return;
		try {
			const log = readdirSync(profiles)
				.map((name) => join(profiles, name, "obsidian.log"))
				.find((path) => existsSync(path));
			file = openSync(log, "r");
			clearInterval(timer);
		} catch {
			// Not written yet. On macOS there is none.
		}
	};
	const timer = setInterval(open, 50);
	return {
		/** The message, with Obsidian's last output below it if there is any. */
		addTo: (message) => {
			open();
			if (file === null) return message;
			const content = Buffer.alloc(fstatSync(file).size);
			readSync(file, content, 0, content.length, 0);
			return withLastOutput(message, content.toString("utf8"));
		},
		close: () => {
			clearInterval(timer);
			if (file !== null) closeSync(file);
		},
	};
}

/** Starts Obsidian with the built plugin and returns what obsidian-e2e says about it. */
async function startObsidian(runner, flags, { root, env, profiles, limits }) {
	const result = await run(
		process.execPath,
		[runner, "start", ...flags, "--timeout", String(limits.startMs), "--json"],
		{
			cwd: root,
			env: { ...env, LANGUAGE: "en", ...temporaryFiles(profiles) },
			stdio: ["ignore", "pipe", "inherit"],
			limitMs: limits.startMs + limits.startSpareMs,
		},
	);
	if (result.code !== 0) {
		throw new LiveError(
			EXIT_FAILED,
			`Obsidian did not start with the plugin (obsidian-e2e start: ${ending(result)}). No test was run. The reason is above.`,
		);
	}
	try {
		return JSON.parse(result.stdout);
	} catch {
		throw new LiveError(
			EXIT_FAILED,
			`Cannot read the answer of obsidian-e2e start. Check that its version is the one package.json names.\n${result.stdout}`,
		);
	}
}

/**
 * Ends Obsidian and runs obsidian-e2e stop, and reports it if that fails; the
 * clean-up goes on. stop would end Obsidian and its helpers at the same time.
 *
 * stop waits until the processes are gone from the process table. In a container
 * whose first process does not collect ended processes that never happens, so it
 * is ended itself once nothing of the run has been alive for a second.
 */
async function stopObsidian(runner, flags, { root, env, folders, limits, isReady }) {
	// After an interrupted start Obsidian can still appear, and stop must not find it.
	// What goes wrong here is reported by the clean-up, which does the same.
	const settleMs = isReady ? 0 : limits.settleMs;
	await endProcesses(folders, { graceMs: limits.graceMs, settleMs, isReady }).catch(() => {});
	const nothingAlive = new AbortController();
	let running = true;
	const stopping = run(process.execPath, [runner, "stop", ...flags], {
		cwd: root,
		env,
		stdio: ["ignore", "ignore", "inherit"],
		limitMs: limits.stopMs,
		endOn: nothingAlive.signal,
		shielded: true,
	}).finally(() => (running = false));

	let quietSince = null;
	while (running) {
		// If the processes cannot be listed, the time limit of stop has to do.
		const alive = await listProcesses(folders).catch(() => null);
		const quiet = alive?.every(({ commandLine }) => commandLine.includes(" stop --worktree build "));
		quietSince = quiet ? (quietSince ?? Date.now()) : null;
		if (quiet && Date.now() - quietSince >= 1000) nothingAlive.abort();
		await Promise.race([stopping, sleep(100)]);
	}
	const stopped = await stopping;
	if (stopped.code !== 0 && !nothingAlive.signal.aborted) {
		report(`obsidian-e2e stop failed (${ending(stopped)}). Ending what is left of this run without it.`);
	}
}

/**
 * Asks the page through Obsidian's own CLI. Not through "obsidian-e2e run": that
 * starts a second Obsidian when the first does not answer during a reload.
 */
function pageOf({ obsidianBin, obsidianHome, vaultName }, { root, env, platform, waitMs }) {
	const privateEnv = { ...env, HOME: obsidianHome };
	if (platform === "linux") privateEnv.XDG_RUNTIME_DIR = obsidianHome;
	return async (expression) => {
		const result = await run(obsidianBin, [`vault=${vaultName}`, "eval", `code=${expression}`], {
			cwd: root,
			env: privateEnv,
			stdio: ["ignore", "pipe", "pipe"],
			limitMs: waitMs,
		});
		const answer = /^=> (.*)/ms.exec(result.stdout)?.[1];
		return (answer ?? (result.stdout || result.stderr || ending(result))).trim();
	};
}

/**
 * Starts Obsidian in English and waits for the plugin. Returns what obsidian-e2e
 * says about the instance, and whether the plugin is `missing`. Every message
 * about something that went wrong has Obsidian's last output with it.
 */
async function openPlugin(runner, flags, { root, env, platform, plugin, profiles, limits }) {
	const log = followLog(profiles);
	try {
		const instance = await startObsidian(runner, flags, { root, env, profiles, limits });
		const evaluate = pageOf(instance, { root, env, platform, waitMs: limits.waitMs });
		await preparePage(evaluate, {
			// macOS ignores LANGUAGE, and start takes no launch arguments, so there
			// Obsidian's own setting is changed.
			change: platform === "darwin" ? 'localStorage.setItem("language", "en")' : null,
			waitMs: limits.waitMs,
		});
		// Without the plugin the tests run all the same: they fail, and leave the
		// picture, the console and the error that show why.
		const missing = (await waitForPage(evaluate, pluginIsLoaded(plugin.id), limits.waitMs)) !== null;
		if (missing) {
			report(log.addTo(`The plugin "${plugin.id}" did not load within ${seconds(limits.waitMs)}. The tests run to show why; this run fails in any case.`));
		}
		return { instance, missing };
	} catch (error) {
		if (error instanceof LiveError && !caught) error.message = log.addTo(error.message);
		throw error;
	} finally {
		log.close();
	}
}

/** The live tests: Obsidian with the plugin and an empty vault, then vitest. */
export async function runTest(
	{ call, root, env, platform, obsidian, plugin },
	{ tempRoot = "/tmp", limits: otherLimits } = {},
) {
	const limits = { ...LIMITS, ...otherLimits };
	const runner = packageProgram(root, "obsidian-e2e");
	const vitest = packageProgram(root, "vitest");
	const app = obsidianFlags({ obsidian, env, platform });

	const folders = [];
	let flags = null;
	let opened = false;
	try {
		// Both names are new for each run: they are how its processes are found. The
		// profile is not in TMPDIR, whose path can be too long for Obsidian's socket.
		const vaults = join(root, ".obsidian-live");
		const vault = createFolder(vaults, "test-");
		folders.push(vault);
		const profiles = createFolder(tempRoot, "obsidian-live-");
		folders.push(profiles);
		flags = [
			// The build folder holds the plugin's files under the names the vault needs.
			"--worktree", "build",
			"--config", "./obsidian-e2e.config.mjs",
			"--root", vaults,
			"--vault", basename(vault),
			"--profile-root", profiles,
			...app,
		];
		const { instance, missing } = await openPlugin(runner, flags, { root, env, platform, plugin, profiles, limits });
		opened = true;

		const result = await run(
			process.execPath,
			[vitest, "run", "--config", "vitest.obsidian.config.ts", ...call.vitestArgs],
			{
				cwd: root,
				env: {
					...env,
					OBSIDIAN_BIN: instance.obsidianBin,
					OBSIDIAN_E2E_VAULT: instance.vaultName,
					OBSIDIAN_E2E_VAULT_PATH: instance.vaultPath,
					OBSIDIAN_E2E_OBSIDIAN_HOME: instance.obsidianHome,
				},
			},
		);
		if (!Number.isInteger(result.code)) {
			throw new LiveError(EXIT_FAILED, `vitest did not finish: ${ending(result)}. Run the command again.`);
		}
		if (missing && result.code === 0) {
			report(`The run failed: vitest passed, but the plugin "${plugin.id}" did not load. Fix the plugin, or run the tests without a filter to see the error.`);
			return EXIT_FAILED;
		}
		return result.code;
	} finally {
		if (flags) await stopObsidian(runner, flags, { root, env, folders, limits, isReady: opened });
		await cleanUp(folders, { graceMs: limits.graceMs, settleMs: 0, isReady: opened });
	}
}
