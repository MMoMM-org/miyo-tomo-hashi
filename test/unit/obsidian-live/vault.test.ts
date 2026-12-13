// @vitest-environment node
/**
 * Temp vault and temp Obsidian profile of the live harness (spec 008 T1.3,
 * SDD ADR-5, PRD F1 AC2): the vault holds only the seeded files plus the
 * fresh build with Hashi enabled; the profile lists only that vault and
 * disables app updates.
 */
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempVault, newVaultId, PLUGIN_ID, vaultWriter, writeProfile } from "../../obsidian-live/vault";

let scratch: string;
let pluginDir: string;

beforeEach(async () => {
	// realpath: createTempVault returns a resolved path, and macOS tmpdir() is a symlink (/var -> /private/var).
	scratch = await realpath(await mkdtemp(path.join(tmpdir(), "hashi-live-unit-")));
	pluginDir = path.join(scratch, "build");
	await mkdir(pluginDir);
	await writeFile(path.join(pluginDir, "main.js"), "module.exports = {};");
	await writeFile(path.join(pluginDir, "manifest.json"), JSON.stringify({ id: "miyo-tomo-hashi" }));
	await writeFile(path.join(pluginDir, "styles.css"), ".hashi {}");
});

afterEach(async () => {
	await rm(scratch, { recursive: true, force: true });
});

const read = (vault: string, rel: string): Promise<string> => readFile(path.join(vault, rel), "utf8");
const leftovers = async (): Promise<string[]> => (await readdir(scratch)).filter((n) => n.startsWith("hashi-live-vault-"));

describe("createTempVault", () => {
	it("writes each file at its vault-relative path, creating folders, text and bytes", async () => {
		const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff]);
		const vault = await createTempVault({ "Notes/Ä note.md": "# Ä\n", "top.md": "x", "Assets/pic.png": bytes }, { pluginDir, tmpRoot: scratch });

		expect(await read(vault, "Notes/Ä note.md")).toBe("# Ä\n");
		expect(await read(vault, "top.md")).toBe("x");
		expect(new Uint8Array(await readFile(path.join(vault, "Assets/pic.png")))).toEqual(bytes);
		expect(path.dirname(vault)).toBe(scratch);
		expect(path.basename(vault)).toMatch(/^hashi-live-vault-/);
	});

	it("installs the build into Hashi's plugin folder and enables it", async () => {
		const vault = await createTempVault({}, { pluginDir, tmpRoot: scratch });

		expect(PLUGIN_ID).toBe("miyo-tomo-hashi");
		expect(JSON.parse(await read(vault, ".obsidian/community-plugins.json"))).toEqual(["miyo-tomo-hashi"]);
		expect((await readdir(path.join(vault, ".obsidian/plugins/miyo-tomo-hashi"))).sort()).toEqual(["main.js", "manifest.json", "styles.css"]);
		expect(await read(vault, ".obsidian/plugins/miyo-tomo-hashi/main.js")).toBe("module.exports = {};");
		expect(await read(vault, ".obsidian/plugins/miyo-tomo-hashi/styles.css")).toBe(".hashi {}");
	});

	it("holds only the seeded files plus the generated config and the build", async () => {
		const vault = await createTempVault({ "A.md": "a", ".obsidian/plugins/miyo-tomo-hashi/data.json": "{}" }, { pluginDir, tmpRoot: scratch });

		expect((await readdir(vault)).sort()).toEqual([".obsidian", "A.md"]);
		expect((await readdir(path.join(vault, ".obsidian"))).sort()).toEqual(["app.json", "community-plugins.json", "plugins"]);
		expect(await readdir(path.join(vault, ".obsidian/plugins"))).toEqual(["miyo-tomo-hashi"]);
		expect((await readdir(path.join(vault, ".obsidian/plugins/miyo-tomo-hashi"))).sort()).toEqual(["data.json", "main.js", "manifest.json", "styles.css"]);
	});

	it("turns Obsidian's native menus off, so context menus are DOM menus a check can see (macOS default is native)", async () => {
		const vault = await createTempVault({ "A.md": "a" }, { pluginDir, tmpRoot: scratch });
		expect(JSON.parse(await read(vault, ".obsidian/app.json"))).toEqual({ nativeMenus: false });
	});

	it("merges nativeMenus false into a seeded app.json, keeping the seed's keys", async () => {
		const vault = await createTempVault({ ".obsidian/app.json": '{"livePreview":false,"tabSize":2}' }, { pluginDir, tmpRoot: scratch });
		expect(JSON.parse(await read(vault, ".obsidian/app.json"))).toEqual({ livePreview: false, tabSize: 2, nativeMenus: false });
	});

	it("keeps a nativeMenus value the seed sets itself", async () => {
		const vault = await createTempVault({ ".obsidian/app.json": '{"nativeMenus":true}' }, { pluginDir, tmpRoot: scratch });
		expect(JSON.parse(await read(vault, ".obsidian/app.json"))).toEqual({ nativeMenus: true });
	});

	it("rejects a seeded app.json that is not a JSON object, leaving nothing behind", async () => {
		await expect(createTempVault({ ".obsidian/app.json": "[1]" }, { pluginDir, tmpRoot: scratch })).rejects.toThrow(/app\.json.*JSON object/);
		await expect(createTempVault({ ".obsidian/app.json": "{oops" }, { pluginDir, tmpRoot: scratch })).rejects.toThrow(/app\.json.*JSON object/);
		expect(await leftovers()).toEqual([]);
	});

	it("lets other seeded files override the generated Obsidian config", async () => {
		const vault = await createTempVault({ ".obsidian/community-plugins.json": "[]" }, { pluginDir, tmpRoot: scratch });
		expect(await read(vault, ".obsidian/community-plugins.json")).toBe("[]");
	});

	it("aborts with 'run npm run build first' when build/ is missing, leaving nothing behind", async () => {
		await rm(pluginDir, { recursive: true });

		await expect(createTempVault({}, { pluginDir, tmpRoot: scratch })).rejects.toThrow(/run npm run build first/);
		expect(await leftovers()).toEqual([]);
	});

	it.each(["main.js", "manifest.json", "styles.css"])("aborts when the build lacks %s", async (name) => {
		await rm(path.join(pluginDir, name));

		await expect(createTempVault({}, { pluginDir, tmpRoot: scratch })).rejects.toThrow(new RegExp(`${name.replace(".", "\\.")}.*run npm run build first`));
		expect(await leftovers()).toEqual([]);
	});

	it.each(["../escape.md", "/abs.md", "a/../../b.md", ""])("rejects the unsafe path %j", async (bad) => {
		await expect(createTempVault({ [bad]: "x" }, { pluginDir, tmpRoot: scratch })).rejects.toThrow(/vault-relative/);
		expect(await leftovers()).toEqual([]);
	});
});

