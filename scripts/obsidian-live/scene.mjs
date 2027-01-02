// Plays the scene of a documentation image in Obsidian.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { EXIT_FAILED, inCode, LiveError } from "./base.mjs";
import { isText } from "./shot-list.mjs";
import { checkLanguage, seconds, waitForPage } from "./start.mjs";

/** Code from the list, for a message. */
function brief(code) {
	const text = JSON.stringify(code) ?? String(code);
	return text.length > 100 ? `${text.slice(0, 100)}…` : text;
}

/**
 * What Obsidian finds in .obsidian when it starts for a shot. Theme and font are
 * never changed while it runs: a picture could still show the old ones. The
 * settings open as a dialog in the main window: a window of their own has the
 * version of Obsidian in its title and, on macOS, the frame of the system. The menus
 * are Obsidian's own: those of macOS are not in the page, so no picture has them.
 */
export function startSettings({ theme }, { plugin, list }) {
	return {
		"app.json": { settingsPopoutWindow: false, nativeMenus: false },
		"appearance.json": { theme: theme === "dark" ? "obsidian" : "moonstone", interfaceFontFamily: "Inter" },
		...(list.data && { [`plugins/${plugin.id}/data.json`]: list.data }),
	};
}

export function isMainWindow({ url }) {
	return url.startsWith("app://obsidian.md/");
}

/**
 * Opens the plugin's page of the settings and waits until it is there. A window of
 * their own is found too, should Obsidian ignore startSettings.
 */
async function openSettings(window, shot, { plugin, limits }) {
	const noPage = `The plugin "${plugin.id}" has no settings page`;
	await runInScene(
		window,
		`app.setting.open(); if (!app.setting.openTabById(${inCode(plugin.id)})) throw new Error(${inCode(noPage)}); true`,
		limits.waitMs,
		"settings()",
	);
	const end = Date.now() + limits.waitMs;
	for (;;) {
		const windows = await window.list();
		for (const target of [...windows.filter((each) => !isMainWindow(each)), ...windows.filter(isMainWindow)]) {
			if ((await window.askIn(target, '!!document.querySelector(".modal.mod-settings")')) !== "true") continue;
			if (!isMainWindow(target)) await window.resize(target, shot);
			return;
		}
		if (Date.now() > end) throw new LiveError(EXIT_FAILED, `The settings did not open within ${seconds(limits.waitMs)}.`);
		await sleep(100);
	}
}

/** Runs code in a window, the main one if none is given, and gives its value. An error names `what` failed. */
export async function runInScene(window, code, limitMs, what = `run(${brief(code)})`, target = null) {
	try {
		return await window.ask(code, limitMs, target);
	} catch (error) {
		if (error instanceof LiveError) throw error;
		const reason = error.name === "TimeoutError" ? `gave no answer within ${seconds(limitMs)}` : `failed: ${error.message}`;
		throw new LiveError(EXIT_FAILED, `${what} ${reason}`);
	}
}

/** Waits until the code gives something true in the main window. An error counts as not yet. */
async function waitInScene(window, code, { waitMs, askMs }) {
	const end = Date.now() + waitMs;
	// As text, since the code can be more than one statement, and its value an element.
	const condition = `Promise.resolve((0, eval)(${inCode(code)})).then(Boolean)`;
	const evaluate = async (expression) => {
		try {
			// All the time that is left, since a condition can itself wait for something.
			return String(await window.ask(expression, Math.max(askMs, end - Date.now())));
		} catch (error) {
			if (error instanceof LiveError) throw error;
			return error.message;
		}
	};
	const answer = await waitForPage(evaluate, condition, waitMs);
	if (answer !== null) {
		throw new LiveError(EXIT_FAILED, `waitFor(${brief(code)}) was not true within ${seconds(waitMs)}. Last answer: ${answer}`);
	}
}

/** Tells to which shot code belongs that its scene has left behind, such as a timer. */
export const scenes = new AsyncLocalStorage();

/** Runs the scene of a shot to its end, its limit or the end of Obsidian. */
export async function playScene(window, shot, { plugin, limits, result }) {
	let isOver = false;
	const running = new Map();
	const tool = (name, work) => (...args) => {
		const call = isOver
			? Promise.reject(new LiveError(EXIT_FAILED, `${name}() was called after the end of the scene.`))
			: work(...args);
		const done = () => running.delete(call);
		running.set(call, name);
		// Also keeps Node from ending this program when the scene does not wait for the call.
		call.then(done, done);
		return call;
	};
	const withCode = (name, work) => tool(name, async (code) => {
		if (!isText(code)) throw new LiveError(EXIT_FAILED, `${name}() takes the code as text, such as ${name}("app.workspace.layoutReady").`);
		return work(code);
	});
	const tools = {
		run: withCode("run", (code) => runInScene(window, code, limits.waitMs)),
		waitFor: withCode("waitFor", (code) => waitInScene(window, code, limits)),
		settings: tool("settings", () => openSettings(window, shot, { plugin, limits })),
	};

	window.stopIfOver();
	let timer;
	const cutShort = new Promise((_, reject) => {
		timer = setTimeout(reject, limits.sceneMs, new LiveError(EXIT_FAILED, `The scene did not end within ${seconds(limits.sceneMs)}.`));
		window.over.addEventListener("abort", () => {
			try {
				window.stopIfOver();
			} catch (error) {
				reject(error);
			}
		});
	});
	try {
		await Promise.race([cutShort, (async () => scenes.run(result, () => shot.scene(tools)))()]);
	} catch (error) {
		if (error instanceof LiveError) throw error;
		throw new LiveError(EXIT_FAILED, `The scene failed: ${error?.stack ?? error}`);
	} finally {
		clearTimeout(timer);
		isOver = true;
	}
	if (running.size > 0) {
		const [name] = running.values();
		throw new LiveError(EXIT_FAILED, `The scene ended before ${name}() had. Write "await" before each call.`);
	}
}

/** Makes sure that every open window is in the language of the shot. */
export async function checkWindows(window, { language }, { waitMs }) {
	for (const target of await window.list()) {
		await checkLanguage((expression) => window.askIn(target, expression), language, waitMs);
	}
}

// These four functions run in Obsidian's page, so they can use nothing of this file.
