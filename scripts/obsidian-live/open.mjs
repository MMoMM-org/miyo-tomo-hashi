// The command "open": the plugin in a window to try it in.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import { relative } from "node:path";
import { EXIT_FAILED, inCode, LIMITS, LiveError } from "./base.mjs";
import { stopIfCaught } from "./processes.mjs";
import { waitForAnswer } from "./start.mjs";
import { withObsidian } from "./window.mjs";

/** The plugin in a window to try it in, until that is closed. */
export async function runOpen(context, { tempRoot = "/tmp", limits: otherLimits } = {}) {
	const { plugin, vault } = context;
	const limits = { ...LIMITS, ...otherLimits };
	return withObsidian(context, { tempRoot, limits }, async (window) => {
		const ask = async (expression) => {
			const answer = await waitForAnswer(window.evaluate, expression, /^\d/, limits.waitMs);
			return /^\d/.test(answer) ? answer : "of unknown version";
		};
		const version = await ask(`app.plugins.manifests[${inCode(plugin.id)}].version`);
		const appVersion = await ask('require("electron").ipcRenderer.sendSync("version")');
		const where = vault ? `a throw-away copy of ${relative(context.root, vault)}` : "a throw-away empty vault";
		const how = window.hidden
			? "There is no display here, so the window is not visible. Press Ctrl-C to end it."
			: "Close the window or press Ctrl-C to end it.";
		console.log(`${plugin.id} ${version} runs in Obsidian ${appVersion}, in ${where}: changes are lost at the end.\n${how}`);

		if (!window.over.aborted) await new Promise((done) => window.over.addEventListener("abort", done));
		stopIfCaught();
		const code = window.over.reason;
		if (code !== 0) {
			const reason = [`Obsidian ended by itself with exit code ${code}.`, ...window.said, "Run the command again."];
			throw new LiveError(EXIT_FAILED, reason.join("\n"));
		}
		return 0;
	});
}
