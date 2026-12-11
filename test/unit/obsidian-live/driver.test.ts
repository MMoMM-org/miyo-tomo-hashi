// @vitest-environment node
/**
 * Driver of the live harness (spec 008 T2.2, driver.ts) against fake CDP
 * targets: every action locates in the main target and sends Input.* to the
 * target that renders the element; the settings are closed in the main target
 * only; the clipboard is restored and focus emulation turned off even when the
 * check throws; review shots cost nothing unless opted in; disk reads never
 * leave the temp vault; drag is bounded-retry.
 */
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReviewShots, type TargetLookup } from "../../obsidian-live/capture";
import { DRAG_SETTLE_MS, Driver } from "../../obsidian-live/driver";
import { DRAG_ATTEMPTS } from "../../obsidian-live/input";
import { closeSettingsSnippet, listSnippet, settingRowSnippet, searchHitsSnippet, setSearchQuerySnippet, settingsStateSnippet, suggestionsSnippet, themeProbeSnippet, type SearchHits } from "../../obsidian-live/page";
import { dragSettleSnippet, focusRowInputSnippet, html5DragSnippet, listEntryPointSnippet, readClipboardSnippet, rowPartPointSnippet, writeClipboardSnippet } from "../../obsidian-live/pageActions";
import type { ActionPoint } from "../../obsidian-live/pageActions";
import type { CdpClient } from "../../obsidian-live/types";
import { fakeCdp, type FakeCdp } from "./fakeCdp";

const POINT = (mainDocument: boolean) => ({ x: 50, y: 60, rect: { x: 0, y: 50, width: 100, height: 20 }, mainDocument, via: "test" });

function lookupOf(settings: CdpClient | null) {
	const calls = { released: 0 };
	const lookup: TargetLookup = { settings: async () => settings, release: () => void calls.released++ };
	return { lookup, calls };
}

function driverWith(main: FakeCdp, settings: FakeCdp | null, options: { reviewShots?: boolean; vaultDir?: string } = {}) {
	const { lookup, calls } = lookupOf(settings);
	const driver = new Driver({ main, lookup, vaultDir: options.vaultDir ?? "/tmp/vault", reviewShots: new ReviewShots({ enabled: options.reviewShots ?? false, dir: "/out/review", write: async () => undefined }) });
	return { driver, calls };
}

const clicks = (cdp: FakeCdp) => cdp.commands("Input.dispatchMouseEvent").filter((e) => (e as { type: string }).type === "mousePressed").length;

describe("input routing (main vs settings window target)", () => {
	it("clicks an element of the settings window through the settings target, not main", async () => {
		const main = fakeCdp("main", { evaluate: (e) => (e === rowPartPointSnippet("Connection", { kind: "button", label: "Connect" }) ? POINT(false) : null) });
		const settings = fakeCdp("settings");
		const { driver } = driverWith(main, settings);
		await driver.clickButton("Connection", "Connect");
		expect(clicks(settings)).toBe(1);
		expect(clicks(main)).toBe(0);
	});

	it("clicks an element of the main document through main", async () => {
		const main = fakeCdp("main", { evaluate: () => POINT(true) });
		const settings = fakeCdp("settings");
		const { driver } = driverWith(main, settings);
		await driver.clickRow("Enable", { kind: "toggle" });
		expect(clicks(main)).toBe(1);
		expect(settings.sent).toEqual([]);
	});

	it("fails instead of clicking main when the settings window has no target", async () => {
		const main = fakeCdp("main", { evaluate: () => POINT(false) });
		const { driver } = driverWith(main, null);
		await expect(driver.clickButton("Auth token", "Copy")).rejects.toThrow(/no settings window target/);
		expect(main.sent).toEqual([]);
	});

	it("names the element it could not find", async () => {
		const main = fakeCdp("main", { evaluate: () => null });
		const { driver } = driverWith(main, null);
		await expect(driver.clickButton("Connection", "Connect")).rejects.toThrow(/Cannot find button "Connect" of row "Connection"/);
	});

	it("types into a settings-window input: click, select, insertText and the commit key there", async () => {
		const main = fakeCdp("main", {
			evaluate: (e) => (e === rowPartPointSnippet("Port", { kind: "input" }) ? POINT(false) : e === focusRowInputSnippet("Port") ? { mainDocument: false, value: "23027" } : null),
		});
		const settings = fakeCdp("settings");
		const { driver } = driverWith(main, settings);
		await driver.type("Port", "23999");
		expect(settings.sent.map((c) => c.method)).toEqual([
			"Input.dispatchMouseEvent",
			"Input.dispatchMouseEvent",
			"Input.dispatchMouseEvent",
			"Input.insertText",
			"Input.dispatchKeyEvent",
			"Input.dispatchKeyEvent",
		]);
		expect(settings.commands("Input.insertText")).toEqual([{ text: "23999" }]);
		expect((settings.commands("Input.dispatchKeyEvent")[0] as { key: string }).key).toBe("Tab");
		expect(main.sent).toEqual([]);
	});
});

