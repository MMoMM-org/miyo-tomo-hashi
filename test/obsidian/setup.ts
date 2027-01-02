/**
 * What the live tests share: `test` with a running Obsidian, and the ways into
 * its page.
 *
 * Why this file exists: a failed live test has to explain itself. Obsidian
 * swallows many errors of a plugin, so everything here makes sure that the error
 * is in the test's output, and in the folder obsidian-e2e writes for each failed
 * test (picture, page, console, errors).
 */

import { readFileSync } from "node:fs";
import { expect } from "vitest";
import type { ObsidianClient } from "obsidian-e2e";
import { createPluginTest, resolveObsidianEnvOptions } from "obsidian-e2e/vitest";

// Without these obsidian-e2e takes the Obsidian it finds on this computer, which
// is your own with your own vaults. scripts/obsidian-live.mjs sets them.
const missing = ["OBSIDIAN_BIN", "OBSIDIAN_E2E_VAULT", "OBSIDIAN_E2E_VAULT_PATH", "OBSIDIAN_E2E_OBSIDIAN_HOME"]
	.filter((name) => !process.env[name]);
if (missing.length > 0) {
	throw new Error(`Start the live tests with "npm run live:test", never with vitest itself. Not set: ${missing.join(", ")}`);
}

export const manifest = JSON.parse(readFileSync("manifest.json", "utf8")) as {
	id: string;
	name: string;
	version: string;
};

const pluginTest = createPluginTest({
	...resolveObsidianEnvOptions(),
	pluginId: manifest.id,
	timeoutMs: 15_000,
	captureOnFailure: true,
	artifactsDir: ".obsidian-live/failed-tests",
});

// obsidian-e2e 0.19.3 listens to the console from inside an "eval", and Obsidian
// puts log, warn and error back when an eval ends, so these would be missing in
// console-messages.json. This listens from outside an eval and writes into the
// same list. That list, `__obsidianE2EDiagnostics`, is an internal of this
// version: the line each test starts with shows whether it still arrives there.
const startPage = (firstLine: string) => `setTimeout(() => {
	if (!window.__liveTestsListen) {
		window.__liveTestsListen = true;
		// It runs inside the plugin's own console calls, so it must never throw.
		const toText = (value) => {
			try {
				return typeof value === "string" ? value : String(value?.stack ?? JSON.stringify(value) ?? value);
			} catch {
				return "[a value without a text]";
			}
		};
		for (const level of ["error", "log", "warn"]) {
			const original = console[level];
			console[level] = (...args) => {
				const text = args.map(toText).join(" ");
				window.__obsidianE2EDiagnostics?.consoleMessages?.push({ args: [text], at: Date.now(), level, text });
				original.apply(console, args);
			};
		}
		// The developer console shows uncaught errors too.
		window.addEventListener("error", ({ error, message }) => console.error(error ?? message));
		window.addEventListener("unhandledrejection", ({ reason }) => console.error(reason));
	}
	console.log(${JSON.stringify(firstLine)});
	// The menus of macOS are not in the page: no test could find them, no picture shows them.
	app.vault.setConfig("nativeMenus", false);
	// An earlier test may have left the settings open.
	app.setting.close();
}, 0)`;

export const test = pluginTest.extend<{ startedPage: void }>({
	startedPage: [
		async ({ obsidian, task }, use) => {
			const firstLine = `Live test: ${task.name}`;
			await obsidian.dev.evalRaw(startPage(firstLine));
			await obsidian.waitForConsoleMessage(({ text }) => text === firstLine, {
				message: "the console of Obsidian. Did an update of obsidian-e2e change its internals? See test/obsidian/setup.ts",
			});
			await use();

			// As the checks of test/obsidian-live/ did: an error in the console while
			// the test ran fails it, also when the test itself passed. Warnings do not.
			const messages = await obsidian.dev.consoleMessages();
			let start = -1;
			messages.forEach(({ text }, index) => {
				if (text === firstLine) start = index;
			});
			const errors = messages.slice(start + 1).filter(({ level }) => level === "error").map(({ text }) => text);
			expect(errors, "errors in Obsidian's console while the test ran").toEqual([]);
		},
		{ auto: true },
	],
});

/**
 * Runs the body of an async function in Obsidian's page and returns its result.
 * An error in it fails the test, and is reported in the page as well.
 */
export function inObsidian<T = void>(obsidian: ObsidianClient, body: string): Promise<T> {
	return obsidian.dev.evalJsonAsync<T>(`(async () => {
		try {
			${body}
		} catch (error) {
			window.reportError(error);
			throw error;
		} finally {
			// Until the result is drawn, a picture would show the page as it was. A
			// covered window may not draw at all, hence the limit.
			await new Promise((drawn) => {
				requestAnimationFrame(() => requestAnimationFrame(drawn));
				setTimeout(drawn, 1000);
			});
		}
	})()`);
}

/**
 * Opens a page of the settings, the plugin's own if no other is named. It is a
 * dialog here: Obsidian can also show the settings in a window of their own,
 * which would be missing in the picture of a failed test.
 */
export async function openSettings(obsidian: ObsidianClient, page = manifest.id): Promise<void> {
	await inObsidian(obsidian, `
		app.vault.setConfig("settingsPopoutWindow", false);
		app.setting.open();
		if (!app.setting.openTabById(${JSON.stringify(page)})) throw new Error("There is no settings page " + ${JSON.stringify(page)});
	`);
}
