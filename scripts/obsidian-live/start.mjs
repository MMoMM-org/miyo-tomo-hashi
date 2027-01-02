// What both ways of starting Obsidian share: "test" does it with obsidian-e2e start,
// "open" and "shots" with window.mjs. Folders of a run, Obsidian's last output, and the
// page until it can be used.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { EXIT_FAILED, inCode, LiveError } from "./base.mjs";

/** Creates a new folder in `parent`, which is created too if it is missing. */
export function createFolder(parent, prefix) {
	try {
		mkdirSync(parent, { recursive: true });
		return mkdtempSync(join(parent, prefix));
	} catch (error) {
		throw new LiveError(
			EXIT_FAILED,
			`Cannot create a folder for this run: ${error.message}. Obsidian was not started.\nMake sure that ${parent} is a folder you can write to, and run the command again.`,
		);
	}
}

/**
 * Puts Chromium's temporary files into a folder of the run. For every start it
 * makes a folder scoped_dir…, which stays behind when Obsidian is killed. On macOS
 * Chromium does not go by TMPDIR but by a variable of its own.
 */
export function temporaryFiles(folder) {
	return { TMPDIR: folder, MAC_CHROMIUM_TMPDIR: folder };
}

/** The message, with the end of Obsidian's log below it if there is any. */
export function withLastOutput(message, log) {
	// Obsidian logs every call of its CLI, which would fill the last lines.
	const text = log
		.replace(/^Received command line \[( .*|\n[^]*?^\])\n/gm, "")
		.replace(/^\{"argv":.*\n/gm, "")
		.trim();
	return text ? `${message}\nObsidian's last output:\n${text.split("\n").slice(-20).join("\n")}` : message;
}

// --- The page of a running Obsidian -----------------------------------------
// `evaluate` runs an expression in the page and gives the answer as text.

/**
 * Polls until the answer to the expression matches, or the limit is over, and
 * returns the last answer. An answer can also be the error of a failed question.
 */
export async function waitForAnswer(evaluate, expression, wanted, limitMs) {
	const end = Date.now() + limitMs;
	for (;;) {
		const answer = await evaluate(expression);
		if (wanted.test(answer) || Date.now() > end) return answer || "none";
		await sleep(100);
	}
}

/**
 * Polls until the expression is true in the page. Returns null then, or the last
 * answer if it did not become true within the limit.
 */
export async function waitForPage(evaluate, expression, limitMs) {
	const answer = await waitForAnswer(evaluate, expression, /^true$/, limitMs);
	return answer === "true" ? null : answer;
}

/**
 * Loads the page anew, as the last thing that Obsidian's vault does with its files: it
 * does one after the other, and this one has no end. Obsidian writes its settings about
 * a second after each start, and a reload in the middle of that leaves an empty file.
 */
const RELOAD = "app.vault.adapter.queue(() => new Promise(() => setTimeout(() => location.reload(), 50)))";

/** True only in a page that is complete and not about to go away; or why a change failed. */
const PAGE_IS_READY = 'window.__failed ? "failed: " + window.__failed : !window.__stale && !!window.app?.workspace?.layoutReady';

export function pluginIsLoaded(id) {
	return `!!app.plugins.plugins[${inCode(id)}]?._loaded`;
}

export function seconds(ms) {
	return `${ms / 1000} second${ms === 1000 ? "" : "s"}`;
}

/**
 * How Obsidian names the language it shows when this one is asked for. It has
 * variants of three languages only: "en" and "en-GB", "pt" (of Portugal) and
 * "pt-BR", "zh" (simplified) and "zh-TW".
 */
function shownLanguage(wanted) {
	const { language, script, region } = new Intl.Locale(wanted).maximize();
	if (language === "en") return region === "US" ? "en" : "en-GB";
	if (language === "pt") return region === "BR" ? "pt-BR" : "pt";
	if (language === "zh") return script === "Hant" ? "zh-TW" : "zh";
	return language;
}

/** Makes sure that a page of Obsidian is in this language. */
export async function checkLanguage(evaluate, language, limitMs) {
	const actual = await waitForAnswer(evaluate, "document.documentElement.lang", /^[a-z]{2,3}(-\w+)*$/i, limitMs);
	if (actual === shownLanguage(language)) return;
	const name = new Intl.DisplayNames("en", { type: "language" }).of(language);
	const nextStep = language === "en"
		? "This is an error in obsidian-live.mjs or a change in Obsidian; report it."
		: "Check that Obsidian has this language in its settings. If it does, report this error of obsidian-live.mjs.";
	throw new LiveError(
		EXIT_FAILED,
		`Obsidian is not in ${name} but in "${actual}", so the run ends here. Tests and images rely on its visible texts.\n${nextStep}`,
	);
}

/**
 * Waits for the page, makes a `change` that needs a reload if there is one, and
 * makes sure of the language, whether or not the plugin loads. The old page
 * still answers for a while after that, hence the mark on it.
 */
export async function preparePage(evaluate, { change = null, language = "en", firstMs, waitMs }) {
	const pageReady = async (limitMs) => {
		const answer = await waitForAnswer(evaluate, PAGE_IS_READY, /^(true$|failed: )/, limitMs);
		if (answer === "true") return;
		const reason = answer.startsWith("failed: ")
			? `Obsidian did not take a setting it needs (${change}): ${answer.slice(8)}`
			: `Obsidian did not start: its page was not ready within ${seconds(limitMs)}. Last answer: ${answer}`;
		throw new LiveError(EXIT_FAILED, `${reason}\nRun the command again.`);
	};
	await pageReady(firstMs ?? waitMs);
	if (change) {
		// Asked again if the answer got lost: a second reload does no harm.
		await waitForPage(
			evaluate,
			`window.__stale = 1; (async () => { ${change}; ${RELOAD}; })().catch((error) => { window.__failed = String(error); }); true`,
			waitMs,
		);
		await pageReady(waitMs);
	}
	await checkLanguage(evaluate, language, waitMs);
}
