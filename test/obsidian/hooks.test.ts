/**
 * Live test of the hook disclosure dialog (issue #266): "Always enable" is kept in
 * the settings, so after a reload of the plugin the hook runs without asking again.
 *
 * Why this file exists: the unit tests prove HookRunner's rules with a fake store;
 * this proves the wiring in a real Obsidian: the button, data.json, and a plugin
 * that loads again as after a restart. It writes its own hook, instruction set and
 * folder, new for each run (see test/CLAUDE.md).
 */

import { expect } from "vitest";
import { inObsidian, manifest, test } from "./setup";

const code = JSON.stringify;

/** Code for the button labelled `label` in the open dialog that holds `selector`, or undefined. */
const buttonIn = (selector: string, label: string) => `(() => {
	const modal = [...document.querySelectorAll(".modal-container .modal")].find((each) => each.querySelector(${code(selector)}));
	return [...(modal?.querySelectorAll("button") ?? [])].find((each) => each.textContent.trim() === ${code(label)});
})()`;

const EXECUTION = ".hashi-execution-modal";
const DISCLOSURE = ".hashi-hook-disclosure-modal-title";

/** A set of one skip action, which a before-skip hook sees. */
function instructionSet(stem: string, folder: string): string {
	return JSON.stringify({
		schema_version: "3",
		type: "tomo-instructions",
		generated: "2026-03-14T09:15:00Z",
		profile: "default",
		source_suggestions: `${stem}_suggestions`,
		tomo_version: "0.42.0",
		action_count: 1,
		md_peer: `${stem}_instructions`,
		tomo: {
			doc_type: "instructions",
			state: "approved",
			run_id: `run-${stem}`,
			updated_at: "2026-03-14T09:20:00Z",
			sources: [{ path: `${folder}/${stem}_suggestions.md`, checksum: "d0c5d0c5" }],
		},
		actions: [{ id: "I01", action: "skip", source_path: null, reason: "nothing to do", applied: false }],
	});
}

test("[#266] Always enable is kept: after a reload the hook runs without asking again", async ({ obsidian, plugin }) => {
	const folder = `Hooks ${Date.now()}`;
	// Two sets: a run marks its actions as applied, so a set runs once.
	const [first, second] = ["2026-03-14_0930", "2026-03-14_0945"];
	const setOf = (stem: string) => `${folder}/${stem}_instructions.json`;
	// The default settings, and the run logs in the test's folder: with no inbox folder they
	// would land in the vault's root, where a second run in the same minute cannot write its
	// own (#270). withPatchedData puts data.json and the plugin back afterwards: the harness
	// restores the file only, and the approval would stay in memory for the next test.
	await plugin.withPatchedData<Record<string, unknown>>(() => ({ tomoInboxFolder: folder }), async () => {
	await inObsidian(obsidian, `
		const adapter = app.vault.adapter;
		const hooks = app.plugins.plugins[${code(manifest.id)}].settings.hooksDir;
		if (!(await adapter.exists(hooks))) await adapter.mkdir(hooks);
		// Counts its runs, so the test sees that it ran.
		await adapter.write(hooks + "/before-skip.cjs", "module.exports = () => { window.__hashiLiveHookRuns = (window.__hashiLiveHookRuns ?? 0) + 1; };");
		await app.vault.createFolder(${code(folder)});
		await app.vault.create(${code(setOf(first))}, ${code(instructionSet(first, folder))});
		await app.vault.create(${code(setOf(second))}, ${code(instructionSet(second, folder))});
		window.__hashiLiveHookRuns = 0;
	`);

	/** Runs the set as the command does, confirms the preview, and closes the summary. */
	const runSet = async (set: string, answer?: string) => {
		await inObsidian(obsidian, `void app.plugins.plugins[${code(manifest.id)}].executor.execute({ kind: "single-file", sourcePath: ${code(set)} });`);
		await obsidian.waitFor(() => inObsidian<boolean>(obsidian, `return Boolean(${buttonIn(EXECUTION, "Execute")});`), { message: "the preview with Execute" });
		await inObsidian(obsidian, `${buttonIn(EXECUTION, "Execute")}.click();`);
		if (answer) {
			await obsidian.waitFor(() => inObsidian<boolean>(obsidian, `return Boolean(${buttonIn(DISCLOSURE, answer)});`), { message: `the hook dialog with "${answer}"` });
			await inObsidian(obsidian, `${buttonIn(DISCLOSURE, answer)}.click();`);
		}
		await obsidian.waitFor(() => inObsidian<boolean>(obsidian, `return Boolean(${buttonIn(EXECUTION, "Close")});`), { message: "the summary with Close" });
		const asked = await inObsidian<boolean>(obsidian, `return Boolean(document.querySelector(${code(DISCLOSURE)}));`);
		await inObsidian(obsidian, `${buttonIn(EXECUTION, "Close")}.click();`);
		return asked;
	};

	await runSet(setOf(first), "Always enable");
	const kept = await plugin.waitForData<{ hookApprovals?: Record<string, unknown> }>(
		(data) => data.hookApprovals?.["before-skip"] !== undefined,
		{ message: "the approval of before-skip in data.json" },
	);
	expect(Object.keys(kept.hookApprovals ?? {})).toEqual(["before-skip"]);

	// As after a restart: the plugin loads again from data.json.
	await plugin.reload();
	expect(await runSet(setOf(second))).toBe(false);
	expect(await inObsidian<number>(obsidian, "return window.__hashiLiveHookRuns;")).toBe(2);
	expect(await obsidian.dev.runtimeErrors()).toEqual([]);
	});
});
