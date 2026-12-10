// @vitest-environment node
/**
 * Isolation fingerprint of the live harness (spec 008 T1.6, SDD ADR-8, PRD F1
 * AC1): the owner's real Obsidian profile and real Hashi data are fingerprinted
 * before and after a run, and any change fails the run naming the file. Unit
 * tests only ever fingerprint temp files — never the owner's real ones.
 */
import { mkdir, mkdtemp, rm, unlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	assertIsolated,
	compareFingerprints,
	defaultIsolationFiles,
	filesWrittenSince,
	fingerprint,
	hashiDataPathsFromProfile,
} from "../../obsidian-live/isolation";

let dir: string;
let profile: string;
let data: string;

beforeEach(async () => {
	dir = await mkdtemp(path.join(tmpdir(), "hashi-isolation-unit-"));
	profile = path.join(dir, "obsidian.json");
	data = path.join(dir, "data.json");
	await writeFile(profile, '{"vaults":{}}');
	await writeFile(data, '{"settings_version":3}');
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("fingerprint", () => {
	it("records hash, size and mtime of existing files and marks absent ones", async () => {
		const absent = path.join(dir, "missing", "data.json");
		const prints = await fingerprint([profile, absent]);

		expect(prints[0]).toMatchObject({ path: profile, exists: true, size: 13 });
		expect(prints[0]?.exists === true && /^[0-9a-f]{64}$/.test(prints[0].sha256)).toBe(true);
		expect(prints[0]?.exists === true && prints[0].mtimeMs > 0).toBe(true);
		expect(prints[1]).toEqual({ path: absent, exists: false });
	});
});

describe("compareFingerprints", () => {
	it("reports no change when nothing was touched", async () => {
		const before = await fingerprint([profile, data]);
		const after = await fingerprint([profile, data]);
		expect(compareFingerprints(before, after)).toEqual([]);
	});

	it("names a file whose content changed", async () => {
		const before = await fingerprint([profile, data]);
		await writeFile(data, '{"settings_version":4}');
		expect(compareFingerprints(before, await fingerprint([profile, data]))).toEqual([
			{ path: data, change: "changed" },
		]);
	});

	it("names a file whose mtime changed with identical content", async () => {
		const before = await fingerprint([profile]);
		await utimes(profile, new Date(2000, 0, 1), new Date(2000, 0, 1));
		expect(compareFingerprints(before, await fingerprint([profile]))).toEqual([
			{ path: profile, change: "changed" },
		]);
	});

	it("ignores an mtime-only change in content-only mode but still names a content change", async () => {
		const before = await fingerprint([profile, data]);
		await utimes(profile, new Date(2000, 0, 1), new Date(2000, 0, 1));
		await writeFile(data, '{"settings_version":4}');
		expect(compareFingerprints(before, await fingerprint([profile, data]), "content")).toEqual([
			{ path: data, change: "changed" },
		]);
	});

	it("names a created and a deleted file", async () => {
		const created = path.join(dir, "new-data.json");
		const before = await fingerprint([data, created]);
		await unlink(data);
		await writeFile(created, "{}");
		expect(compareFingerprints(before, await fingerprint([data, created]))).toEqual([
			{ path: data, change: "deleted" },
			{ path: created, change: "created" },
		]);
	});

	it("treats an absent real Hashi data.json that stays absent as a valid state", async () => {
		const absent = path.join(dir, "vault", ".obsidian", "plugins", "miyo-tomo-hashi", "data.json");
		const before = await fingerprint([profile, absent]);
		const after = await fingerprint([profile, absent]);
		expect(compareFingerprints(before, after)).toEqual([]);
		expect(() => assertIsolated(before, after)).not.toThrow();
	});
});

describe("assertIsolated", () => {
	it("throws an error naming every changed file", async () => {
		const before = await fingerprint([profile, data]);
		await writeFile(profile, '{"vaults":{"x":{}}}');
		await unlink(data);
		const after = await fingerprint([profile, data]);

		expect(() => assertIsolated(before, after)).toThrow(/changed: .*obsidian\.json/);
		expect(() => assertIsolated(before, after)).toThrow(/deleted: .*data\.json/);
	});

	it("passes the comparison mode through: an mtime-only change is fine in content-only mode", async () => {
		const before = await fingerprint([profile]);
		await utimes(profile, new Date(2000, 0, 1), new Date(2000, 0, 1));
		const after = await fingerprint([profile]);
		expect(() => assertIsolated(before, after, "content")).not.toThrow();
		expect(() => assertIsolated(before, after)).toThrow(/changed: .*obsidian\.json/);
	});
});

describe("defaultIsolationFiles", () => {
	it("lists the macOS Obsidian profile and the QA vault's Hashi data.json", () => {
		const files = defaultIsolationFiles({ home: "/Users/owner", repoRoot: "/repo", platform: "darwin" });
		expect(files).toContain("/Users/owner/Library/Application Support/obsidian/obsidian.json");
		expect(files).toContain("/repo/test/Hashi/.obsidian/plugins/miyo-tomo-hashi/data.json");
	});

	it("uses ~/.config/obsidian on Linux", () => {
		const files = defaultIsolationFiles({ home: "/home/owner", repoRoot: "/repo", platform: "linux" });
		expect(files).toContain("/home/owner/.config/obsidian/obsidian.json");
	});

	it("adds the Hashi data.json of every vault the profile lists, without duplicates", () => {
		const files = defaultIsolationFiles({
			home: "/Users/owner",
			repoRoot: "/repo",
			platform: "darwin",
			profileJson: JSON.stringify({
				vaults: { a: { path: "/Users/owner/Notes" }, b: { path: "/repo/test/Hashi" } },
			}),
		});
		expect(files).toContain("/Users/owner/Notes/.obsidian/plugins/miyo-tomo-hashi/data.json");
		expect(files.filter((f) => f.endsWith("test/Hashi/.obsidian/plugins/miyo-tomo-hashi/data.json"))).toHaveLength(1);
	});
});

describe("hashiDataPathsFromProfile", () => {
	it("returns [] for a missing or malformed profile", () => {
		expect(hashiDataPathsFromProfile(undefined)).toEqual([]);
		expect(hashiDataPathsFromProfile("not json")).toEqual([]);
		expect(hashiDataPathsFromProfile('{"vaults":{"a":{"nopath":1}}}')).toEqual([]);
	});
});

describe("filesWrittenSince", () => {
	it("lists files modified at or after the cutoff, skipping excluded folders", async () => {
		const old = new Date(2000, 0, 1);
		await utimes(profile, old, old);
		await utimes(data, old, old);
		await mkdir(path.join(dir, "output", "run"), { recursive: true });
		await mkdir(path.join(dir, "src"), { recursive: true });
		const cutoff = Date.now() - 1000;
		await writeFile(path.join(dir, "output", "run", "run.log"), "x");
		await writeFile(path.join(dir, "src", "stray.md"), "x");

		const written = await filesWrittenSince(dir, cutoff, ["output"]);
		expect(written).toEqual([path.join(dir, "src", "stray.md")]);
	});

	it("returns nothing when only old files are present", async () => {
		const old = new Date(2000, 0, 1);
		await utimes(profile, old, old);
		await utimes(data, old, old);
		expect(await filesWrittenSince(dir, Date.now() - 1000, [])).toEqual([]);
	});
});