describe("clearing, committing and the folder picker (007 4.4, 5.9–5.12)", () => {
	const settingsInput = (name: string) => (e: string) =>
		e === rowPartPointSnippet(name, { kind: "input" }) ? POINT(false) : e === focusRowInputSnippet(name) ? { mainDocument: false, value: "Inbox" } : null;

	it("clears a settings-window input with a real Backspace on its selected text, then commits", async () => {
		const main = fakeCdp("main", { evaluate: settingsInput("Tomo inbox folder") });
		const settings = fakeCdp("settings");
		const { driver } = driverWith(main, settings);
		await driver.clear("Tomo inbox folder");
		const keys = settings.commands("Input.dispatchKeyEvent") as { type: string; key: string }[];
		expect(clicks(settings)).toBe(1);
		expect(keys.map((k) => `${k.type}:${k.key}`)).toEqual(["keyDown:Backspace", "keyUp:Backspace", "keyDown:Tab", "keyUp:Tab"]);
		expect(settings.commands("Input.insertText")).toEqual([]);
		expect(main.sent).toEqual([]);
	});

	it("leaves the cleared input focused without a commit key for commit \"none\" (opens the folder picker)", async () => {
		const main = fakeCdp("main", { evaluate: settingsInput("Hooks directory") });
		const settings = fakeCdp("settings");
		const { driver } = driverWith(main, settings);
		await driver.clear("Hooks directory", "none");
		expect((settings.commands("Input.dispatchKeyEvent") as { key: string }[]).map((k) => k.key)).toEqual(["Backspace", "Backspace"]);
	});

	it("commits row input without changing it: focus in main's snippet, the key in the input's window", async () => {
		const main = fakeCdp("main", { evaluate: settingsInput("Template folder") });
		const settings = fakeCdp("settings");
		const { driver } = driverWith(main, settings);
		await driver.commit("Template folder", "enter");
		expect(main.evaluated).toContain(focusRowInputSnippet("Template folder"));
		expect((settings.commands("Input.dispatchKeyEvent") as { key: string }[]).map((k) => k.key)).toEqual(["Enter", "Enter"]);
		expect(clicks(settings)).toBe(0);
	});

	it("fails naming the row when there is no input to commit", async () => {
		const { driver } = driverWith(fakeCdp("main", { evaluate: () => null }), fakeCdp("settings"));
		await expect(driver.commit("Gone", "tab")).rejects.toThrow(/input of row "Gone"/);
	});

	it("reads the open suggest popup", async () => {
		const popup = { via: "suggestion-container", items: ["Inbox", "Projects"], selected: null, mainDocument: false };
		const main = fakeCdp("main", { evaluate: (e) => (e === suggestionsSnippet() ? popup : null) });
		const { driver } = driverWith(main, null);
		await expect(driver.suggestions()).resolves.toEqual(popup);
	});
});

