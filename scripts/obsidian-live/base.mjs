// The exit codes, limits and paths that every part of obsidian-live.mjs shares, and its
// kind of error. It imports nothing, so every part can import it.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

export const EXIT_FAILED = 1;
export const EXIT_WRONG_CALL = 2;
export const EXIT_NO_OBSIDIAN = 3;

export const DEFAULT_OBSIDIAN = {
	darwin: "/Applications/Obsidian.app/Contents/MacOS/Obsidian",
	linux: "/opt/Obsidian/obsidian",
};

/** The list of documentation images, as seen from the repo. */
export const SHOT_LIST = "test/obsidian/shots.mjs";

/** Where a failed shot leaves its reason and its pictures, as seen from the repo. */
export const FAILED_FOLDER = ".obsidian-live/failed";

// How long to wait for what, in milliseconds.
export const LIMITS = {
	startMs: 90_000, // Obsidian's first page; for "test" obsidian-e2e ends the start itself
	startSpareMs: 10_000, // more for obsidian-e2e, until it is ended too
	waitMs: 15_000, // one condition in Obsidian's page
	sceneMs: 60_000, // the whole scene of a shot
	askMs: 3_000, // one question over the debugging port, before the next try
	closedMs: 1_000, // without a window, until Obsidian counts as closed
	refusedMs: 5_000, // the same without its debugging port; a crash can take a while to end it
	stopMs: 15_000, // obsidian-e2e stop, which has no limit of its own
	graceMs: 5_000, // from SIGTERM to SIGKILL
	pipeMs: 500, // for the last output of a program that has ended
	settleMs: 2_000, // for an Obsidian that appears after an interrupted start
	outputMs: 10_000, // for a slow reader of the output, at the very end
};

/** An error with a message for the caller and the exit code it leads to. */
export class LiveError extends Error {
	constructor(exitCode, message) {
		super(message);
		this.exitCode = exitCode;
	}
}

/**
 * A value as a part of code for Obsidian's page. JSON alone leaves characters as they are
 * that can end a script or a line there.
 */
export function inCode(value) {
	return String(JSON.stringify(value)).replace(/[<>\u2028\u2029]/g, (each) => `\\u${each.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
