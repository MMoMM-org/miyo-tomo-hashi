// Ported from MMoMM-org/obsidian-manabi test/live/version.ts (MIT). Changes: minAppVersion read from
// manifest.json, expected version derived from the OBSIDIAN_ASAR file name when OBSIDIAN_EXPECT_VERSION
// is unset (one mismatch check instead of two), messages name both versions.
/**
 * Obsidian version gate of the live harness (spec 008, PRD F2 AC3, F9 AC2, SDD ADR-10).
 *
 * Why this file exists: a fresh `--user-data-dir` profile runs the installer's bundled
 * app unless an `obsidian-<x.y.z>.asar` is placed in it (`OBSIDIAN_ASAR`), and the
 * installer silently ignores an asar it cannot load. Live results from the wrong
 * version — or one below the plugin's minAppVersion — are meaningless, so the launch
 * fails with a message naming the running and the expected version.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const ASAR_NAME = /^obsidian-(\d+\.\d+\.\d+)\.asar$/;

export const FETCH_HINT =
	"Fetch a newer app with `node scripts/fetch-obsidian-asar.mjs <x.y.z|latest>` and pass its path as OBSIDIAN_ASAR (see docs/live-testing.md).";

/** Numeric comparison of dotted versions; missing parts count as 0. */
export function compareVersions(a: string, b: string): number {
	const pa = a.split(".").map(Number);
	const pb = b.split(".").map(Number);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

/** The version in an asar file name; Obsidian's loader only picks up `obsidian-<x.y.z>.asar`. */
export function asarVersionOf(file: string): string {
	const version = ASAR_NAME.exec(path.basename(file))?.[1];
	if (version === undefined) throw new Error(`OBSIDIAN_ASAR must be an app file named obsidian-<x.y.z>.asar, got ${file}`);
	return version;
}

/** `minAppVersion` from manifest.json text; throws when it is missing. */
export function readMinAppVersion(manifestJson: string): string {
	const manifest = JSON.parse(manifestJson) as { minAppVersion?: unknown };
	if (typeof manifest.minAppVersion !== "string" || manifest.minAppVersion === "") {
		throw new Error("manifest.json has no minAppVersion");
	}
	return manifest.minAppVersion;
}

export function loadMinAppVersion(repoRoot: string): string {
	return readMinAppVersion(readFileSync(path.join(repoRoot, "manifest.json"), "utf-8"));
}

export interface ExpectedVersion {
	version: string;
	/** Where the expectation comes from, for the message. */
	source: string;
}

/** `OBSIDIAN_EXPECT_VERSION`, else the version in the `OBSIDIAN_ASAR` file name, else null. */
export function expectedVersion(facts: { expectVersion?: string; asar?: string }): ExpectedVersion | null {
	if (facts.expectVersion !== undefined) return { version: facts.expectVersion, source: "OBSIDIAN_EXPECT_VERSION" };
	if (facts.asar !== undefined) return { version: asarVersionOf(facts.asar), source: `OBSIDIAN_ASAR ${path.basename(facts.asar)}` };
	return null;
}

export interface VersionFacts {
	/** The running app version (from the user agent); anything non-numeric counts as unreadable. */
	appVersion: string;
	minAppVersion: string;
	expectVersion?: string;
	asar?: string;
}

/** Null when the running version is usable, else the reason naming both versions. */
export function versionProblem(facts: VersionFacts): string | null {
	const { appVersion, minAppVersion } = facts;
	if (!/^\d+(\.\d+)*$/.test(appVersion)) return `Could not read the Obsidian version from the user agent (${appVersion}).`;
	const expected = expectedVersion(facts);
	if (expected !== null && compareVersions(appVersion, expected.version) !== 0) {
		const asarHint =
			facts.expectVersion === undefined
				? " The installer did not load the asar (it may be too old for that app version, or its bundled app is newer); update the installer."
				: "";
		return `Expected Obsidian ${expected.version} (${expected.source}) but it runs ${appVersion}.${asarHint}`;
	}
	if (compareVersions(appVersion, minAppVersion) < 0) {
		return `Obsidian ${appVersion} is below the plugin's minAppVersion ${minAppVersion}; live results would be meaningless. ${FETCH_HINT}`;
	}
	return null;
}
