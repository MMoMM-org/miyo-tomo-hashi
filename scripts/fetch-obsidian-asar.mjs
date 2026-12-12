#!/usr/bin/env node
// Ported from MMoMM-org/obsidian-manabi scripts/fetch-obsidian-asar.mjs (MIT).
// Changes: comments only (this header, spec references). Exists so the live
// Obsidian suite (spec 008, PRD F9, SDD ADR-10) can pin the app version: the
// printed path feeds OBSIDIAN_ASAR, whose file name test/obsidian-live/version.ts
// reads as the expected version. Runs with plain `node` (ADR-3), no npm script.
/**
 * Downloads an Obsidian desktop app asar for the live tests (docs/live-testing.md).
 *
 *   node scripts/fetch-obsidian-asar.mjs <x.y.z|latest>
 *
 * Gets `obsidian-<x.y.z>.asar.gz` from the GitHub releases of
 * obsidianmd/obsidian-releases, unpacks it into `.obsidian-cache/` (gitignored)
 * and prints the asar path on stdout, so it can feed OBSIDIAN_ASAR directly.
 * `latest` is resolved from that repo's desktop-releases.json. A cached asar
 * is reused without any request. Messages go to stderr.
 *
 * Only public releases are on GitHub; insider (early access) builds are not.
 *
 * Trust: TLS to the GitHub hosts plus the obsidianmd repo. Obsidian publishes
 * no hash for an older asar, so none is checked. Every redirect hop is
 * checked before it is followed: https only, and with the default URLs only
 * the GitHub hosts in DEFAULT_HOSTS. Plain http to loopback is allowed only
 * when a base URL is overridden (the tests' fake server). Downloads have timeouts and size caps.
 *
 * Overrides (used by the tests): OBSIDIAN_ASAR_CACHE, OBSIDIAN_RELEASES_DOWNLOAD,
 * OBSIDIAN_RELEASES_JSON, OBSIDIAN_FETCH_TIMEOUT_MS, OBSIDIAN_DOWNLOAD_TIMEOUT_MS,
 * OBSIDIAN_JSON_MAX_BYTES, OBSIDIAN_ASAR_MAX_GZ_BYTES, OBSIDIAN_ASAR_MAX_BYTES.
 */

import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGunzip } from "node:zlib";

/** GitHub release download, its asset redirect targets and the raw file host. */
export const DEFAULT_HOSTS = ["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com", "raw.githubusercontent.com"];
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

const DEFAULT_DOWNLOAD = "https://github.com/obsidianmd/obsidian-releases/releases/download";
const DEFAULT_JSON = "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/desktop-releases.json";
const RELEASES_PAGE = "https://github.com/obsidianmd/obsidian-releases/releases";
const VERSION = /^\d+\.\d+\.\d+$/;
const USAGE = "Usage: node scripts/fetch-obsidian-asar.mjs <x.y.z|latest>";
const MAX_REDIRECTS = 5;
const MB = 1024 * 1024;

class UsageError extends Error {}

/**
 * Null when `url` may be requested, else why not. `allowedHosts: null` (a
 * base URL was overridden) allows any https host and plain http to loopback;
 * otherwise only https to the listed hosts.
 */
export function urlProblem(url, { allowedHosts }) {
	let parsed;
	try {
		parsed = new URL(url);
	} catch {
		return `invalid URL: ${url}`;
	}
	if (parsed.protocol === "http:" && allowedHosts === null && LOOPBACK.has(parsed.hostname)) return null;
	if (parsed.protocol !== "https:") {
		return `${url}: only https is allowed${allowedHosts === null ? " (plain http only to loopback)" : ""}`;
	}
	if (allowedHosts !== null && !allowedHosts.includes(parsed.hostname)) return `${url}: ${parsed.hostname} is not an allowed host (${allowedHosts.join(", ")})`;
	return null;
}

const log = (message) => process.stderr.write(`${message}\n`);

function numberEnv(name, fallback) {
	const value = Number(process.env[name]);
	return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * fetch that checks each URL against the policy before requesting it,
 * following redirects itself. `fetchImpl` is injectable for tests.
 */
export async function fetchChecked(url, { allowedHosts, timeoutMs, what, fetchImpl = fetch }) {
	const signal = AbortSignal.timeout(timeoutMs);
	let current = url;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		const problem = urlProblem(current, { allowedHosts });
		if (problem !== null) throw new Error(hop === 0 ? `Refusing ${what}: ${problem}` : `Refusing redirect for ${what} to ${problem}`);
		let response;
		try {
			response = await fetchImpl(current, { redirect: "manual", signal });
		} catch (error) {
			throw timeoutAware(error, what, timeoutMs);
		}
		const location = response.headers.get("location");
		if (response.status >= 300 && response.status < 400 && location !== null) {
			await response.body?.cancel();
			current = new URL(location, current).href;
			continue;
		}
		return { response, signal };
	}
	throw new Error(`Too many redirects for ${what} (more than ${MAX_REDIRECTS})`);
}

