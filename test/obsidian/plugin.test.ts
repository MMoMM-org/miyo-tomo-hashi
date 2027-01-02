/**
 * The live tests every plugin starts with (#263). They run in a real Obsidian,
 * with the built plugin in an empty vault that is deleted afterwards:
 * npm run live:test. What to know before you add one is in test/CLAUDE.md.
 */

import { expect } from "vitest";
import { inObsidian, manifest, openSettings, test } from "./setup";

test("loads without an error", async ({ obsidian }) => {
	// Obsidian swallows the error of a plugin that does not load, so load it again.
	const isLoaded = await inObsidian<boolean>(obsidian, `
		await app.plugins.disablePlugin(${JSON.stringify(manifest.id)});
		await app.plugins.loadPlugin(${JSON.stringify(manifest.id)});
		return ${JSON.stringify(manifest.id)} in app.plugins.plugins;
	`);

	expect(isLoaded).toBe(true);
	expect(await obsidian.dev.runtimeErrors()).toEqual([]);
});

test("Obsidian is in English, so a test can look for its texts", async ({ obsidian }) => {
	await openSettings(obsidian, "appearance");

	const dialog = await inObsidian<string>(obsidian, `return document.querySelector(".modal.mod-settings").innerText;`);
	expect(dialog).toContain("Appearance");
});

test("the settings page starts with the brand header", async ({ obsidian }) => {
	await openSettings(obsidian);

	// Hashi's page is declarative (spec 007); the header is a custom row (HeaderSection).
	const identity = await inObsidian<string>(obsidian, `
		const header = app.setting.activeTab.containerEl.querySelector(".hashi-header-identity");
		if (!header) throw new Error("The settings page has no .hashi-header-identity.");
		return header.innerText;
	`);
	expect(identity).toContain(manifest.name);
	expect(identity).toContain(`v${manifest.version}`);
	expect(identity).toContain("Documentation");
	expect(await obsidian.dev.runtimeErrors()).toEqual([]);
});

test("a changed setting is saved", async ({ obsidian, plugin }) => {
	await openSettings(obsidian);

	// insertText is what typing does: Obsidian gets the same events.
	const typed = `live-test-${Date.now()}`;
	await inObsidian(obsidian, `
		const rows = [...app.setting.activeTab.containerEl.querySelectorAll(".setting-item")];
		const row = rows.find((row) => row.querySelector(".setting-item-name")?.innerText === "Container component");
		const input = row?.querySelector("input");
		if (!input) throw new Error("There is no text field in a row Container component.");
		input.focus();
		input.select();
		document.execCommand("insertText", false, ${JSON.stringify(typed)});
		input.dispatchEvent(new Event("change", { bubbles: true }));
		input.blur();
	`);

	await plugin.waitForData<{ containerComponent?: string }>(
		(data) => data.containerComponent === typed,
		{ message: "the typed container component in data.json" },
	);
});
