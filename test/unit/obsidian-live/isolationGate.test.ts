// @vitest-environment node
/**
 * Run-wide isolation gate (spec 008 T2.4, SDD ADR-8, PRD F1 AC1): fingerprints the
 * owner's real files before the whole live run and reports, after it, every file
 * that changed, appeared or vanished (the run-log reporter turns that into the
 * summary line and the exit code — runLog.test.ts). Skipped entirely when
 * Obsidian is unavailable. Fingerprints are injected or taken of temp
 * files only — never of the owner's real ones.
 */
import { describe, expect, it, vi } from "vitest";
import { createGlobalSetup } from "../../obsidian-live/globalSetup";
import type { FileFingerprint } from "../../obsidian-live/isolation";
import {
	compareModeFromEnv,
	createIsolationGate,
	isolationFiles,
	isolationLines,
	type IsolationGateDeps,
} from "../../obsidian-live/isolationGate";

const print = (p: string, sha = "a", mtimeMs = 1): FileFingerprint => ({ path: p, exists: true, sha256: sha, size: 1, mtimeMs });

/** Fake deps: `fingerprint` answers the queued snapshots in order. */
function deps(snapshots: FileFingerprint[][], overrides: Partial<IsolationGateDeps> = {}) {
	const queue = [...snapshots];
	const fp = vi.fn<IsolationGateDeps["fingerprint"]>(async () => queue.shift() ?? []);
	const files = vi.fn<IsolationGateDeps["files"]>(async () => ["/owner/obsidian.json", "/owner/vault/data.json"]);
	const d: IsolationGateDeps = { available: true, mode: "content+mtime", files, fingerprint: fp, ...overrides };
	return { d, fp, files };
}

describe("createIsolationGate", () => {
	it("reports OK with how many files it checked when nothing changed", async () => {
		const same = [print("/owner/obsidian.json"), { path: "/owner/vault/data.json", exists: false as const }];
		const { d, fp } = deps([same, same]);
		const gate = createIsolationGate(d);

		await gate.before();
		const outcome = await gate.after();
		expect(fp).toHaveBeenCalledTimes(2);
		expect(fp.mock.calls[1]?.[0]).toEqual(["/owner/obsidian.json", "/owner/vault/data.json"]);
		expect(outcome).toEqual({ ok: true, checked: 2, mode: "content+mtime" });
	});

	it("reports every changed, created and deleted file instead of throwing", async () => {
		const before = [print("/a"), print("/b"), { path: "/c", exists: false as const }];
		const after = [print("/a", "z"), { path: "/b", exists: false as const }, print("/c")];
		const gate = createIsolationGate(deps([before, after], { files: async () => ["/a", "/b", "/c"] }).d);

		await gate.before();
		expect(await gate.after()).toEqual({
			ok: false,
			checked: 3,
			mode: "content+mtime",
			changes: [
				{ path: "/a", change: "changed" },
				{ path: "/b", change: "deleted" },
				{ path: "/c", change: "created" },
			],
		});
	});

	it("treats an mtime-only change as a failure by default and as fine in content-only mode", async () => {
		const strict = createIsolationGate(deps([[print("/a", "x", 1)], [print("/a", "x", 2)]]).d);
		await strict.before();
		expect((await strict.after())?.ok).toBe(false);

		const lax = createIsolationGate(deps([[print("/a", "x", 1)], [print("/a", "x", 2)]], { mode: "content" }).d);
		await lax.before();
		expect((await lax.after())?.ok).toBe(true);
	});

	it("does nothing when Obsidian is unavailable (container, CI)", async () => {
		const { d, fp, files } = deps([], { available: false });
		const gate = createIsolationGate(d);
		await gate.before();
		expect(await gate.after()).toBeNull();
		expect(fp).not.toHaveBeenCalled();
		expect(files).not.toHaveBeenCalled();
	});

	it("reports FAIL (never throws) when the owner's files cannot be fingerprinted before or after", async () => {
		const broken = vi.fn<IsolationGateDeps["fingerprint"]>(async () => Promise.reject(new Error("EACCES /owner/obsidian.json")));
		const early = createIsolationGate(deps([], { fingerprint: broken }).d);
		await expect(early.before()).resolves.toBeUndefined();
		expect(await early.after()).toMatchObject({ ok: false, error: "EACCES /owner/obsidian.json" });

		const { d, fp } = deps([[print("/a")]]);
		const late = createIsolationGate(d);
		await late.before();
		fp.mockRejectedValueOnce(new Error("EIO /a"));
		expect(await late.after()).toMatchObject({ ok: false, checked: 2, error: "EIO /a" });
	});

	it("compares after only when it fingerprinted before", async () => {
		const { d, fp } = deps([]);
		expect(await createIsolationGate(d).after()).toBeNull();
		expect(fp).not.toHaveBeenCalled();
	});
});

describe("isolationLines", () => {
	it("prints one OK line with the file count and mode", () => {
		expect(isolationLines({ ok: true, checked: 3, mode: "content" })).toEqual(["Isolation: OK (3 files checked, mode content)"]);
	});

	it("prints FAIL naming every file, one per line, with the content-only hint in content+mtime mode", () => {
		const lines = isolationLines({
			ok: false,
			checked: 2,
			mode: "content+mtime",
			changes: [
				{ path: "/a", change: "changed" },
				{ path: "/b", change: "deleted" },
			],
		});
		expect(lines[0]).toBe("Isolation: FAIL — the live run touched the owner's files: /a, /b");
		expect(lines).toContain("- changed: /a");
		expect(lines).toContain("- deleted: /b");
		expect(lines.join("\n")).toMatch(/HASHI_OBSIDIAN_ISOLATION_MTIME=0/);
	});

	it("prints FAIL without the hint in content-only mode, and when the comparison itself failed", () => {
		const content = isolationLines({ ok: false, checked: 1, mode: "content", changes: [{ path: "/a", change: "changed" }] });
		expect(content.join("\n")).not.toMatch(/HASHI_OBSIDIAN_ISOLATION_MTIME/);
		expect(isolationLines({ ok: false, checked: 0, mode: "content", changes: [], error: "EACCES /a" })).toEqual([
			"Isolation: FAIL — could not compare the owner's files: EACCES /a",
		]);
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

describe("globalSetup", () => {
	it("only announces the run and returns no teardown — the run-log reporter owns the gate", async () => {
		const announce = vi.fn<() => void>();
		const teardown = await createGlobalSetup({ announce })();
		expect(announce).toHaveBeenCalledTimes(1);
		expect(teardown).toBeUndefined();
	});
});