function timeoutAware(error, what, timeoutMs) {
	const name = error?.name ?? error?.cause?.name;
	if (name === "TimeoutError" || name === "AbortError") return new Error(`${what} timed out after ${timeoutMs} ms`);
	return error instanceof Error ? error : new Error(String(error));
}

/** Errors once more than `max` bytes passed through. */
function byteCap(max, label) {
	let seen = 0;
	return new Transform({
		transform(chunk, _encoding, callback) {
			seen += chunk.length;
			if (seen > max) callback(new Error(`${label} exceeds ${max} bytes`));
			else callback(null, chunk);
		},
	});
}

function tooLarge(response, max, label) {
	const length = Number(response.headers.get("content-length"));
	if (Number.isFinite(length) && length > max) throw new Error(`${label} too large: content-length ${length} exceeds ${max} bytes`);
}

async function latestVersion() {
	const jsonUrl = process.env.OBSIDIAN_RELEASES_JSON || DEFAULT_JSON;
	const timeoutMs = numberEnv("OBSIDIAN_FETCH_TIMEOUT_MS", 30_000);
	const maxBytes = numberEnv("OBSIDIAN_JSON_MAX_BYTES", 1 * MB);
	const what = "desktop-releases.json";
	const { response } = await fetchChecked(jsonUrl, { allowedHosts: jsonUrl === DEFAULT_JSON ? DEFAULT_HOSTS : null, timeoutMs, what });
	if (!response.ok || response.body === null) throw new Error(`Cannot read ${jsonUrl}: HTTP ${response.status}`);
	tooLarge(response, maxBytes, what);
	const chunks = [];
	try {
		await pipeline(Readable.fromWeb(response.body), byteCap(maxBytes, what), async function* (source) {
			for await (const chunk of source) chunks.push(chunk);
		});
	} catch (error) {
		throw timeoutAware(error, what, timeoutMs);
	}
	const releases = JSON.parse(Buffer.concat(chunks).toString("utf8"));
	if (typeof releases.latestVersion !== "string" || !VERSION.test(releases.latestVersion)) throw new Error(`No latestVersion in ${jsonUrl}`);
	log(`latest = ${releases.latestVersion} (needs installer >= ${releases.minimumVersion ?? "?"})`);
	return releases.latestVersion;
}

async function exists(file) {
	try {
		return (await stat(file)).size > 0;
	} catch {
		return false;
	}
}

async function download(version, target) {
	const downloadBase = process.env.OBSIDIAN_RELEASES_DOWNLOAD || DEFAULT_DOWNLOAD;
	const timeoutMs = numberEnv("OBSIDIAN_DOWNLOAD_TIMEOUT_MS", 10 * 60_000);
	const maxGz = numberEnv("OBSIDIAN_ASAR_MAX_GZ_BYTES", 500 * MB);
	const maxAsar = numberEnv("OBSIDIAN_ASAR_MAX_BYTES", 1024 * MB);
	const url = `${downloadBase}/v${version}/obsidian-${version}.asar.gz`;
	const what = `obsidian-${version}.asar.gz`;
	log(`downloading ${url}`);
	const { response } = await fetchChecked(url, { allowedHosts: downloadBase === DEFAULT_DOWNLOAD ? DEFAULT_HOSTS : null, timeoutMs, what });
	if (!response.ok || response.body === null) {
		throw new Error(
			`No public asar for Obsidian ${version} at ${url} (HTTP ${response.status}). ` +
				`Insider builds are not published on GitHub; pick a public version from ${RELEASES_PAGE}.`,
		);
	}
	tooLarge(response, maxGz, what);
	const partial = `${target}.partial-${process.pid}`;
	try {
		await pipeline(
			Readable.fromWeb(response.body),
			byteCap(maxGz, `compressed ${what}`),
			createGunzip(),
			byteCap(maxAsar, `unpacked obsidian-${version}.asar`),
			createWriteStream(partial),
		);
		await rename(partial, target);
	} catch (error) {
		await rm(partial, { force: true });
		throw timeoutAware(error, what, timeoutMs);
	}
}

async function main(args) {
	if (args.length !== 1 || !(args[0] === "latest" || VERSION.test(args[0]))) throw new UsageError(USAGE);
	const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
	const cache = process.env.OBSIDIAN_ASAR_CACHE || path.join(repoRoot, ".obsidian-cache");
	const version = args[0] === "latest" ? await latestVersion() : args[0];
	const target = path.join(cache, `obsidian-${version}.asar`);
	if (await exists(target)) {
		log(`cached: ${target}`);
	} else {
		await mkdir(cache, { recursive: true });
		await download(version, target);
	}
	process.stdout.write(`${target}\n`);
}

// Run only as a script, not when imported (the tests import urlProblem).
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	main(process.argv.slice(2)).catch((error) => {
		log(error instanceof Error ? error.message : String(error));
		process.exit(error instanceof UsageError ? 2 : 1);
	});
}