describe("writeProfile", () => {
	it("registers only the temp vault as open and disables updates", async () => {
		const profile = path.join(scratch, "profile");
		await mkdir(profile);

		await writeProfile(profile, { vaultPath: "/tmp/v", vaultId: "0123456789abcdef", now: 1700000000000 });

		expect(JSON.parse(await readFile(path.join(profile, "obsidian.json"), "utf8"))).toEqual({
			updateDisabled: true,
			vaults: { "0123456789abcdef": { path: "/tmp/v", ts: 1700000000000, open: true } },
		});
		expect(await readdir(profile)).toEqual(["obsidian.json"]);
	});

	it("copies OBSIDIAN_ASAR into the profile under the loader's file name", async () => {
		const profile = path.join(scratch, "profile");
		await mkdir(profile);
		const asar = path.join(scratch, "obsidian-1.15.0.asar");
		await writeFile(asar, "app bundle");

		await writeProfile(profile, { vaultPath: "/tmp/v", vaultId: "0123456789abcdef", asarPath: asar });

		expect((await readdir(profile)).sort()).toEqual(["obsidian-1.15.0.asar", "obsidian.json"]);
		expect(await readFile(path.join(profile, "obsidian-1.15.0.asar"), "utf8")).toBe("app bundle");
		expect(await readFile(asar, "utf8")).toBe("app bundle");
	});

	it("rejects an asar whose name carries no version, and a missing asar", async () => {
		const profile = path.join(scratch, "profile");
		await mkdir(profile);
		const unnamed = path.join(scratch, "app.asar");
		await writeFile(unnamed, "x");

		await expect(writeProfile(profile, { vaultPath: "/tmp/v", vaultId: "0123456789abcdef", asarPath: unnamed })).rejects.toThrow(
			/obsidian-<x\.y\.z>\.asar/,
		);
		await expect(
			writeProfile(profile, { vaultPath: "/tmp/v", vaultId: "0123456789abcdef", asarPath: path.join(scratch, "obsidian-9.9.9.asar") }),
		).rejects.toThrow(/OBSIDIAN_ASAR not found/);
	});
});

