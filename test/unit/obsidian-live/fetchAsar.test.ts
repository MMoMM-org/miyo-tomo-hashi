// @vitest-environment node
// Ported from MMoMM-org/obsidian-manabi test/live-unit/fetchAsar.test.ts (MIT).
// Changes: paths for test/unit/obsidian-live/, temp dir prefix, spec references,
// a check that the printed path fits version.ts's asar naming; `[\s\S]*` for the
// dotAll flag (tsconfig targets ES6).
/**
 * scripts/fetch-obsidian-asar.mjs (spec 008 T4.1, PRD F9 AC1, SDD ADR-10):
 * downloads and unpacks an Obsidian app asar into a cache, against a local
 * fake release server on loopback (no real network); with timeouts, size caps
 * and an https/host policy checked on every redirect hop, and no partial file
 * left behind on failure. Runs the script as a child process with plain
 * `node` (ADR-3); the URL policy is also tested directly.
 */

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_HOSTS, fetchChecked, urlProblem } from "../../../scripts/fetch-obsidian-asar.mjs";
import { asarVersionOf } from "../../obsidian-live/version";

const SCRIPT = path.resolve(__dirname, "../../../scripts/fetch-obsidian-asar.mjs");

type Route = (req: IncomingMessage, res: ServerResponse) => void;

let server: Server;
let base: string;
let cache: string;
let requests: string[];
/** Per-test overrides by request path; anything else falls back to the default fake release server. */
let routes: Record<string, Route>;

function defaultRoute(req: IncomingMessage, res: ServerResponse): void {
	const url = req.url ?? "";
	if (url === "/desktop-releases.json") {
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ minimumVersion: "1.1.9", latestVersion: "1.15.0" }));
		return;
	}
	const asset = /^\/download\/v(\d+\.\d+\.\d+)\/obsidian-\1\.asar\.gz$/.exec(url);
	if (asset && asset[1] !== "1.13.1") {
		res.writeHead(200, { "content-type": "application/octet-stream" });
		res.end(gzipSync(Buffer.from(`ASAR ${asset[1]}`)));
		return;
	}
	res.writeHead(404);
	res.end("Not Found");
}

