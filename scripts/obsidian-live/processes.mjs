// Starts programs, ends them and cleans up after them, also after Ctrl-C.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { EXIT_FAILED, LIMITS, LiveError } from "./base.mjs";

// Every process runs in a group of its own. So Ctrl-C reaches this script only,
// which ends what runs, cleans up and then ends by the same signal.

/** Ctrl-C, a request to end, and a closed terminal window. */
export const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

/** The signal that ended this run, and how to end what runs at the moment. */
export let caught = null;
let endActive = null;

/** Sets what ends the work of the moment when a signal comes; null for nothing. */
export function onSignalDo(end) {
	endActive = end;
}

export function onSignal(signal) {
	// Once is enough: the clean-up is under way, and every step of it has a limit.
	if (caught) return;
	caught = signal;
	endActive?.(signal);
}

export function stopIfCaught() {
	if (caught) throw new LiveError(EXIT_FAILED, `Ended by ${caught}.`);
}

/**
 * Whoever starts a program with this script's own output sets that to blocking, if it is a
 * pipe. Then a reader that does not read holds this script, also against Ctrl-C. Node has
 * no public way to set it back.
 */
export function unblockOutput() {
	for (const stream of [process.stdout, process.stderr]) {
		if (!stream.isTTY) stream._handle?.setBlocking?.(false);
	}
}

/**
 * Runs a program to its end and tells how it ended: `code` and `signal`, `error`
 * if it did not start, `timedOut` if it took longer than `limitMs`. The
 * AbortSignal `endOn` ends it earlier. After one of SIGNALS it throws,
 * unless the program is `shielded`, which means part of the clean-up.
 */
export async function run(
	program,
	args,
	{ cwd, env, stdio = ["ignore", "inherit", "inherit"], limitMs, endOn, shielded = false },
) {
	if (!shielded) stopIfCaught();
	const result = await new Promise((done) => {
		// Never a pipe of ours, see unblockOutput(). The program may not cope with one that does not block.
		const passedOn = ["stdout", "stderr"].filter((name, index) => stdio[index + 1] === "inherit" && !process[name].isTTY);
		const own = stdio.map((kind, index) => (passedOn.includes(["stdin", "stdout", "stderr"][index]) ? "pipe" : kind));
		const child = spawn(program, args, { cwd, env, stdio: own, detached: true });
		const output = { stdout: "", stderr: "" };
		const timers = [];
		let timedOut = false;
		const signalGroup = (signal) => {
			try {
				process.kill(-child.pid, signal);
			} catch {
				// Nothing of the group is left.
			}
		};
		const end = (signal) => {
			signalGroup(signal);
			timers.push(setTimeout(signalGroup, LIMITS.graceMs, "SIGKILL"));
		};
		const finish = (how) => {
			timers.forEach(clearTimeout);
			if (!shielded) endActive = null;
			done({ ...how, ...output, timedOut });
		};
		for (const name of ["stdout", "stderr"]) {
			child[name]?.setEncoding("utf8").on("data", (text) => {
				if (passedOn.includes(name)) process[name].write(text);
				else output[name] += text;
			});
		}
		child.on("error", (error) => finish({ error }));
		child.on("exit", () => {
			// What the program itself started and left behind, such as a test worker.
			signalGroup("SIGKILL");
			// "close" waits for everyone who holds a pipe, also outside the group.
			timers.push(setTimeout(() => {
				child.stdout?.destroy();
				child.stderr?.destroy();
			}, LIMITS.pipeMs));
		});
		child.on("close", (code, signal) => finish({ code, signal }));
		if (limitMs) {
			timers.push(setTimeout(() => {
				timedOut = true;
				end("SIGTERM");
			}, limitMs));
		}
		endOn?.addEventListener("abort", () => end("SIGKILL"));
		if (!shielded) endActive = end;
	});
	if (!shielded) stopIfCaught();
	return result;
}

/** How a program ended, for a message. */
export function ending({ error, code, signal, timedOut }) {
	if (error) return error.message;
	if (timedOut) return "no end within its time limit";
	return signal ? `ended by ${signal}` : `exit code ${code}`;
}

/** Whether a command line names this path or something below it. */
function namesPath(commandLine, path) {
	return commandLine.split(path).slice(1).some((rest) => !/^[\w.-]/.test(rest));
}

/** The running processes whose command line names one of the paths. */
export async function listProcesses(paths) {
	const list = await run("ps", ["-axww", "-o", "pid=,command="], {
		// In another locale ps does not print a path with an umlaut as it is.
		env: { ...process.env, LC_ALL: process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8" },
		stdio: ["ignore", "pipe", "ignore"],
		limitMs: LIMITS.graceMs,
		shielded: true,
	});
	if (list.code !== 0) throw new Error(`cannot list the processes (ps: ${ending(list)})`);
	return list.stdout
		.split("\n")
		.filter((line) => paths.some((path) => namesPath(line, path)))
		.map((line) => ({ pid: Number.parseInt(line, 10), commandLine: line }));
}

/** Obsidian itself, as opposed to its helpers, its display and what else a run starts. */
function isObsidian({ commandLine }) {
	return commandLine.includes(" --user-data-dir=") && !commandLine.includes(" --type=");
}

/**
 * Ends every process whose command line names one of the paths, and returns the
 * ids of those that would not end. None may appear for `settleMs` either, and
 * while `isOver` says no, more can come.
 *
 * Obsidian is ended first and alone. Its helpers end with it, but if one of them
 * ends before it, Chromium aborts: on macOS with a crash dialog. An Obsidian that
 * never had a page to show, `isReady`, is killed: asked to end, it would crash.
 */
export async function endProcesses(paths, { graceMs, settleMs, isReady, isOver = () => true }) {
	const told = new Set();
	let firstSeen = null;
	let killedAt = null;
	let quietSince = null;
	for (;;) {
		const found = await listProcesses(paths);
		const now = Date.now();
		if (found.length === 0) {
			quietSince ??= now;
			if (now - quietSince >= (isOver() ? settleMs : graceMs)) return [];
		} else {
			quietSince = null;
			firstSeen ??= now;
			// Counted from SIGKILL: on a busy machine the list alone can take seconds.
			if (killedAt && now - killedAt > graceMs) return found.map(({ pid }) => pid);
			const isLate = now - firstSeen > graceMs;
			if (isLate) killedAt ??= now;
			const obsidian = found.filter(isObsidian);
			const others = found.filter((each) => !isObsidian(each));
			for (const each of !isLate && obsidian.length > 0 ? obsidian : [...obsidian, ...others]) {
				const { pid } = each;
				const signal = isLate || (!isReady && isObsidian(each)) ? "SIGKILL" : "SIGTERM";
				if (told.has(`${signal} ${pid}`)) continue;
				told.add(`${signal} ${pid}`);
				try {
					process.kill(pid, signal);
				} catch {
					// It ended in between; the next list shows whether it did.
				}
			}
		}
		await sleep(100);
	}
}

/**
 * Ends the processes of a run and deletes its folders. It never throws: what
 * went wrong is reported, and the run keeps the result it has.
 */
export async function cleanUp(folders, options) {
	try {
		const left = await endProcesses(folders, options);
		if (left.length > 0) report(`These processes did not end: ${left.join(", ")}. End them by hand.`);
	} catch (error) {
		report(`Check by hand that no process of ${folders.join(" or ")} is left: ${error.message}.`);
	}
	for (const folder of folders) {
		try {
			rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
		} catch (error) {
			report(`Delete ${folder} by hand: ${error.message}`);
		}
	}
}

export function report(message) {
	console.error(`obsidian-live: ${message}`);
}
