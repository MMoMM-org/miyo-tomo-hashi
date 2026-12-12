// @vitest-environment node
/**
 * Open-for-inspection options (spec 008 T4.4, SDD ADR-10, PRD F10 AC1–AC2): `--empty` (Hashi only, no
 * notes), `--docs` (the docs vault), `--keep` (no cleanup), the default seeded vault, usage on unknown or
 * conflicting flags, and the exit code — 0 with the skip reason where Obsidian is unavailable. The live
 * part (launch, wait for exit, cleanup) is openSession.ts on the Mac; here `run` is a fake.
 */
import { describe, expect, it } from "vitest";
import { DATA_JSON, buildVault } from "../../obsidian-live/fixtures";
import { DOCS_BRIDGE_PORT, docsVault } from "../../obsidian-live/docsVault";
import { OPEN_USAGE, launchKeep, openBanner, openBridgePort, openMain, openVaultFiles, parseOpenArgs, type OpenMainDeps, type OpenOptions } from "../../obsidian-live/openArgs";

const PORTS = { bridge: 40_123 };

function deps(over: Partial<OpenMainDeps> = {}): OpenMainDeps & { lines: string[]; runs: OpenOptions[] } {
	const lines: string[] = [];
	const runs: OpenOptions[] = [];
	return {
		available: true,
		run: (options) => {
			runs.push(options);
			return Promise.resolve();
		},
		log: (line) => lines.push(line),
		...over,
		lines,
		runs,
	};
}

describe("parseOpenArgs", () => {
	it("defaults to the seeded vault, cleaned up afterwards", () => {
		expect(parseOpenArgs([])).toEqual({ vault: "seeded", keep: false, help: false });
	});

	it("--empty, --docs and --keep select the vault and keep the temp dirs", () => {
		expect(parseOpenArgs(["--empty"]).vault).toBe("empty");
		expect(parseOpenArgs(["--docs"]).vault).toBe("docs");
		expect(parseOpenArgs(["--keep"])).toEqual({ vault: "seeded", keep: true, help: false });
		expect(parseOpenArgs(["--", "--docs", "--keep"])).toEqual({ vault: "docs", keep: true, help: false });
	});

	it("--help and -h ask for the usage", () => {
		expect(parseOpenArgs(["--help"]).help).toBe(true);
		expect(parseOpenArgs(["-h"]).help).toBe(true);
	});

	it("rejects an unknown flag with the usage", () => {
		expect(() => parseOpenArgs(["--bogus"])).toThrow(/Unknown option --bogus/);
		expect(() => parseOpenArgs(["--bogus"])).toThrow(OPEN_USAGE);
	});

	it("rejects --empty together with --docs", () => {
		expect(() => parseOpenArgs(["--empty", "--docs"])).toThrow(/--empty and --docs exclude each other/);
	});
});

describe("openBridgePort", () => {
	it("docs: the fixed DOCS_BRIDGE_PORT, as docs:screenshots uses, never the free port", () => {
		expect(openBridgePort("docs", 40_555)).toBe(DOCS_BRIDGE_PORT);
	});

	it.each(["seeded", "empty"] as const)("%s: the free port passed in", (vault) => {
		expect(openBridgePort(vault, 40_555)).toBe(40_555);
	});
});

describe("openVaultFiles", () => {
	it("seeded: the standard seed (notes + Hashi settings)", () => {
		expect(openVaultFiles("seeded", PORTS)).toEqual(buildVault("standard", PORTS));
	});

	it("empty: Hashi's settings only, no notes (PRD F10 AC2)", () => {
		const files = openVaultFiles("empty", PORTS);
		expect(Object.keys(files)).toEqual([DATA_JSON]);
		const data = JSON.parse(String(files[DATA_JSON])) as { ideBridgePort: number; chosenInstanceName: unknown };
		expect(data.ideBridgePort).toBe(PORTS.bridge);
		expect(data.chosenInstanceName).toBeNull();
	});

	it("docs: the docs demo vault", () => {
		expect(openVaultFiles("docs", PORTS)).toEqual(docsVault(PORTS));
	});
});

describe("openMain", () => {
	it("unavailable Obsidian: prints the skip reason, runs nothing, exit 0", async () => {
		const d = deps({ available: false, skipReason: "Obsidian not found at /x (set OBSIDIAN_BIN)." });
		await expect(openMain([], d)).resolves.toBe(0);
		expect(d.runs).toEqual([]);
		expect(d.lines.join("\n")).toContain("Obsidian not found at /x");
	});

	it("unknown flag: usage, exit 1, even where Obsidian is unavailable", async () => {
		const d = deps({ available: false, skipReason: "off" });
		await expect(openMain(["--bogus"], d)).resolves.toBe(1);
		expect(d.runs).toEqual([]);
		expect(d.lines.join("\n")).toContain(OPEN_USAGE);
	});

	it("--help: usage, exit 0, nothing launched", async () => {
		const d = deps();
		await expect(openMain(["--help"], d)).resolves.toBe(0);
		expect(d.runs).toEqual([]);
		expect(d.lines.join("\n")).toContain(OPEN_USAGE);
	});

	it("runs the session with the parsed options and exits 0 once it ended", async () => {
		const d = deps();
		await expect(openMain(["--empty", "--keep"], d)).resolves.toBe(0);
		expect(d.runs).toEqual([{ vault: "empty", keep: true, help: false }]);
	});

	it("a failed session: its message, exit 1", async () => {
		const d = deps({ run: () => Promise.reject(new Error("Plugin build not found")) });
		await expect(openMain([], d)).resolves.toBe(1);
		expect(d.lines.join("\n")).toContain("Plugin build not found");
	});
});

describe("launchKeep", () => {
	it("--keep forces keep for the launch", () => {
		expect(launchKeep(parseOpenArgs(["--keep"]))).toBe(true);
	});

	it("without --keep it leaves the decision to HASHI_OBSIDIAN_KEEP (no override)", () => {
		expect(launchKeep(parseOpenArgs([]))).toBeUndefined();
	});
});

describe("openBanner", () => {
	const session = { appVersion: "1.13.4", vaultDir: "/tmp/v", profileDir: "/tmp/p", logFile: "/out/obsidian-open-1.log" };

	it("prints the vault, profile and log paths, marked kept when the session keeps them", () => {
		const text = openBanner("docs", { ...session, keep: true }).join("\n");
		expect(text).toContain("Obsidian 1.13.4 with the docs demo vault");
		expect(text).toContain("vault: /tmp/v (kept afterwards)");
		expect(text).toContain("profile: /tmp/p (kept afterwards)");
		expect(text).toContain("Obsidian log: /out/obsidian-open-1.log");
	});

	it("marks the temp dirs as removed afterwards without keep", () => {
		const text = openBanner("seeded", { ...session, keep: false }).join("\n");
		expect(text).toContain("vault: /tmp/v (removed afterwards)");
		expect(text).toContain("profile: /tmp/p (removed afterwards)");
	});
});