describe("savedSetting (007 4.4, 5.x: on disk and in memory)", () => {
	let dir = "";
	afterEach(() => {
		if (dir !== "") rmSync(dir, { recursive: true, force: true });
	});

	it("reads one key from data.json and from the loaded plugin's settings", async () => {
		dir = mkdtempSync(path.join(tmpdir(), "hashi-driver-"));
		mkdirSync(path.join(dir, ".obsidian/plugins/miyo-tomo-hashi"), { recursive: true });
		writeFileSync(path.join(dir, ".obsidian/plugins/miyo-tomo-hashi/data.json"), JSON.stringify({ tomoInboxFolder: "Inbox" }));
		const main = fakeCdp("main", { evaluate: (e) => (e.includes('"miyo-tomo-hashi"') && e.includes('"tomoInboxFolder"') ? "Projects" : null) });
		const { driver } = driverWith(main, null, { vaultDir: dir });
		await expect(driver.savedSetting("tomoInboxFolder")).resolves.toEqual({ disk: "Inbox", memory: "Projects" });
	});

	it("reads undefined on disk before the first save", async () => {
		dir = mkdtempSync(path.join(tmpdir(), "hashi-driver-"));
		const { driver } = driverWith(fakeCdp("main", { evaluate: () => "x" }), null, { vaultDir: dir });
		await expect(driver.savedSetting("hooksDir")).resolves.toEqual({ disk: undefined, memory: "x" });
	});

	it("untilSaved waits for disk AND memory, and names the key when they never agree", async () => {
		dir = mkdtempSync(path.join(tmpdir(), "hashi-driver-"));
		mkdirSync(path.join(dir, ".obsidian/plugins/miyo-tomo-hashi"), { recursive: true });
		writeFileSync(path.join(dir, ".obsidian/plugins/miyo-tomo-hashi/data.json"), JSON.stringify({ hooksDir: "Scripts/hooks" }));
		let memory = "old";
		const { driver } = driverWith(fakeCdp("main", { evaluate: () => memory }), null, { vaultDir: dir });
		await expect(driver.untilSaved("hooksDir", "Scripts/hooks", 300)).rejects.toThrow(/hooksDir to be saved as "Scripts\/hooks"/);
		memory = "Scripts/hooks";
		await expect(driver.untilSaved("hooksDir", "Scripts/hooks", 300)).resolves.toEqual({ disk: "Scripts/hooks", memory: "Scripts/hooks" });
	});

	it("passes the key to the page as JSON, never as code", async () => {
		const main = fakeCdp("main", { evaluate: () => null });
		const { driver } = driverWith(main, null, { vaultDir: "/nonexistent-hashi-vault" });
		await driver.savedSetting('x"]; alert(1); //').catch(() => undefined);
		expect(main.evaluated.join("\n")).toContain(JSON.stringify('x"]; alert(1); //'));
	});
});

describe("controls (007 4.1/4.2/4.5 read many rows at once)", () => {
	it("maps each row name to its control, null for a row that is not shown", async () => {
		const toggle = { kind: "toggle", value: true, disabled: false };
		const main = fakeCdp("main", {
			evaluate: (expr) => (expr === settingRowSnippet("Enable") ? { name: "Enable", control: toggle } : expr === settingRowSnippet("Gone") ? null : undefined),
		});
		const { driver } = driverWith(main, null);
		expect(await driver.controls(["Enable", "Gone"])).toEqual({ Enable: toggle, Gone: null });
	});
});

describe("closeSettings / resetUi", () => {
	it("runs closeSettingsSnippet in the main target only and releases the settings client", async () => {
		let open = true;
		const main = fakeCdp("main", {
			evaluate: (e) => {
				if (e === closeSettingsSnippet()) {
					open = false;
					return true;
				}
				if (e === settingsStateSnippet()) return { open, mode: open ? "window" : null };
				return null;
			},
		});
		const settings = fakeCdp("settings");
		const { driver, calls } = driverWith(main, settings);
		await driver.closeSettings();
		expect(main.evaluated).toContain(closeSettingsSnippet());
		expect(settings.evaluated).toEqual([]);
		expect(calls.released).toBe(1);
	});

	it("clears notices and dialogs, then closes open settings", async () => {
		let open = true;
		const main = fakeCdp("main", {
			evaluate: (e) => {
				if (e.includes(".notice") && e.includes("remove()")) return { notices: 1, dialogs: 0, popups: 0 };
				if (e === closeSettingsSnippet()) {
					open = false;
					return true;
				}
				if (e === settingsStateSnippet()) return { open };
				return null;
			},
		});
		const { driver } = driverWith(main, null);
		await expect(driver.resetUi()).resolves.toEqual({ notices: 1, dialogs: 0, popups: 0 });
		expect(open).toBe(false);
	});
});

