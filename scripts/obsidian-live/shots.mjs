// The command "shots": all documentation images, each with an Obsidian of its own, the
// evidence of those that failed, and the report.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, parse, relative } from "node:path";
import process from "node:process";
import { EXIT_FAILED, FAILED_FOLDER, LIMITS, LiveError } from "./base.mjs";
import { IMAGE_SCALE, makeShot } from "./image.mjs";
import { caught, report, stopIfCaught } from "./processes.mjs";
import { isDirectory } from "./repo.mjs";
import { isMainWindow, scenes, startSettings } from "./scene.mjs";
import { fileKey, shown } from "./shot-list.mjs";
import { withObsidian } from "./window.mjs";

/** Takes a picture of each window, the main one first. Each step has a limit, and none of them throws. */
async function takePictures(window) {
	// An Obsidian that has ended has no windows.
	const windows = await window.list().catch(() => []);
	const targets = [...windows.filter(isMainWindow), ...windows.filter((each) => !isMainWindow(each))];
	return Promise.all(targets.map(async (target, index) => {
		const { title, url } = target;
		const file = join(window.folder, `failed-${index}.png`);
		try {
			await window.capture(target, file, "({ x: 0, y: 0, width: innerWidth, height: innerHeight })");
			return { title, url, file };
		} catch (error) {
			return { title, url, problem: error.message };
		}
	}));
}

/** Deletes what an earlier run has left of a shot in the folder of the failed ones. */
function forgetFailure(folder, name, taken) {
	const own = fileKey(name);
	const isOwn = (file) => {
		const { name: stem, ext } = parse(file);
		const key = fileKey(stem);
		if (key === own) return ext === ".json" || ext === ".png";
		return ext === ".png" && key.startsWith(`${own}-`) && /^\d+$/.test(key.slice(own.length + 1)) && !taken.has(key);
	};
	try {
		for (const file of isDirectory(folder) ? readdirSync(folder).filter(isOwn) : []) rmSync(join(folder, file));
	} catch (error) {
		report(`Cannot delete what an earlier run has left of the shot ${shown(name)}: ${error.message}`);
	}
}

/** Leaves the reason of a failed shot in the repo, with the pictures. Returns the file with the reason. */
function keepFailure(folder, { name, message, notes }, pictures, taken) {
	mkdirSync(folder, { recursive: true });
	const file = join(folder, `${name}.json`);
	let number = 1;
	const windows = pictures.map(({ file: image, ...about }, index) => {
		// The second picture of "a" would be the first one of a shot "a-2".
		if (index > 0) do number += 1; while (taken.has(fileKey(`${name}-${number}`)));
		if (!image) return about;
		const picture = `${index === 0 ? name : `${name}-${number}`}.png`;
		copyFileSync(image, join(folder, picture));
		return { ...about, picture };
	});
	writeFileSync(file, `${JSON.stringify({ shot: name, message, notes, windows }, null, "\t")}\n`);
	return file;
}

/** The line of a shot in the report: what became of it, where that is, and why or with which notes. */
function reportLine(root, { name, state, file, message, notes }) {
	const reason = message?.split("\n")[0].replace(/[^.!?]$/, "$&.");
	const details = [reason, ...notes].filter(Boolean).join(" ");
	return `Shot ${shown(name)}: ${state}${file ? `, ${relative(root, file)}` : ""}${details && `: ${details}`}`;
}

/**
 * The documentation images, each with an Obsidian of its own. A shot that fails does
 * not keep the others from being made, unless they would fail in the same way.
 */
export async function runShots(context, { tempRoot = "/tmp", limits: otherLimits } = {}) {
	const { root, platform, list } = context;
	const limits = { ...LIMITS, ...otherLimits };
	const folder = join(root, FAILED_FOLDER);
	const taken = new Set(list.names.map(fileKey));
	if (platform === "darwin") {
		console.log(`On macOS the images go to .obsidian-live/ and ${relative(root, list.outDir)}/ stays as it is: font and window frame differ from those in a session.`);
	}
	const results = list.shots.map(({ name }) => ({ name, state: "not made", file: null, message: null, notes: [], cutShort: null }));

	/** Notes that a shot has failed, and keeps what explains it. Never throws, since the reason is what counts. */
	const fail = async (result, error, window = null) => {
		// The first reason counts. An interval that the scene has left can repeat its error without end.
		if (result.state === "failed") return;
		const message = error instanceof LiveError ? error.message : String(error?.stack ?? error);
		report(`Shot ${shown(result.name)}: ${message}`);
		Object.assign(result, { state: "failed", file: null, message });
		const pictures = window?.isReady ? await takePictures(window) : [];
		forgetFailure(folder, result.name, taken);
		try {
			result.file = keepFailure(folder, result, pictures, taken);
		} catch (problem) {
			report(`Cannot write to ${folder} why the shot failed: ${problem.message}`);
		}
	};

	let exitCode = EXIT_FAILED;
	let current = null;
	// Without this Node would end at once, and leave Obsidian behind.
	const onStray = (error) => {
		const result = scenes.getStore() ?? current;
		const failure = new LiveError(
			EXIT_FAILED,
			`Code that the scene did not wait for failed: ${error?.stack ?? error}\nWrite "await" before each call, and let the scene end its timers.`,
		);
		if (result.state === "not made") return result.cutShort(failure);
		if (result.state === "made") result.notes.push("Its image was made before that.");
		fail(result, failure);
	};
	process.on("uncaughtException", onStray);
	try {
		let failedStarts = 0;
		for (const [index, shot] of list.shots.entries()) {
			const result = results[index];
			current = result;
			const stray = new Promise((_, reject) => (result.cutShort = reject));
			stray.catch(() => {}); // It can come when nobody waits for it yet.
			let hadObsidian = false;
			const onError = async (window, error) => {
				hadObsidian = true;
				failedStarts = window.isReady && !window.lacksPlugin ? 0 : failedStarts + 1;
				if (!caught) await fail(result, error, window);
			};
			const shotContext = { ...context, settings: startSettings(shot, context), language: shot.language, scale: IMAGE_SCALE, limits, result };
			try {
				await withObsidian(shotContext, { tempRoot, limits, onError }, (window) => Promise.race([stray, makeShot(window, shot, shotContext)]));
				failedStarts = 0;
				if (result.state === "made") forgetFailure(folder, shot.name, taken);
			} catch (error) {
				if (!hadObsidian) {
					// What is missing is missing for all, so no shot is to blame.
					if (!caught) report(error instanceof LiveError ? error.message : error?.stack ?? error);
					exitCode = error instanceof LiveError ? error.exitCode : EXIT_FAILED;
					break;
				}
				// Once can be chance.
				if (failedStarts === 2 && index < list.shots.length - 1) {
					report("The other shots would fail in the same way, so they are not tried.");
					break;
				}
			}
			if (caught) break;
		}
	} finally {
		process.off("uncaughtException", onStray);
	}
	// Not to stdout: in a pipe for both, a line of one could land in the middle of the other.
	for (const result of results) console.error(reportLine(root, result));
	stopIfCaught();
	return results.every(({ state }) => state === "made") ? 0 : exitCode;
}