beforeEach(async () => {
	cache = await mkdtemp(path.join(tmpdir(), "hashi-asar-cache-"));
	requests = [];
	routes = {};
	server = createServer((req, res) => {
		requests.push(req.url ?? "");
		(routes[req.url ?? ""] ?? defaultRoute)(req, res);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
	server.closeAllConnections();
	await new Promise<void>((resolve) => server.close(() => resolve()));
	await rm(cache, { recursive: true, force: true });
});

function run(args: string[], env: Record<string, string> = {}): Promise<{ code: number; stdout: string; stderr: string }> {
	return new Promise((resolve) => {
		execFile(
			process.execPath,
			[SCRIPT, ...args],
			{
				env: {
					...process.env,
					OBSIDIAN_ASAR_CACHE: cache,
					OBSIDIAN_RELEASES_DOWNLOAD: `${base}/download`,
					OBSIDIAN_RELEASES_JSON: `${base}/desktop-releases.json`,
					...env,
				},
				timeout: 20_000,
			},
			(error, stdout, stderr) => resolve({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr }),
		);
	});
}

const cacheFiles = async () => (await readdir(cache)).sort();

describe("fetch-obsidian-asar", () => {
	it("downloads, unpacks into the cache and prints only the asar path", async () => {
		const result = await run(["1.13.4"]);

		expect(result.code).toBe(0);
		expect(result.stdout).toBe(`${path.join(cache, "obsidian-1.13.4.asar")}\n`);
		expect(await readFile(result.stdout.trim(), "utf8")).toBe("ASAR 1.13.4");
		expect(requests).toEqual(["/download/v1.13.4/obsidian-1.13.4.asar.gz"]);
	});

	it("prints a path whose file name the version gate reads as the pinned version", async () => {
		const result = await run(["1.13.4"]);

		expect(result.code).toBe(0);
		expect(asarVersionOf(result.stdout.trim())).toBe("1.13.4");
	});

	it("serves a cached asar without any request", async () => {
		await writeFile(path.join(cache, "obsidian-1.14.4.asar"), "cached");

		const result = await run(["1.14.4"]);

		expect(result.code).toBe(0);
		expect(result.stdout.trim()).toBe(path.join(cache, "obsidian-1.14.4.asar"));
		expect(requests).toEqual([]);
	});

	it("resolves latest from desktop-releases.json", async () => {
		const result = await run(["latest"]);

		expect(result.code).toBe(0);
		expect(result.stdout.trim()).toBe(path.join(cache, "obsidian-1.15.0.asar"));
		expect(requests).toEqual(["/desktop-releases.json", "/download/v1.15.0/obsidian-1.15.0.asar.gz"]);
		expect(result.stderr).toMatch(/latest = 1\.15\.0.*installer.*1\.1\.9/);
	});

	it("fails with a clear message when no public asar exists, leaving no partial file", async () => {
		const result = await run(["1.13.1"]);

		expect(result.code).toBe(1);
		expect(result.stdout).toBe("");
		expect(result.stderr).toMatch(/No public asar for Obsidian 1\.13\.1[\s\S]*HTTP 404/);
		expect(result.stderr).toMatch(/insider/i);
		expect(await cacheFiles()).toEqual([]);
	});

	it.each([[], ["1.13"], ["v1.13.4"], ["1.13.4", "extra"]])("rejects the arguments %j with usage", async (...args) => {
		const result = await run(args as string[]);
		expect(result.code).toBe(2);
		expect(result.stderr).toMatch(/Usage: node scripts\/fetch-obsidian-asar\.mjs <x\.y\.z\|latest>/);
	});

	describe("timeouts", () => {
		it("gives up on a stalled desktop-releases.json", async () => {
			routes["/desktop-releases.json"] = () => undefined; // never answers

			const result = await run(["latest"], { OBSIDIAN_FETCH_TIMEOUT_MS: "300" });

			expect(result.code).toBe(1);
			expect(result.stderr).toMatch(/timed out after 300 ms/i);
		});

		it("gives up on a download that stalls mid-stream and removes the partial file", async () => {
			routes["/download/v1.13.4/obsidian-1.13.4.asar.gz"] = (_req, res) => {
				res.writeHead(200, { "content-type": "application/octet-stream" });
				res.write(gzipSync(Buffer.alloc(100_000)).subarray(0, 50)); // then stalls
			};

			const result = await run(["1.13.4"], { OBSIDIAN_DOWNLOAD_TIMEOUT_MS: "400" });

			expect(result.code).toBe(1);
			expect(result.stderr).toMatch(/timed out after 400 ms/i);
			expect(await cacheFiles()).toEqual([]);
		});
	});

	describe("size caps", () => {
		it("rejects a download whose content-length exceeds the cap before reading it", async () => {
			const body = gzipSync(Buffer.from("ASAR 1.13.4"));
			routes["/download/v1.13.4/obsidian-1.13.4.asar.gz"] = (_req, res) => {
				res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(body.length) });
				res.end(body);
			};

			const result = await run(["1.13.4"], { OBSIDIAN_ASAR_MAX_GZ_BYTES: "10" });

			expect(result.code).toBe(1);
			expect(result.stderr).toMatch(/too large: content-length \d+ exceeds 10 bytes/i);
			expect(await cacheFiles()).toEqual([]);
		});

		it("stops a compressed stream without content-length past the cap", async () => {
			routes["/download/v1.13.4/obsidian-1.13.4.asar.gz"] = (_req, res) => {
				res.writeHead(200, { "content-type": "application/octet-stream", "transfer-encoding": "chunked" });
				res.end(gzipSync(randomBytes(50_000))); // incompressible: ~50 KB on the wire
			};

			const result = await run(["1.13.4"], { OBSIDIAN_ASAR_MAX_GZ_BYTES: "1000" });

			expect(result.code).toBe(1);
			expect(result.stderr).toMatch(/compressed .*exceeds 1000 bytes/i);
			expect(await cacheFiles()).toEqual([]);
		});

		it("stops when the unpacked asar exceeds the cap and removes the partial file", async () => {
			routes["/download/v1.13.4/obsidian-1.13.4.asar.gz"] = (_req, res) => {
				res.writeHead(200, { "content-type": "application/octet-stream" });
				res.end(gzipSync(Buffer.alloc(1_000_000))); // a ~1 KB gzip bomb of 1 MB
			};

			const result = await run(["1.13.4"], { OBSIDIAN_ASAR_MAX_BYTES: "10000" });

			expect(result.code).toBe(1);
			expect(result.stderr).toMatch(/unpacked .*exceeds 10000 bytes/i);
			expect(await cacheFiles()).toEqual([]);
		});

		it("rejects an oversized desktop-releases.json", async () => {
			routes["/desktop-releases.json"] = (_req, res) => {
				res.writeHead(200, { "content-type": "application/json", "transfer-encoding": "chunked" });
				res.end(JSON.stringify({ latestVersion: "1.15.0", padding: "x".repeat(5_000) }));
			};

			const result = await run(["latest"], { OBSIDIAN_JSON_MAX_BYTES: "1000" });

			expect(result.code).toBe(1);
			expect(result.stderr).toMatch(/desktop-releases\.json .*exceeds 1000 bytes/i);
		});
	});

	describe("transport policy", () => {
		it("refuses a plain-http base URL for a remote host without any request", async () => {
			const result = await run(["1.13.4"], { OBSIDIAN_RELEASES_DOWNLOAD: "http://example.com/download" });

			expect(result.code).toBe(1);
			expect(result.stderr).toMatch(/only https/i);
			expect(requests).toEqual([]);
		});

		it("follows a redirect that passes the policy", async () => {
			const port = (server.address() as AddressInfo).port;
			routes["/download/v1.13.4/obsidian-1.13.4.asar.gz"] = (_req, res) => {
				// 127.0.0.1, not localhost: the server binds 127.0.0.1 only and localhost may resolve to ::1.
				// The localhost allowance itself is covered by the urlProblem cases below.
				res.writeHead(302, { location: `http://127.0.0.1:${port}/assets/obsidian-1.13.4.asar.gz` });
				res.end();
			};
			routes["/assets/obsidian-1.13.4.asar.gz"] = (_req, res) => {
				res.writeHead(200);
				res.end(gzipSync(Buffer.from("ASAR via redirect")));
			};

			const result = await run(["1.13.4"]);

			expect(result.code).toBe(0);
			expect(await readFile(result.stdout.trim(), "utf8")).toBe("ASAR via redirect");
		});

		it("refuses a redirect to plain http on a remote host before following it", async () => {
			routes["/download/v1.13.4/obsidian-1.13.4.asar.gz"] = (_req, res) => {
				res.writeHead(302, { location: "http://192.0.2.1/obsidian-1.13.4.asar.gz" });
				res.end();
			};

			const result = await run(["1.13.4"]);

			expect(result.code).toBe(1);
			expect(result.stderr).toMatch(/redirect[\s\S]*192\.0\.2\.1[\s\S]*only https/i);
			expect(await cacheFiles()).toEqual([]);
		});

		it("stops after too many redirects", async () => {
			routes["/download/v1.13.4/obsidian-1.13.4.asar.gz"] = (req, res) => {
				res.writeHead(302, { location: req.url ?? "/" });
				res.end();
			};

			const result = await run(["1.13.4"]);

			expect(result.code).toBe(1);
			expect(result.stderr).toMatch(/too many redirects/i);
		});
	});
});