describe("withClipboard (007 7.6)", () => {
	/** A target holding the system clipboard; `restore` answers the restore write (null = no API could write). */
	function clipboardTarget(label: string, initial: string | null, restore: () => string | null = () => "electron") {
		const box = { clip: initial };
		const cdp = fakeCdp(label, {
			evaluate: (e) => {
				if (e === readClipboardSnippet()) return box.clip === null ? { via: null, text: null, error: "denied" } : { via: "electron", text: box.clip };
				if (e === writeClipboardSnippet("owner's text")) {
					const via = restore();
					if (via !== null) box.clip = "owner's text";
					return via;
				}
				return null;
			},
		});
		return { cdp, box };
	}
	const clipboardCalls = (cdp: FakeCdp) => cdp.evaluated.filter((e) => e.includes("Clipboard") || e.includes("clipboard"));

	it("saves and restores the owner's clipboard on the focus-emulated settings target, even when the check throws", async () => {
		const main = fakeCdp("main");
		const { cdp: settings, box } = clipboardTarget("settings", "owner's text");
		const { driver } = driverWith(main, settings);
		await expect(
			driver.withClipboard(async () => {
				box.clip = "tok-123";
				throw new Error("check failed");
			}),
		).rejects.toThrow("check failed");
		expect(box.clip).toBe("owner's text");
		expect(settings.commands("Emulation.setFocusEmulationEnabled")).toEqual([{ enabled: true }, { enabled: false }]);
		expect(main.commands("Emulation.setFocusEmulationEnabled")).toEqual([]);
		expect(clipboardCalls(main)).toEqual([]);
	});

	it("returns the body's value when the clipboard is available", async () => {
		const { cdp: main } = clipboardTarget("main", "owner's text");
		const { driver } = driverWith(main, null);
		await expect(driver.withClipboard(async () => 42)).resolves.toEqual({ available: true, value: 42 });
		expect(main.commands("Emulation.setFocusEmulationEnabled")).toEqual([{ enabled: true }, { enabled: false }]);
	});

	it("throws naming the failed restore when the body succeeded but no clipboard API could write", async () => {
		const { cdp: main } = clipboardTarget("main", "owner's text", () => null);
		const { driver } = driverWith(main, null);
		await expect(driver.withClipboard(async () => 42)).rejects.toThrow(/owner's clipboard was not restored: no clipboard API could write it/);
		expect(main.commands("Emulation.setFocusEmulationEnabled")).toEqual([{ enabled: true }, { enabled: false }]);
	});

	it("throws naming the failed restore when the restore itself throws", async () => {
		const { cdp: main } = clipboardTarget("main", "owner's text", () => {
			throw new Error("target closed");
		});
		const { driver } = driverWith(main, null);
		await expect(driver.withClipboard(async () => 42)).rejects.toThrow(/owner's clipboard was not restored: target closed/);
	});

	it("keeps the body's error when the restore fails too, and warns about the restore", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		try {
			const { cdp: main } = clipboardTarget("main", "owner's text", () => null);
			const { driver } = driverWith(main, null);
			await expect(
				driver.withClipboard(async () => {
					throw new Error("check failed");
				}),
			).rejects.toThrow("check failed");
			expect(warn).toHaveBeenCalledWith(expect.stringMatching(/owner's clipboard was not restored: no clipboard API could write it/));
		} finally {
			warn.mockRestore();
		}
	});

	it("reports an unreadable clipboard without running the body (the check skips)", async () => {
		const { cdp: main } = clipboardTarget("main", null);
		const { driver } = driverWith(main, null);
		let ran = false;
		await expect(driver.withClipboard(async () => void (ran = true))).resolves.toEqual({ available: false, reason: "clipboard not readable: denied" });
		expect(ran).toBe(false);
		expect(main.commands("Emulation.setFocusEmulationEnabled")).toEqual([{ enabled: true }, { enabled: false }]);
	});

	it("throws for an explicit settings window when the settings have none", async () => {
		const { cdp: main } = clipboardTarget("main", "owner's text");
		const { driver } = driverWith(main, null);
		await expect(driver.withClipboard(async () => 42, "settings")).rejects.toThrow(/no settings window target/);
	});
});

describe("reviewShot", () => {
	it("is a no-op without a single CDP call unless review shots are opted in (PRD F5 AC3)", async () => {
		const main = fakeCdp("main");
		const settings = fakeCdp("settings");
		const { driver } = driverWith(main, settings);
		await expect(driver.reviewShot("2.1", "Sidebar icon")).resolves.toEqual({ status: "off" });
		expect(main.evaluated).toEqual([]);
		expect(main.shots).toEqual([]);
		expect(settings.shots).toEqual([]);
	});

	it("labels the shot \"unknown\" and rejects it when the theme probe finds no main document theme", async () => {
		const main = fakeCdp("main", { evaluate: (e) => (e === themeProbeSnippet() ? [] : e === settingsStateSnippet() ? { open: false } : null) });
		const { driver } = driverWith(main, null, { reviewShots: true });
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		try {
			await expect(driver.reviewShot("2.1", "Sidebar icon")).resolves.toMatchObject({ status: "rejected", file: "2.1-sidebar-icon-unknown.png" });
		} finally {
			warn.mockRestore();
		}
		expect(main.shots).toEqual([]);
	});
});

describe("command", () => {
	it("throws naming Hashi's commands when the command did not run", async () => {
		const main = fakeCdp("main", { evaluate: (e) => (e.startsWith("Object.keys") ? ["miyo-tomo-hashi:open-chat"] : false) });
		const { driver } = driverWith(main, null);
		await expect(driver.command("miyo-tomo-hashi:nope")).rejects.toThrow(/did not run.*miyo-tomo-hashi:open-chat/);
	});
});

describe("disk reads in the temp vault", () => {
	let dir = "";
	afterEach(() => {
		if (dir !== "") rmSync(dir, { recursive: true, force: true });
	});

	it("reads files and Hashi's data.json inside the vault, null before the first save", async () => {
		dir = mkdtempSync(path.join(tmpdir(), "hashi-driver-"));
		const { driver } = driverWith(fakeCdp("main"), null, { vaultDir: dir });
		await expect(driver.pluginData()).resolves.toBeNull();
		mkdirSync(path.join(dir, ".obsidian/plugins/miyo-tomo-hashi"), { recursive: true });
		writeFileSync(path.join(dir, ".obsidian/plugins/miyo-tomo-hashi/data.json"), JSON.stringify({ ideBridgePort: 23999 }));
		writeFileSync(path.join(dir, "note.md"), "hi");
		await expect(driver.pluginData()).resolves.toEqual({ ideBridgePort: 23999 });
		await expect(driver.readDisk("note.md")).resolves.toBe("hi");
		await expect(driver.untilJson<{ ideBridgePort: number }>(".obsidian/plugins/miyo-tomo-hashi/data.json", (d) => d.ideBridgePort === 23999, "port saved")).resolves.toEqual({ ideBridgePort: 23999 });
	});

	it("refuses paths outside the temp vault", async () => {
		const { driver } = driverWith(fakeCdp("main"), null, { vaultDir: "/tmp/vault" });
		expect(() => driver.diskPath("../secret.json")).toThrow(/outside the temp vault/);
		expect(() => driver.diskPath("a/../../b")).toThrow(/outside the temp vault/);
		expect(() => driver.diskPath("")).toThrow(/outside the temp vault/);
		expect(driver.diskPath(".obsidian/app.json")).toBe(path.join("/tmp/vault", ".obsidian", "app.json"));
	});

	it("accepts names that merely start with two dots (same confinement as the vault writer)", () => {
		const { driver } = driverWith(fakeCdp("main"), null, { vaultDir: "/tmp/vault" });
		expect(driver.diskPath("..foo")).toBe(path.join("/tmp/vault", "..foo"));
		expect(driver.diskPath("a/..b/c.md")).toBe(path.join("/tmp/vault", "a", "..b", "c.md"));
	});

	it("refuses to read through a symlink that leads outside the temp vault", async () => {
		dir = mkdtempSync(path.join(tmpdir(), "hashi-driver-"));
		const vault = path.join(dir, "vault");
		const outside = path.join(dir, "outside");
		mkdirSync(vault);
		mkdirSync(outside);
		writeFileSync(path.join(outside, "secret.md"), "owner data");
		symlinkSync(outside, path.join(vault, "escape"));
		symlinkSync(path.join(outside, "secret.md"), path.join(vault, "leaf.md"));
		writeFileSync(path.join(vault, "..foo"), "inside");
		const { driver } = driverWith(fakeCdp("main"), null, { vaultDir: vault });
		await expect(driver.readDisk("escape/secret.md")).rejects.toThrow(/outside the temp vault/);
		await expect(driver.readDisk("leaf.md")).rejects.toThrow(/outside the temp vault/);
		await expect(driver.readDisk("..foo")).resolves.toBe("inside");
	});
});

describe("dragListEntry (bounded retry)", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("stops after 3 attempts when the order never changes and reports every way tried", async () => {
		const main = fakeCdp("main", {
			evaluate: (e) => {
				if (e === listSnippet("Tag filters")) return { entries: ["topic/", "area/"] };
				for (const scroll of [true, false]) {
					if (e === listEntryPointSnippet("Tag filters", "topic/", { kind: "handle" }, { scroll })) return POINT(false);
					if (e === listEntryPointSnippet("Tag filters", "area/", { kind: "entry" }, { scroll })) return { ...POINT(false), y: 90 };
				}
				if (e === html5DragSnippet("Tag filters", "topic/", "area/")) return true;
				return null;
			},
		});
		const settings = fakeCdp("settings");
		const { driver } = driverWith(main, settings);
		vi.useFakeTimers();
		const outcome = driver.dragListEntry("Tag filters", "topic/", "area/");
		// Each way's verify gives up after DRAG_SETTLE_MS (bounded), plus the drag holds.
		await vi.advanceTimersByTimeAsync(DRAG_ATTEMPTS * (DRAG_SETTLE_MS + 1_000));
		expect(await outcome).toEqual({
			ok: false,
			via: null,
			attempts: 3,
			tried: ["mouse: order unchanged (handle 50,60 -> drop 50,95)", "mouse-slow: order unchanged (handle 50,60 -> drop 50,95)", "html5-events: order unchanged"],
		});
		expect(clicks(settings)).toBe(2); // two real mouse drags in the settings window, then the in-page fallback
		expect(clicks(main)).toBe(0);
	});

	it("waits for a drop that shows late (Hashi saves, then re-renders) instead of dragging again with the next way", async () => {
		let entries = ["topic/", "area/"];
		const main = fakeCdp("main", {
			evaluate: (e) => {
				if (e === listSnippet("Tag filters")) return { entries };
				if (e === dragSettleSnippet()) return 0;
				if (e.includes("entry") || e.includes("handle")) return POINT(true);
				return null;
			},
			send: (method, params) => {
				// lists.ts: the new order renders only once the save resolved (persist → refresh).
				if (method === "Input.dispatchMouseEvent" && (params as { type: string }).type === "mouseReleased") {
					setTimeout(() => {
						entries = ["area/", "topic/"];
					}, DRAG_SETTLE_MS / 2);
				}
				return {};
			},
		});
		const { driver } = driverWith(main, null);
		vi.useFakeTimers();
		const outcome = driver.dragListEntry("Tag filters", "topic/", "area/");
		await vi.advanceTimersByTimeAsync(DRAG_ATTEMPTS * (DRAG_SETTLE_MS + 1_000));
		expect(await outcome).toEqual({ ok: true, via: "mouse", attempts: 1, tried: [] });
		expect(clicks(main)).toBe(1);
	});

	it("reports the way that moved the entry", async () => {
		let entries = ["topic/", "area/"];
		const main = fakeCdp("main", {
			evaluate: (e) => {
				if (e === listSnippet("Tag filters")) return { entries };
				if (e === dragSettleSnippet()) return 0;
				if (e.includes("entry") || e.includes("handle")) return POINT(true);
				return null;
			},
			send: (method, params) => {
				if (method === "Input.dispatchMouseEvent" && (params as { type: string }).type === "mouseReleased") entries = ["area/", "topic/"];
				return {};
			},
		});
		const { driver } = driverWith(main, null);
		await expect(driver.dragListEntry("Tag filters", "topic/", "area/")).resolves.toEqual({ ok: true, via: "mouse", attempts: 1, tried: [] });
	});

	/*
	 * Second host run (9.7): every way reported "order unchanged" although the selftest's drag worked. The
	 * locators scroll their element to the centre of the view, so measuring the drop entry after the handle
	 * scrolled the list and left the handle's point stale: the press landed beside the handle. The fake
	 * models that: a scrolling read centres its element; a measure-only read ({ scroll: false }) does not.
	 */
	it("measures the handle and the drop entry after the last scroll, so the press lands on the handle (9.7)", async () => {
		const contentY: Record<string, number> = { "topic/": 900, "area/": 820 };
		let scrollTop = 0;
		const at = (entry: string): ActionPoint => {
			const y = (contentY[entry] ?? 0) - scrollTop;
			return { x: 50, y, rect: { x: 0, y: y - 10, width: 100, height: 20 }, mainDocument: false, via: "test" };
		};
		const read = (entry: string, scroll: boolean): ActionPoint => {
			if (scroll) scrollTop = (contentY[entry] ?? 0) - 350;
			return at(entry);
		};
		const main = fakeCdp("main", {
			evaluate: (e) => {
				if (e === listSnippet("Tag filters")) return { entries: ["area/", "topic/"] };
				if (e === listEntryPointSnippet("Tag filters", "topic/", { kind: "handle" })) return read("topic/", true);
				if (e === listEntryPointSnippet("Tag filters", "area/", { kind: "entry" })) return read("area/", true);
				if (e === listEntryPointSnippet("Tag filters", "topic/", { kind: "handle" }, { scroll: false })) return read("topic/", false);
				if (e === listEntryPointSnippet("Tag filters", "area/", { kind: "entry" }, { scroll: false })) return read("area/", false);
				return null;
			},
		});
		const settings = fakeCdp("settings");
		const { driver } = driverWith(main, settings);
		vi.useFakeTimers();
		const outcome = driver.dragListEntry("Tag filters", "topic/", "area/");
		await vi.advanceTimersByTimeAsync(DRAG_ATTEMPTS * (DRAG_SETTLE_MS + 1_000));
		await outcome;
		const events = settings.commands("Input.dispatchMouseEvent") as { type: string; y: number }[];
		const press = events.find((e) => e.type === "mousePressed");
		const release = events.find((e) => e.type === "mouseReleased");
		// Where the handle and the drop entry are once every scroll has happened.
		expect(press?.y).toBe(at("topic/").y);
		expect(release?.y).toBe(at("area/").y + 20 / 4);
	});

	it("names the measured handle and drop points in each failed mouse way (run.log diagnostics)", async () => {
		const main = fakeCdp("main", {
			evaluate: (e) => {
				if (e === listSnippet("Tag filters")) return { entries: ["topic/", "area/"] };
				if (e.startsWith(listEntryPointSnippet("Tag filters", "area/", { kind: "entry" }, { scroll: false }))) return { ...POINT(true), y: 90 };
				if (e.includes("drag")) return e === html5DragSnippet("Tag filters", "topic/", "area/") ? true : POINT(true);
				return null;
			},
		});
		const { driver } = driverWith(main, null);
		vi.useFakeTimers();
		const outcome = driver.dragListEntry("Tag filters", "topic/", "area/");
		await vi.advanceTimersByTimeAsync(DRAG_ATTEMPTS * (DRAG_SETTLE_MS + 1_000));
		expect((await outcome).tried[0]).toBe("mouse: order unchanged (handle 50,60 -> drop 50,95)");
	});

	/*
	 * Third host run (9.18): a delete click on the entry just dropped did nothing — Obsidian keeps the dropped
	 * item hidden (visibility: hidden, clicks fall through) while its ghost animates into place.
	 */
	it("returns a successful drop only once Obsidian's drop animation settled (no ghost, no hidden item)", async () => {
		let entries = ["topic/", "area/"];
		let animating = 0;
		const main = fakeCdp("main", {
			evaluate: (e) => {
				if (e === listSnippet("Tag filters")) return { entries };
				if (e === dragSettleSnippet()) return animating;
				if (e.includes("entry") || e.includes("handle")) return POINT(true);
				return null;
			},
			send: (method, params) => {
				if (method === "Input.dispatchMouseEvent" && (params as { type: string }).type === "mouseReleased") {
					entries = ["area/", "topic/"];
					animating = 2;
					setTimeout(() => {
						animating = 0;
					}, 1_000);
				}
				return {};
			},
		});
		const { driver } = driverWith(main, null);
		vi.useFakeTimers();
		let settled = false;
		const outcome = driver.dragListEntry("Tag filters", "topic/", "area/").then((o) => ((settled = true), o));
		await vi.advanceTimersByTimeAsync(800);
		expect(settled, "returned while the dropped entry was still hidden").toBe(false);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(await outcome).toEqual({ ok: true, via: "mouse", attempts: 1, tried: [] });
	});

	it("refuses entries that are not in the list", async () => {
		const main = fakeCdp("main", { evaluate: (e) => (e === listSnippet("Tag filters") ? { entries: ["topic/"] } : null) });
		const { driver } = driverWith(main, null);
		await expect(driver.dragListEntry("Tag filters", "topic/", "gone/")).rejects.toThrow(/Cannot drag/);
	});
});

describe("onSettingsOpened (harness attaches the console tap to a new settings window, T2.3)", () => {
	it("is called with the opened state after the settings are open", async () => {
		const state = { open: true, mode: "window", via: "test", mainDocument: false, activeTab: "MiYo Tomo Hashi", hashiTab: true };
		const main = fakeCdp("main", { evaluate: (e) => (e === settingsStateSnippet() ? state : true) });
		const seen: unknown[] = [];
		const { lookup } = lookupOf(null);
		const driver = new Driver({
			main,
			lookup,
			vaultDir: "/tmp/vault",
			reviewShots: new ReviewShots({ enabled: false, dir: "/out/review" }),
			onSettingsOpened: async (s) => void seen.push(s),
		});
		await expect(driver.openSettings()).resolves.toEqual(state);
		expect(seen).toEqual([state]);
	});

	it("is not called when the settings never open", async () => {
		const main = fakeCdp("main", { evaluate: (e) => (e === settingsStateSnippet() ? { open: false } : true) });
		const seen: unknown[] = [];
		const { lookup } = lookupOf(null);
		const driver = new Driver({ main, lookup, vaultDir: "/tmp/vault", reviewShots: new ReviewShots({ enabled: false, dir: "/o" }), onSettingsOpened: async (s) => void seen.push(s) });
		vi.useFakeTimers();
		try {
			const opened = driver.openSettings().catch((e: unknown) => e);
			await vi.advanceTimersByTimeAsync(11_000);
			expect(await opened).toBeInstanceOf(Error);
		} finally {
			vi.useRealTimers();
		}
		expect(seen).toEqual([]);
	});
});

describe("search (settings search settle, 007 1.4, T3.5 hardening)", () => {
	const shows = (query: string | null, ...texts: string[]): SearchHits => ({ via: texts.length > 0 ? "groups" : "none", query, hits: texts.map((text) => ({ tab: "MiYo Tomo Hashi", text })) });
	/** A main target answering the hits snippet from `reads` (then `rest`) and every other evaluation with true. */
	const mainReading = (reads: SearchHits[], rest: SearchHits) => fakeCdp("main", { evaluate: (e) => (e === searchHitsSnippet() ? (reads.shift() ?? rest) : true) });

	it("does not settle on the pre-query results it must change from", async () => {
		const before = shows("Execution mode", "Execution mode");
		const reads = [before, before, before, before, shows("Documentation"), shows("Documentation")];
		const main = mainReading(reads, shows("Documentation"));
		const { driver } = driverWith(main, null);
		await expect(driver.search("Documentation", { changedFrom: before })).resolves.toEqual(shows("Documentation"));
		expect(reads).toEqual([]);
	});

	it("by default never settles on the hits read before typing (a debounced search that has not re-rendered)", async () => {
		const stale = shows("Documentation", "Execution mode");
		// 1st read = the pre-query snapshot (taken before typing); the query shows the old hits for three more reads.
		const reads = [shows("", "Execution mode"), stale, stale, stale, shows("Documentation", "Status"), shows("Documentation", "Status")];
		const main = mainReading(reads, shows("Documentation", "Status"));
		const { driver } = driverWith(main, null);
		const found = await driver.search("Documentation");
		expect(found.hits.map((h) => h.text)).toEqual(["Status"]);
		expect(reads).toEqual([]);
		expect(main.evaluated.indexOf(searchHitsSnippet())).toBeLessThan(main.evaluated.indexOf(setSearchQuerySnippet("Documentation")));
	});

	it("settles only on reads whose search input shows the query", async () => {
		const reads = [shows(""), shows("Por", "Port"), shows("Por", "Port"), shows("Port", "Port"), shows("Port", "Port")];
		const main = mainReading(reads, shows("Port", "Port"));
		const { driver } = driverWith(main, null);
		await expect(driver.search("Port")).resolves.toEqual(shows("Port", "Port"));
		expect(reads).toEqual([]);
	});

	it("waits until the accept predicate holds (a known query shows its hit)", async () => {
		const reads = [shows(""), shows("Execution mode"), shows("Execution mode"), shows("Execution mode", "Execution mode"), shows("Execution mode", "Execution mode")];
		const main = mainReading(reads, shows("Execution mode", "Execution mode"));
		const { driver } = driverWith(main, null);
		const found = await driver.search("Execution mode", { accept: (h) => h.hits.some((x) => x.text === "Execution mode") });
		expect(found.hits.map((h) => h.text)).toEqual(["Execution mode"]);
		expect(main.evaluated).toContain(setSearchQuerySnippet("Execution mode"));
	});
});
