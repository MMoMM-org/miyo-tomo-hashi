// @vitest-environment node
/**
 * Run-wide isolation gate (spec 008 T2.4, SDD ADR-8, PRD F1 AC1): globalSetup
 * fingerprints the owner's real files before the whole live run and fails the
 * run in its teardown when any changed, appeared or vanished. Skipped entirely
 * when Obsidian is unavailable. Fingerprints are injected or taken of temp
 * files only — never of the owner's real ones.
 */
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGlobalSetup } from "../../obsidian-live/globalSetup";
import { fingerprint, type FileFingerprint } from "../../obsidian-live/isolation";
import {
	compareModeFromEnv,
	createIsolationGate,
	isolationFiles,
	type IsolationGateDeps,
} from "../../obsidian-live/isolationGate";

const print = (p: string, sha = "a", mtimeMs = 1): FileFingerprint => ({ path: p, exists: true, sha256: sha, size: 1, mtimeMs });

/** Fake deps: `fingerprint` answers the queued snapshots in order. */
function deps(snapshots: FileFingerprint[][], overrides: Partial<IsolationGateDeps> = {}) {
	const queue = [...snapshots];
	const lines: string[] = [];
	const fp = vi.fn<IsolationGateDeps["fingerprint"]>(async () => queue.shift() ?? []);
	const files = vi.fn<IsolationGateDeps["files"]>(async () => ["/owner/obsidian.json", "/owner/vault/data.json"]);
	const d: IsolationGateDeps = { available: true, mode: "content+mtime", files, fingerprint: fp, log: (l) => void lines.push(l), ...overrides };
	return { d, fp, files, lines };
}

describe("createIsolationGate", () => {
	it("passes when nothing changed and logs how many files it checked", async () => {
		const same = [print("/owner/obsidian.json"), { path: "/owner/vault/data.json", exists: false as const }];
		const { d, fp, lines } = deps([same, same]);
		const gate = createIsolationGate(d);

		await gate.before();
		await expect(gate.after()).resolves.toBeUndefined();
		expect(fp).toHaveBeenCalledTimes(2);
		expect(fp.mock.calls[1]?.[0]).toEqual(["/owner/obsidian.json", "/owner/vault/data.json"]);
		expect(lines.join("\n")).toMatch(/isolation: 2 owner files unchanged \(content\+mtime\)/);
	});

	it("fails naming every changed, created and deleted file", async () => {
		const before = [print("/a"), print("/b"), { path: "/c", exists: false as const }];
		const after = [print("/a", "z"), { path: "/b", exists: false as const }, print("/c")];
		const gate = createIsolationGate(deps([before, after]).d);

		await gate.before();
		const error = await gate.after().then(
			() => null,
			(e: unknown) => e as Error,
		);
		expect(error?.message).toMatch(/changed: \/a/);
		expect(error?.message).toMatch(/deleted: \/b/);
		expect(error?.message).toMatch(/created: \/c/);
		expect(error?.message, "names the content-only switch").toMatch(/HASHI_OBSIDIAN_ISOLATION_MTIME=0/);
	});

	it("treats an mtime-only change as a failure by default and as fine in content-only mode", async () => {
		const strict = createIsolationGate(deps([[print("/a", "x", 1)], [print("/a", "x", 2)]]).d);
		await strict.before();
		await expect(strict.after()).rejects.toThrow(/changed: \/a/);

		const lax = createIsolationGate(deps([[print("/a", "x", 1)], [print("/a", "x", 2)]], { mode: "content" }).d);
		await lax.before();
		await expect(lax.after()).resolves.toBeUndefined();
	});

	it("does nothing when Obsidian is unavailable (container, CI)", async () => {
		const { d, fp, files } = deps([], { available: false });
		const gate = createIsolationGate(d);
		await gate.before();
		await gate.after();
		expect(fp).not.toHaveBeenCalled();
		expect(files).not.toHaveBeenCalled();
	});

	it("compares after only when it fingerprinted before", async () => {
		const { d, fp } = deps([]);
		await createIsolationGate(d).after();
		expect(fp).not.toHaveBeenCalled();
	});
});