describe("urlProblem", () => {
	const strict = { allowedHosts: DEFAULT_HOSTS };
	const open = { allowedHosts: null };

	it("allows the GitHub release hosts over https with the defaults", () => {
		for (const url of [
			"https://github.com/obsidianmd/obsidian-releases/releases/download/v1.13.4/obsidian-1.13.4.asar.gz",
			"https://release-assets.githubusercontent.com/github-production-release-asset/262342594/x",
			"https://objects.githubusercontent.com/github-production-release-asset-2e65be/x",
			"https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/desktop-releases.json",
		]) {
			expect(urlProblem(url, strict)).toBeNull();
		}
	});

	it("rejects other hosts with the defaults, and look-alike hosts", () => {
		expect(urlProblem("https://evil.example/obsidian.asar.gz", strict)).toMatch(/not an allowed host/);
		expect(urlProblem("https://github.com.evil.example/x", strict)).toMatch(/not an allowed host/);
	});

	it("allows any https host and loopback http when a base URL is overridden", () => {
		expect(urlProblem("https://mirror.example/x", open)).toBeNull();
		expect(urlProblem("http://127.0.0.1:8080/x", open)).toBeNull();
		expect(urlProblem("http://localhost:8080/x", open)).toBeNull();
	});

	it("rejects plain http to remote hosts, other schemes and garbage", () => {
		expect(urlProblem("http://github.com/x", strict)).toMatch(/only https/);
		expect(urlProblem("http://mirror.example/x", open)).toMatch(/only https/);
		expect(urlProblem("file:///etc/passwd", open)).toMatch(/only https/);
		expect(urlProblem("not a url", open)).toMatch(/invalid URL/i);
	});

	it("rejects loopback http under the default GitHub policy", () => {
		for (const url of ["http://127.0.0.1/x", "http://localhost/x", "http://[::1]/x"]) {
			expect(urlProblem(url, strict)).toMatch(/only https/);
		}
		expect(urlProblem("http://[::1]/x", open)).toBeNull();
	});
});

describe("fetchChecked", () => {
	const github = "https://github.com/obsidianmd/obsidian-releases/releases/download/v1.13.4/obsidian-1.13.4.asar.gz";

	function fakeFetch(location: string) {
		const calls: string[] = [];
		const impl: typeof fetch = async (input) => {
			const url = String(input);
			calls.push(url);
			return new Response(null, { status: 302, headers: { location } });
		};
		return { impl, calls };
	}

	it.each(["http://127.0.0.1/obsidian.asar.gz", "http://localhost:8080/x", "http://[::1]/x"])(
		"refuses a redirect from GitHub to loopback %s before following it",
		async (location) => {
			const fake = fakeFetch(location);
			await expect(fetchChecked(github, { allowedHosts: DEFAULT_HOSTS, timeoutMs: 1_000, what: "asar", fetchImpl: fake.impl })).rejects.toThrow(
				/Refusing redirect for asar.*only https/,
			);
			expect(fake.calls).toEqual([github]);
		},
	);

	it("follows a redirect to an allowed GitHub host", async () => {
		const target = "https://release-assets.githubusercontent.com/github-production-release-asset/1/x";
		const calls: string[] = [];
		const impl: typeof fetch = async (input) => {
			const url = String(input);
			calls.push(url);
			return url === github ? new Response(null, { status: 302, headers: { location: target } }) : new Response("ok", { status: 200 });
		};

		const { response } = await fetchChecked(github, { allowedHosts: DEFAULT_HOSTS, timeoutMs: 1_000, what: "asar", fetchImpl: impl });

		expect(response.status).toBe(200);
		expect(calls).toEqual([github, target]);
	});
});
