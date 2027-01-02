#!/usr/bin/env node
// obsidian-live.mjs
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.
//
// Runs this plugin in a real Obsidian with a throw-away profile and vault: the
// live tests, a window to try the plugin in, and the documentation images.
// Starting and driving Obsidian is the work of the package obsidian-e2e; this
// script holds what the package lacks. This file is the entry, its parts are in
// obsidian-live/. They belong together: never take over only some of them.
//
// Every command builds the plugin first, so it never shows an older build. The
// unit tests, the build and the lint never call this file.
//
// Exit codes: 0 done, 1 failed, 2 wrong call, 3 no Obsidian. "No Obsidian" is
// never 0: a check that did not run must not look like one that passed.
//
// Needs Node 22.12 or later. obsidian-e2e is imported only by the command that
// needs it, so everything else can be tested without it.

import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { EXIT_FAILED, LIMITS, LiveError, SHOT_LIST } from "./obsidian-live/base.mjs";
import { parseCall } from "./obsidian-live/call.mjs";
import { runOpen } from "./obsidian-live/open.mjs";
import { caught, onSignal, onSignalDo, SIGNALS } from "./obsidian-live/processes.mjs";
import { buildPlugin, findObsidian, findVault, readManifest } from "./obsidian-live/repo.mjs";
import { readShotList } from "./obsidian-live/shot-list.mjs";
import { runShots } from "./obsidian-live/shots.mjs";
import { runTest } from "./obsidian-live/tests.mjs";

// Each one gets what main() found and returns the exit code.
const COMMANDS = {
	test: runTest,
	open: runOpen,
	shots: runShots,
};

/**
 * Runs one call and returns its exit code. Whatever is wrong with the call or
 * the repo shows before the build; the build ends before Obsidian starts.
 */
export async function main(
	argv,
	{
		root = resolve(import.meta.dirname, ".."),
		env = process.env,
		platform = process.platform,
		isExecutable,
		build = buildPlugin,
		commands = COMMANDS,
		print = console.log,
		printError = console.error,
	} = {},
) {
	try {
		const call = parseCall(argv);
		const list = call.command === "shots" ? await readShotList(root, call.only) : null;
		if (list?.shots.length === 0) {
			print(`${SHOT_LIST} has no shots: there is nothing to make.`);
			return 0;
		}
		const needsVault = list || (call.command === "open" && !call.empty);
		const vault = needsVault ? (list?.vault ?? findVault(root)) : null;
		const obsidian = findObsidian({ env, platform, isExecutable });
		const plugin = readManifest(root);
		await build(root, env);
		const code = await commands[call.command]({
			call, root, env, platform, obsidian, plugin, vault, ...(list && { list }),
		});
		if (!Number.isInteger(code)) {
			throw new LiveError(EXIT_FAILED, `"${call.command}" ended without an exit code. This is an error in obsidian-live.mjs; report it.`);
		}
		return code;
	} catch (error) {
		if (error instanceof LiveError) {
			printError(`obsidian-live: ${error.message}`);
			return error.exitCode;
		}
		printError(error?.stack ?? error);
		return EXIT_FAILED;
	}
}

/** Whether Node was started with this file, also through a link, or only imports it. */
function isProgram() {
	const started = process.argv[1];
	return Boolean(started) && existsSync(started)
		&& realpathSync(started) === realpathSync(import.meta.filename);
}

/** Waits until all output is taken, since what is still on its way into a pipe is lost at the end. */
async function finishOutput(limitMs) {
	const written = [process.stdout, process.stderr].map((stream) => new Promise((done) => stream.write("", () => done())));
	const givenUp = new Promise((done) => {
		setTimeout(done, limitMs);
		onSignalDo(done);
	});
	await Promise.race([Promise.all(written), givenUp]);
}

/** Runs a call as this program's only work: its exit code or its signal is ours. */
export async function runAsProgram(argv, { outputMs = LIMITS.outputMs, ...options } = {}) {
	for (const signal of SIGNALS) process.on(signal, onSignal);
	// A reader that has gone, such as "head", is no reason to stop or to fail.
	for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});
	process.exitCode = await main(argv, options);
	await finishOutput(outputMs);
	for (const signal of SIGNALS) process.off(signal, onSignal);
	if (caught) process.kill(process.pid, caught);
	// Not by itself: a scene can have left a timer that never ends.
	else process.exit();
}

if (isProgram()) await runAsProgram(process.argv.slice(2));