describe("compareModeFromEnv", () => {
	it("defaults to content+mtime and switches to content-only with HASHI_OBSIDIAN_ISOLATION_MTIME=0", () => {
		expect(compareModeFromEnv({})).toBe("content+mtime");
		expect(compareModeFromEnv({ HASHI_OBSIDIAN_ISOLATION_MTIME: "1" })).toBe("content+mtime");
		expect(compareModeFromEnv({ HASHI_OBSIDIAN_ISOLATION_MTIME: "0" })).toBe("content");
	});
});

describe("isolationFiles", () => {
	it("reads the owner's obsidian.json so every listed vault's Hashi data.json is fingerprinted", async () => {
		const readFile = vi.fn<(file: string) => Promise<string>>(async () => JSON.stringify({ vaults: { a: { path: "/Users/owner/Notes" } } }));
		const files = await isolationFiles({ home: "/Users/owner", repoRoot: "/repo", platform: "darwin", readFile });

		expect(readFile).toHaveBeenCalledWith("/Users/owner/Library/Application Support/obsidian/obsidian.json");
		expect(files).toContain("/Users/owner/Library/Application Support/obsidian/obsidian.json");
		expect(files).toContain("/Users/owner/Notes/.obsidian/plugins/miyo-tomo-hashi/data.json");
		expect(files).toContain("/repo/test/Hashi/.obsidian/plugins/miyo-tomo-hashi/data.json");
	});

	it("still lists the profile and the QA vault when the owner has no readable obsidian.json", async () => {
		const files = await isolationFiles({
			home: "/home/owner",
			repoRoot: "/repo",
			platform: "linux",
			readFile: () => Promise.reject(Object.assign(new Error("nope"), { code: "ENOENT" })),
		});
		expect(files).toEqual(["/home/owner/.config/obsidian/obsidian.json", "/repo/test/Hashi/.obsidian/plugins/miyo-tomo-hashi/data.json"]);
	});
});

describe("globalSetup wiring", () => {
	let dir: string;
	beforeEach(async () => {
		dir = await mkdtemp(path.join(tmpdir(), "hashi-gate-unit-"));
	});
	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	/** A real gate over temp files, driven through the globalSetup seam. */
	function setupFor(file: string, available = true) {
		const announce = vi.fn<() => void>();
		const gateDeps: IsolationGateDeps = { available, mode: "content+mtime", files: async () => [file], fingerprint, log: () => undefined };
		return { announce, setup: createGlobalSetup({ announce, gate: () => createIsolationGate(gateDeps) }) };
	}

	it("announces, fingerprints before the run and returns a teardown that fails on a change", async () => {
		const file = path.join(dir, "obsidian.json");
		await writeFile(file, "{}");
		const { announce, setup } = setupFor(file);

		const teardown = await setup();
		expect(announce).toHaveBeenCalledTimes(1);
		await writeFile(file, '{"vaults":{}}');
		await expect(teardown()).rejects.toThrow(/changed: .*obsidian\.json/);
	});

	it("returns a teardown that passes when the owner's files are untouched", async () => {
		const file = path.join(dir, "obsidian.json");
		await writeFile(file, "{}");
		const teardown = await setupFor(file).setup();
		await expect(teardown()).resolves.toBeUndefined();
	});

	it("skips the gate when Obsidian is unavailable, even if files change", async () => {
		const file = path.join(dir, "obsidian.json");
		await writeFile(file, "{}");
		const teardown = await setupFor(file, false).setup();
		await utimes(file, new Date(2000, 0, 1), new Date(2000, 0, 1));
		await expect(teardown()).resolves.toBeUndefined();
	});
});