describe("newVaultId", () => {
	it("is 16 lowercase hex characters and differs per call", () => {
		const a = newVaultId();
		expect(a).toMatch(/^[0-9a-f]{16}$/);
		expect(newVaultId()).not.toBe(a);
	});
});

describe("vaultWriter (restart mutations, T2.3)", () => {
	it("writes (creating folders), reads and removes files inside the vault", async () => {
		const vault = await createTempVault({ "a.md": "old" }, { pluginDir, tmpRoot: scratch });
		const writer = vaultWriter(vault);
		await writer.write(`.obsidian/plugins/${PLUGIN_ID}/data.json`, '{"x":1}');
		await writer.write("New/b.md", new Uint8Array([0x41]));
		expect(await read(vault, `.obsidian/plugins/${PLUGIN_ID}/data.json`)).toBe('{"x":1}');
		expect(await writer.read("New/b.md")).toBe("A");
		await writer.remove("a.md");
		await writer.remove("never-existed.md");
		await expect(readFile(path.join(vault, "a.md"))).rejects.toThrow(/ENOENT/);
	});

	it.each(["../outside.md", "/etc/passwd", "a/../../x", "", ".", "a/..", "./", "a/../", "x/..", "x/../", "..\\outside.md"])("refuses %j (outside the temp vault, or the vault itself)", async (rel) => {
		const vault = await createTempVault({}, { pluginDir, tmpRoot: scratch });
		const writer = vaultWriter(vault);
		await expect(writer.write(rel, "x")).rejects.toThrow(/vault-relative/);
		await expect(writer.remove(rel)).rejects.toThrow(/vault-relative/);
		expect(await readdir(scratch)).not.toContain("outside.md");
	});

	it("never removes the vault itself", async () => {
		const vault = await createTempVault({ "keep.md": "k" }, { pluginDir, tmpRoot: scratch });
		const writer = vaultWriter(vault);
		for (const rel of ["./", "a/../", "x/.."]) await expect(writer.remove(rel)).rejects.toThrow(/vault-relative/);
		expect(await read(vault, "keep.md")).toBe("k");
	});

	it("accepts a file whose name starts with two dots", async () => {
		const vault = await createTempVault({}, { pluginDir, tmpRoot: scratch });
		const writer = vaultWriter(vault);
		await writer.write("..notes.md", "dots");
		expect(await read(vault, "..notes.md")).toBe("dots");
	});

	describe("symlinks inside the vault that point outside", () => {
		let outside: string;
		let vault: string;
		beforeEach(async () => {
			outside = path.join(scratch, "outside");
			await mkdir(outside);
			await writeFile(path.join(outside, "secret.md"), "secret");
			vault = await createTempVault({}, { pluginDir, tmpRoot: scratch });
			await symlink(outside, path.join(vault, "link"));
			await symlink(path.join(outside, "secret.md"), path.join(vault, "file-link.md"));
		});

		it("refuses to write, read or remove through a linked folder", async () => {
			const writer = vaultWriter(vault);
			await expect(writer.write("link/new.md", "x")).rejects.toThrow(/outside the vault/);
			await expect(writer.write("link/deep/new.md", "x")).rejects.toThrow(/outside the vault/);
			await expect(writer.read("link/secret.md")).rejects.toThrow(/outside the vault/);
			await expect(writer.remove("link/secret.md")).rejects.toThrow(/outside the vault/);
			expect(await readdir(outside)).toEqual(["secret.md"]);
		});

		it("refuses to write or read through a linked file, but removes the link itself", async () => {
			const writer = vaultWriter(vault);
			await expect(writer.write("file-link.md", "x")).rejects.toThrow(/outside the vault/);
			await expect(writer.read("file-link.md")).rejects.toThrow(/outside the vault/);
			await writer.remove("file-link.md");
			await writer.remove("link");
			expect(await readFile(path.join(outside, "secret.md"), "utf8")).toBe("secret");
			expect(await readdir(vault)).not.toContain("link");
		});
	});
});
