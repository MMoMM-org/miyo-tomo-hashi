// How obsidian-e2e starts Obsidian for the live tests. Used by
// scripts/obsidian-live.mjs, which describes the way they run.

import { readFileSync } from "node:fs";

const { id } = JSON.parse(readFileSync(new URL("manifest.json", import.meta.url), "utf8"));

export default {
	pluginId: id,
	pluginArtifacts: ["manifest.json", "main.js", "styles.css"],
	// Wait for the page only, not for the plugin. A plugin that does not load
	// must reach the tests: they show why.
	readyProbe: { kind: "eval", code: "app.workspace.layoutReady", match: "=> true" },
};
