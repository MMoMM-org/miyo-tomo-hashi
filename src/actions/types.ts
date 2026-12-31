/**
 * Shared handler types for action handlers.
 *
 * HandlerContext is defined here so each handler imports from one place.
 * T3.6 (src/actions/index.ts) will re-export from this module.
 *
 * [ref: SDD/Handler Contract; plan/phase-3.md T3.2]
 */

import type { VaultFS } from "../vault/VaultFS.js";
import type { Clock } from "../executor/state.js";

export interface HandlerContext {
	readonly vault: VaultFS;
	readonly clock: Clock;
	/**
	 * Set only for the one action of an "Apply anyway" on a `text_at_top`
	 * refusal: the text between the note's first two `---` lines that the user
	 * saw and chose to delete with it (as `textAtTopOf` gives it). Any other
	 * text there is still refused; every other guard still applies (#257).
	 */
	readonly acceptedTextAtTop?: string;
}

/**
 * Return the directory portion of a vault-relative path.
 * dirOf("foo/bar/baz.md") === "foo/bar"
 * dirOf("baz.md") === ""
 */
export function dirOf(path: string): string {
	const idx = path.lastIndexOf("/");
	return idx === -1 ? "" : path.slice(0, idx);
}

/**
 * Strip the `tomo:` block from YAML frontmatter. The block includes the
 * key line and all indented children. Content outside frontmatter is
 * never touched.
 */
export function stripTomoFrontmatter(content: string): string {
	if (!content.startsWith("---\n")) return content;
	const endIdx = content.indexOf("\n---", 4);
	if (endIdx === -1) return content;

	const fm = content.slice(4, endIdx);
	const rest = content.slice(endIdx);
	const lines = fm.split("\n");
	const result: string[] = [];
	let skipping = false;

	for (const line of lines) {
		if (skipping) {
			if (line === "" || line[0] === " " || line[0] === "\t") continue;
			skipping = false;
		}
		if (/^tomo:/.test(line)) {
			skipping = true;
			continue;
		}
		result.push(line);
	}

	return `---\n${result.join("\n")}${rest}`;
}
