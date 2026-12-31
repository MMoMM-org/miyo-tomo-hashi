/**
 * The path pre-flight against Obsidian's real `normalizePath`.
 *
 * Why this file exists: the shared obsidian mock's `normalizePath` only folds
 * backslashes and repeated slashes. The real one also strips leading and
 * trailing slashes, so a check that looked for `/` only after normalization
 * passed under the mock but let `/etc/hosts` through as `etc/hosts` in
 * Obsidian. These cases run with a copy of the real function.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const original = await importOriginal<typeof import("obsidian")>();
	return {
		...original,
		// Obsidian's normalizePath (obsidian 1.x): fold separators, trim
		// leading and trailing slashes, "" becomes "/", NBSP and U+202F become
		// a space, NFC.
		normalizePath: (path: string): string => {
			let result = path.replace(/([\\/])+/g, "/").replace(/(^\/+|\/+$)/g, "");
			if (result === "") result = "/";
			return result.replace(/\u00A0|\u202F/g, " ").normalize("NFC");
		},
	};
});

import { findUnsafeActionPath } from "../../../src/executor/pathPreflight.js";

const HOOKS_DIR = ".tomo-hashi/hooks";

function check(path: string): string | null {
	return findUnsafeActionPath({ actions: [{ id: "a1", action: "edit_note_text", path }] }, HOOKS_DIR);
}

describe("findUnsafeActionPath with Obsidian's real normalizePath", () => {
	it.each([
		["a POSIX absolute path", "/etc/hosts"],
		["a backslash absolute path", "\\etc\\hosts"],
		["a lone slash", "/"],
		["traversal", "../outside.md"],
		["a current-folder segment before the config folder", "./.obsidian/app.json"],
		["the config folder behind a leading slash", "/.obsidian/app.json"],
		["the config folder behind doubled backslashes", ".obsidian\\\\app.json"],
	])("refuses %s", (_label, path) => {
		expect(check(path)).not.toBeNull();
	});

	it("accepts a note inside the vault", () => {
		expect(check("Atlas/Notes/Café.md")).toBeNull();
	});
});
