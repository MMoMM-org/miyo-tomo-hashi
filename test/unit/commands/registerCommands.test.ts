/**
 * Unit tests for registerCommands — Phase-5 T5.1 command registry.
 *
 * Spec refs: spec 001-session-view phase-5 T5.1; PRD F6 (Reconnect command,
 * dynamic label, never opens picker), PRD F7 (Show chat window command);
 * SDD ADR-8 (Dynamic command label = removeCommand + addCommand on state
 * change) and "Implementation Examples / Dynamic Command Label".
 *
 * Drift fix logged in this commit (solution.md line ~594):
 *   `displayInstanceName.subscribe(...)` was a stale derived-store reference
 *   from earlier ADR revisions. ADR-4 v3 (2026-04-25) made
 *   `displayInstanceName` a plain function; subscription must be on
 *   `connectionStore` with the name computed inline.
 */

// Side-effect import so the obsidian mock module loads and its HTMLElement
// prototype shim is installed before tests instantiate input elements.
import "obsidian";
import { Notice, type Plugin } from "obsidian";
// `Plugin` from `obsidian` is `abstract` per the .d.ts, so it can't be
// `new`-ed at the type level. The mock module exports a concrete class with
// the same shape — import directly from the mock to construct test instances.
// `asPlugin()` widens the structural mock to the abstract `Plugin` once at
// the seam (same pattern as test/unit/commands/fileMenu.test.ts).
import { Plugin as PluginMock } from "../../__mocks__/obsidian";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import {
	registerCommands,
	type CommandDeps,
} from "../../../src/commands/registerCommands";
import { connectionStore } from "../../../src/connection/connectionStore";
import type { TomoInstance } from "../../../src/connection/types";

function asPlugin(stub: PluginMock): Plugin {
	return stub as unknown as Plugin;
}

const RECONNECT_ID = "reconnect-to-tomo";
const SHOW_CHAT_ID = "show-chat-window";

function inst(overrides: Partial<TomoInstance> = {}): TomoInstance {
	return {
		containerId: "abcdef0123456789".padEnd(64, "0"),
		shortId: "abcdef012345",
		name: "test-instance",
		startedAt: new Date("2026-04-28T10:00:00Z"),
		image: "miyo/tomo:0.7.0",
		...overrides,
	};
}

interface ForceReconnectOnly {
	forceReconnect: Mock<() => Promise<void>>;
}

interface CommandSpec {
	id: string;
	name: string;
	callback?: () => unknown;
}

function commandsForId(plugin: Plugin, id: string): CommandSpec[] {
	const calls = vi.mocked(plugin.addCommand).mock.calls;
	return calls
		.map((call) => call[0] as CommandSpec)
		.filter((spec) => spec.id === id);
}

describe("registerCommands", () => {
	let pluginMock: PluginMock;
	let plugin: Plugin;
	let connection: ForceReconnectOnly;
	let showChatWindow: Mock<() => Promise<void>>;
	let getChosenInstanceName: Mock<() => string | null>;
	let deps: CommandDeps;

	beforeEach(() => {
		vi.clearAllMocks();
		// Reset the singleton store to a known state for each test.
		connectionStore.set({ kind: "disconnected" });

		pluginMock = new PluginMock();
		plugin = asPlugin(pluginMock);
		connection = { forceReconnect: vi.fn<() => Promise<void>>(async () => {}) };
		showChatWindow = vi.fn<() => Promise<void>>(async () => {});
		getChosenInstanceName = vi.fn<() => string | null>(() => null);
		deps = {
			connection,
			showChatWindow,
			getChosenInstanceName,
		};
	});

	afterEach(() => {
		// Drop subscribers between tests so the singleton store doesn't
		// accumulate listeners across cases.
		connectionStore.set({ kind: "disconnected" });
	});

	describe("initial registration", () => {
		it("registers exactly two commands on init: Reconnect + Show chat window", () => {
			registerCommands(plugin, deps);

			expect(plugin.addCommand).toHaveBeenCalledTimes(2);
			const ids = vi
				.mocked(plugin.addCommand)
				.mock.calls.map((call) => (call[0] as CommandSpec).id);
			expect(ids).toContain(RECONNECT_ID);
			expect(ids).toContain(SHOW_CHAT_ID);
		});

		it("registers Show chat window with the verbatim PRD F7 label", () => {
			registerCommands(plugin, deps);

			const showCmds = commandsForId(plugin, SHOW_CHAT_ID);
			expect(showCmds).toHaveLength(1);
			expect(showCmds[0]?.name).toBe("Show chat window");
		});
	});

	describe("Reconnect label resolution", () => {
		it("Reconnect label is 'Reconnect to Tomo' when displayInstanceName is null", () => {
			// disconnected → displayInstanceName(state) === null
			connectionStore.set({ kind: "disconnected" });
			registerCommands(plugin, deps);

			const reconnectCmds = commandsForId(plugin, RECONNECT_ID);
			expect(reconnectCmds.at(-1)?.name).toBe("Reconnect to Tomo");
		});

		it("Reconnect label is 'Reconnect to <name>' when connected with a named instance", () => {
			registerCommands(plugin, deps);

			connectionStore.set({
				kind: "connected",
				instance: inst({ name: "tomo-a" }),
			});

			const reconnectCmds = commandsForId(plugin, RECONNECT_ID);
			expect(reconnectCmds.at(-1)?.name).toBe("Reconnect to tomo-a");
		});

		it("Reconnect label uses shortId when instance.name is null", () => {
			registerCommands(plugin, deps);

			connectionStore.set({
				kind: "connected",
				instance: inst({ name: null, shortId: "abc123def456" }),
			});

			const reconnectCmds = commandsForId(plugin, RECONNECT_ID);
			expect(reconnectCmds.at(-1)?.name).toBe("Reconnect to abc123def456");
		});
	});

	describe("dynamic relabel", () => {
		it("state change with a different display name triggers removeCommand + addCommand", () => {
			registerCommands(plugin, deps);

			connectionStore.set({
				kind: "connected",
				instance: inst({ name: "first" }),
			});
			connectionStore.set({
				kind: "connected",
				instance: inst({ name: "second", containerId: "x".repeat(64) }),
			});

			expect(plugin.removeCommand).toHaveBeenCalledWith(RECONNECT_ID);
			const reconnectCmds = commandsForId(plugin, RECONNECT_ID);
			expect(reconnectCmds.at(-1)?.name).toBe("Reconnect to second");
		});

		it("5 reconnecting-attempt updates with the same display name → removeCommand called exactly once total (review-fix M9)", () => {
			// During a transient disconnect, connectionStore fires once per
			// attempt: reconnecting{attempt:1} → reconnecting{attempt:2} → … →
			// reconnecting{attempt:5}. displayInstanceName(state) is the same
			// across all five (target.name doesn't change). Without the dedup
			// guard, we'd remove+add the command 5 times — Obsidian's command
			// index rebuilds on each call, and the user's palette flickers.
			registerCommands(plugin, deps);

			// Land in a known starting label so the dedup branch can be
			// exercised. (First subscribe-fire installs the disconnected
			// "Reconnect to Tomo" label.)
			connectionStore.set({
				kind: "connected",
				instance: inst({ name: "alpha" }),
			});
			const removeBefore = vi.mocked(plugin.removeCommand).mock.calls.length;
			const addBefore = vi.mocked(plugin.addCommand).mock.calls.length;

			// Burst: 5 reconnect-attempt updates, all carrying the same
			// `target.name = "alpha"`. The `connected → reconnecting` initial
			// transition is one removeCommand+addCommand pair (label unchanged
			// — dedup catches it). Subsequent attempt-only transitions must
			// also dedup.
			for (let attempt = 1; attempt <= 5; attempt++) {
				connectionStore.set({
					kind: "reconnecting",
					target: inst({ name: "alpha" }),
					attempt,
					nextDelayMs: 500 * 2 ** (attempt - 1),
				});
			}

			// All 5 carry the same display name as the prior state — dedup
			// guard short-circuits, so neither removeCommand nor addCommand
			// fired.
			expect(vi.mocked(plugin.removeCommand).mock.calls.length).toBe(
				removeBefore,
			);
			expect(vi.mocked(plugin.addCommand).mock.calls.length).toBe(addBefore);
		});

		it("state change with the same display name does NOT re-register (dedup)", () => {
			registerCommands(plugin, deps);
			const initial = commandsForId(plugin, RECONNECT_ID).length;

			// Same `kind` and same display name (null) — Store dedupes by Object.is,
			// so the listener won't even fire. We therefore go through a different
			// state and back to a same-named one to exercise the dedup branch.
			connectionStore.set({
				kind: "connected",
				instance: inst({ name: "alpha" }),
			});
			const afterFirstName =
				commandsForId(plugin, RECONNECT_ID).length;
			expect(afterFirstName).toBeGreaterThan(initial);

			// New state object, same display name → install() should early-return.
			const removeCallsBefore = vi.mocked(plugin.removeCommand).mock.calls
				.length;
			connectionStore.set({
				kind: "reconnecting",
				target: inst({ name: "alpha" }),
				attempt: 1,
				nextDelayMs: 1000,
			});
			const afterSameName = commandsForId(plugin, RECONNECT_ID).length;

			expect(afterSameName).toBe(afterFirstName);
			expect(vi.mocked(plugin.removeCommand).mock.calls.length).toBe(
				removeCallsBefore,
			);
		});
	});

	describe("Reconnect onInvoke", () => {
		it("with getChosenInstanceName set: calls connection.forceReconnect()", async () => {
			getChosenInstanceName.mockReturnValue("some-id");
			registerCommands(plugin, deps);

			const cmd = commandsForId(plugin, RECONNECT_ID).at(-1);
			expect(cmd).toBeDefined();
			cmd?.callback?.();
			// Flush microtasks so the awaited forceReconnect resolves before assertion.
			await Promise.resolve();
			await Promise.resolve();

			expect(connection.forceReconnect).toHaveBeenCalledTimes(1);
			expect(vi.mocked(Notice)).not.toHaveBeenCalled();
		});

		it("with getChosenInstanceName set while Connected/Reconnecting: still calls forceReconnect", async () => {
			getChosenInstanceName.mockReturnValue("some-id");
			registerCommands(plugin, deps);
			connectionStore.set({
				kind: "connected",
				instance: inst({ name: "live" }),
			});

			const cmd = commandsForId(plugin, RECONNECT_ID).at(-1);
			cmd?.callback?.();
			await Promise.resolve();
			await Promise.resolve();

			expect(connection.forceReconnect).toHaveBeenCalledTimes(1);
		});

		it("with getChosenInstanceName=null: shows Notice with PRD F6/AC5 message and does NOT call forceReconnect", async () => {
			getChosenInstanceName.mockReturnValue(null);
			registerCommands(plugin, deps);

			const cmd = commandsForId(plugin, RECONNECT_ID).at(-1);
			cmd?.callback?.();
			await Promise.resolve();

			expect(connection.forceReconnect).not.toHaveBeenCalled();
			expect(vi.mocked(Notice)).toHaveBeenCalledTimes(1);
			expect(vi.mocked(Notice)).toHaveBeenCalledWith(
				"No Tomo instance chosen — open Settings → Connect.",
			);
		});
	});

	describe("Show chat window invocation", () => {
		it("invoking 'Show chat window' calls the showChatWindow callback", () => {
			registerCommands(plugin, deps);

			const cmd = commandsForId(plugin, SHOW_CHAT_ID).at(-1);
			expect(cmd).toBeDefined();
			cmd?.callback?.();

			expect(showChatWindow).toHaveBeenCalledTimes(1);
		});
	});

	describe("plugin lifecycle", () => {
		it("subscribes to the connection store via plugin.register so it tears down on unload", () => {
			registerCommands(plugin, deps);

			// Exactly one plugin.register() — the subscription cleanup. Obsidian
			// tears down addCommand registrations automatically on unload.
			expect(plugin.register).toHaveBeenCalledTimes(1);
			const arg = vi.mocked(plugin.register).mock.calls[0]?.[0];
			expect(typeof arg).toBe("function");
		});
	});
});

// ---------------------------------------------------------------------------
// 002 spec — Execute instructions document command (T6.1)
// ---------------------------------------------------------------------------
//
// Spec refs: spec 002-instruction-executor phase-6 T6.1; PRD F1 (invocation
// rules); SDD "Directory Map / src/commands/registerCommands.ts" — extends
// 001's command registry with an instruction-executor command + file-menu
// entry without disturbing the 001 surface.

import {
	registerExecutorCommands,
	type ExecutorCommandDeps,
} from "../../../src/commands/registerCommands";
import type { Invocation } from "../../../src/executor/InstructionExecutor";
import { DEFAULT_SETTINGS } from "../../../src/types/index";
import type { PluginSettings } from "../../../src/types/index";
import { TFile } from "../../__mocks__/obsidian";

const EXECUTE_ID = "execute-instructions-document";
const EXECUTE_LABEL = "Execute instructions document";

interface ExecutorOnly {
	execute: ReturnType<typeof vi.fn>;
}

interface ExistsVault {
	exists: ReturnType<typeof vi.fn>;
}

function fakeTFile(path: string): TFile {
	const f = new TFile();
	f.path = path;
	const lastSlash = path.lastIndexOf("/");
	const fname = lastSlash === -1 ? path : path.slice(lastSlash + 1);
	f.name = fname;
	const dot = fname.lastIndexOf(".");
	if (dot === -1) {
		f.basename = fname;
		f.extension = "";
	} else {
		f.basename = fname.slice(0, dot);
		f.extension = fname.slice(dot + 1);
	}
	return f;
}

describe("registerExecutorCommands (002)", () => {
	let pluginMock: PluginMock;
	let plugin: Plugin;
	let executor: ExecutorOnly;
	let vault: ExistsVault;
	let settings: PluginSettings;
	let listInstructionsDocs: Mock<() => string[]>;
	let pickInstructionsDoc: Mock<
		(docs: string[], onPick: (invocation: Invocation) => void) => void
	>;
	let deps: ExecutorCommandDeps;

	beforeEach(() => {
		vi.clearAllMocks();
		pluginMock = new PluginMock();
		plugin = asPlugin(pluginMock);
		executor = { execute: vi.fn(async () => ({})) };
		vault = { exists: vi.fn(async () => false) };
		settings = { ...DEFAULT_SETTINGS, tomoInboxFolder: "inbox" };
		listInstructionsDocs = vi.fn<() => string[]>(() => []);
		pickInstructionsDoc = vi.fn();
		deps = {
			executor: executor as unknown as ExecutorCommandDeps["executor"],
			vault: vault as unknown as ExecutorCommandDeps["vault"],
			settings,
			listInstructionsDocs,
			pickInstructionsDoc,
		};
	});

	describe("command registration", () => {
		it("registers the 'Execute instructions document' command", () => {
			registerExecutorCommands(plugin, deps);

			const cmds = commandsForId(plugin, EXECUTE_ID);
			expect(cmds).toHaveLength(1);
			expect(cmds[0]?.name).toBe(EXECUTE_LABEL);
		});
	});

	describe("invocation resolution", () => {
		it("active .md peer (sibling .json exists) → single-file invocation with .json path", async () => {
			pluginMock.app.workspace.getActiveFile = vi.fn<() => TFile | null>(
				() => fakeTFile("inbox/2026-04-22_inbox-review_instructions.md"),
			);
			vault.exists = vi.fn(async (path: string) =>
				path === "inbox/2026-04-22_inbox-review_instructions.json",
			);

			registerExecutorCommands(plugin, deps);
			const cmd = commandsForId(plugin, EXECUTE_ID).at(-1);
			cmd?.callback?.();
			await Promise.resolve();
			await Promise.resolve();

			expect(executor.execute).toHaveBeenCalledTimes(1);
			const arg = executor.execute.mock.calls[0]?.[0] as Invocation;
			expect(arg).toEqual({
				kind: "single-file",
				sourcePath: "inbox/2026-04-22_inbox-review_instructions.json",
			});
		});

		it("active _instructions.json → single-file invocation with that .json path", async () => {
			pluginMock.app.workspace.getActiveFile = vi.fn<() => TFile | null>(
				() => fakeTFile("inbox/2026-04-22_inbox-review_instructions.json"),
			);
			vault.exists = vi.fn(async () => true);

			registerExecutorCommands(plugin, deps);
			const cmd = commandsForId(plugin, EXECUTE_ID).at(-1);
			cmd?.callback?.();
			await Promise.resolve();
			await Promise.resolve();

			expect(executor.execute).toHaveBeenCalledTimes(1);
			expect(executor.execute.mock.calls[0]?.[0]).toEqual({
				kind: "single-file",
				sourcePath: "inbox/2026-04-22_inbox-review_instructions.json",
			});
		});

		async function runCommand(): Promise<void> {
			registerExecutorCommands(plugin, deps);
			const cmd = commandsForId(plugin, EXECUTE_ID).at(-1);
			cmd?.callback?.();
			await Promise.resolve();
			await Promise.resolve();
		}

		it("active _suggestions.json (the misroute bug) → offers the picker, does NOT execute it", async () => {
			pluginMock.app.workspace.getActiveFile = vi.fn<() => TFile | null>(
				() => fakeTFile("inbox/2026-07-08_1307_suggestions-fan.json"),
			);
			vault.exists = vi.fn(async () => true); // the suggestions json exists…
			listInstructionsDocs.mockReturnValue(["inbox/a_instructions.json"]);

			await runCommand();

			// …but it is NOT fed to the executor (would fail instructions-schema validation).
			expect(executor.execute).not.toHaveBeenCalled();
			expect(pickInstructionsDoc).toHaveBeenCalledTimes(1);
			expect(pickInstructionsDoc.mock.calls[0]?.[0]).toEqual(["inbox/a_instructions.json"]);
		});

		it("active .md whose sibling is not an _instructions.json → offers the picker", async () => {
			pluginMock.app.workspace.getActiveFile = vi.fn<() => TFile | null>(
				() => fakeTFile("notes/random.md"),
			);
			vault.exists = vi.fn(async () => false);
			listInstructionsDocs.mockReturnValue(["inbox/a_instructions.json"]);

			await runCommand();

			expect(executor.execute).not.toHaveBeenCalled();
			expect(pickInstructionsDoc).toHaveBeenCalledTimes(1);
		});

		it("active non-md, non-json file → offers the picker", async () => {
			pluginMock.app.workspace.getActiveFile = vi.fn<() => TFile | null>(
				() => fakeTFile("attachments/diagram.png"),
			);
			listInstructionsDocs.mockReturnValue(["inbox/a_instructions.json"]);

			await runCommand();

			expect(pickInstructionsDoc).toHaveBeenCalledTimes(1);
		});

		it("no active file → offers the picker", async () => {
			pluginMock.app.workspace.getActiveFile = vi.fn<() => TFile | null>(() => null);
			listInstructionsDocs.mockReturnValue(["inbox/a_instructions.json"]);

			await runCommand();

			expect(pickInstructionsDoc).toHaveBeenCalledTimes(1);
		});

		it("picking the batch entry runs batch; picking a doc runs that single-file", async () => {
			pluginMock.app.workspace.getActiveFile = vi.fn<() => TFile | null>(() => null);
			listInstructionsDocs.mockReturnValue(["inbox/a_instructions.json"]);

			await runCommand();

			const onPick = pickInstructionsDoc.mock.calls[0]?.[1];
			expect(onPick).toBeDefined();
			onPick?.({ kind: "batch" });
			expect(executor.execute).toHaveBeenCalledWith({ kind: "batch" });
			onPick?.({ kind: "single-file", sourcePath: "inbox/a_instructions.json" });
			expect(executor.execute).toHaveBeenCalledWith({
				kind: "single-file",
				sourcePath: "inbox/a_instructions.json",
			});
		});

		it("Tomo inbox folder not set → a Notice that names the setting, no picker, no execute", async () => {
			pluginMock.app.workspace.getActiveFile = vi.fn<() => TFile | null>(() => null);
			deps = { ...deps, settings: { ...settings, tomoInboxFolder: "" } };

			await runCommand();

			expect(vi.mocked(Notice)).toHaveBeenCalledWith(
				"The Tomo inbox folder is not set (Settings → MiYo Tomo Hashi).",
			);
			expect(listInstructionsDocs).not.toHaveBeenCalled();
			expect(pickInstructionsDoc).not.toHaveBeenCalled();
			expect(executor.execute).not.toHaveBeenCalled();
		});

		it("no instruction docs in the inbox → Notice, no picker, no execute", async () => {
			pluginMock.app.workspace.getActiveFile = vi.fn<() => TFile | null>(() => null);
			listInstructionsDocs.mockReturnValue([]);

			await runCommand();

			expect(pickInstructionsDoc).not.toHaveBeenCalled();
			expect(executor.execute).not.toHaveBeenCalled();
		});
	});

	describe("single-run lock NOT bypassed by command", () => {
		it("two rapid invocations BOTH dispatch to executor.execute (lock lives in executor)", async () => {
			// Active instructions doc → the command dispatches straight to the
			// executor (no picker), so each click is one execute() call.
			pluginMock.app.workspace.getActiveFile = vi.fn<() => TFile | null>(
				() => fakeTFile("inbox/run_instructions.json"),
			);
			vault.exists = vi.fn(async () => true);

			registerExecutorCommands(plugin, deps);
			const cmd = commandsForId(plugin, EXECUTE_ID).at(-1);
			expect(cmd).toBeDefined();
			// Two rapid clicks. The command must not cache / pre-empt — it
			// always dispatches; the executor's running flag decides.
			cmd?.callback?.();
			cmd?.callback?.();
			await Promise.resolve();
			await Promise.resolve();

			expect(executor.execute).toHaveBeenCalledTimes(2);
		});
	});
});

// ---------------------------------------------------------------------------
// 002 spec — registerExecutorFileMenu: peer-only context-menu entry (T6.1)
// ---------------------------------------------------------------------------

import {
	registerExecutorFileMenu,
	type ExecutorFileMenuDeps,
} from "../../../src/commands/fileMenu";
import { Menu, type TAbstractFile } from "obsidian";

const FILE_MENU_LABEL = "Execute instructions…";

type FileMenuHandler = (
	menu: Menu,
	file: TAbstractFile,
	source: string,
) => void;

interface MenuItemSpy {
	setTitle: ReturnType<typeof vi.fn>;
	setIcon: ReturnType<typeof vi.fn>;
	setDisabled: ReturnType<typeof vi.fn>;
	onClick: ReturnType<typeof vi.fn>;
}

interface MenuWithItems extends Menu {
	items: MenuItemSpy[];
}

function recoverExecutorFileMenuHandler(
	pluginMock: PluginMock,
): FileMenuHandler {
	// `workspace.on` is overloaded — use unknown[][] then narrow on event name.
	const calls = vi.mocked(pluginMock.app.workspace.on).mock.calls as unknown[][];
	// Multiple file-menu registrations may exist; the executor handler is the
	// last registered. Take the LAST file-menu call.
	const fileMenuCalls = calls.filter((args) => args[0] === "file-menu");
	const call = fileMenuCalls.at(-1);
	if (call === undefined) {
		throw new Error("registerExecutorFileMenu did not register a 'file-menu' handler");
	}
	return call[1] as FileMenuHandler;
}

function fakeAbstract(path: string): TAbstractFile {
	const lastSlash = path.lastIndexOf("/");
	const fname = lastSlash === -1 ? path : path.slice(lastSlash + 1);
	const dot = fname.lastIndexOf(".");
	const ext = dot === -1 ? "" : fname.slice(dot + 1);
	const basename = dot === -1 ? fname : fname.slice(0, dot);
	return {
		path,
		name: fname,
		basename,
		extension: ext,
	} as unknown as TAbstractFile;
}

describe("registerExecutorFileMenu (002)", () => {
	let pluginMock: PluginMock;
	let plugin: Plugin;
	let executor: ExecutorOnly;
	let fileExists: ReturnType<typeof vi.fn<(path: string) => boolean>>;
	let settings: PluginSettings;
	let deps: ExecutorFileMenuDeps;

	beforeEach(() => {
		vi.clearAllMocks();
		pluginMock = new PluginMock();
		plugin = asPlugin(pluginMock);
		executor = { execute: vi.fn(async () => ({})) };
		fileExists = vi.fn(() => false);
		settings = { ...DEFAULT_SETTINGS, tomoInboxFolder: "inbox" };
		deps = {
			executor: executor as unknown as ExecutorFileMenuDeps["executor"],
			fileExists: (path) => fileExists(path),
			settings,
		};
	});

	it("registers a file-menu handler", () => {
		registerExecutorFileMenu(plugin, deps);

		const calls = vi.mocked(pluginMock.app.workspace.on).mock.calls as unknown[][];
		const fileMenuCalls = calls.filter((args) => args[0] === "file-menu");
		expect(fileMenuCalls.length).toBeGreaterThanOrEqual(1);
	});

	it("injects 'Execute instructions…' on .md peer files (sibling .json exists)", async () => {
		fileExists.mockImplementation((path: string) => path === "inbox/foo_instructions.json");

		registerExecutorFileMenu(plugin, deps);
		const handler = recoverExecutorFileMenuHandler(pluginMock);
		const menu = new Menu() as MenuWithItems;
		handler(menu, fakeAbstract("inbox/foo_instructions.md"), "src");
		// No microtask flush: Obsidian shows the menu as soon as the handler
		// returns and ignores later addItem calls (#195).

		expect(menu.items.length).toBeGreaterThanOrEqual(1);
		const titles = menu.items.map(
			(item) => item.setTitle.mock.calls[0]?.[0] as string,
		);
		expect(titles).toContain(FILE_MENU_LABEL);
	});

	it("does NOT inject the entry on .md files whose sibling .json does NOT exist", async () => {
		fileExists.mockReturnValue(false);

		registerExecutorFileMenu(plugin, deps);
		const handler = recoverExecutorFileMenuHandler(pluginMock);
		const menu = new Menu() as MenuWithItems;
		handler(menu, fakeAbstract("notes/random.md"), "src");
		await Promise.resolve();
		await Promise.resolve();

		const titles = menu.items.map(
			(item) => item.setTitle.mock.calls[0]?.[0] as string,
		);
		expect(titles).not.toContain(FILE_MENU_LABEL);
	});

	it("does NOT inject the entry on .json files (PRD F1 explicit rule)", async () => {
		// Even when the .json exists, right-clicking the JSON itself must NOT
		// surface the executor entry — the user does not normally interact
		// with the JSON directly.
		fileExists.mockReturnValue(true);

		registerExecutorFileMenu(plugin, deps);
		const handler = recoverExecutorFileMenuHandler(pluginMock);
		const menu = new Menu() as MenuWithItems;
		handler(menu, fakeAbstract("inbox/foo_instructions.json"), "src");
		await Promise.resolve();
		await Promise.resolve();

		const titles = menu.items.map(
			(item) => item.setTitle.mock.calls[0]?.[0] as string,
		);
		expect(titles).not.toContain(FILE_MENU_LABEL);
	});

	it("clicking the entry dispatches single-file invocation to executor.execute", async () => {
		fileExists.mockImplementation((path: string) => path === "inbox/foo_instructions.json");

		registerExecutorFileMenu(plugin, deps);
		const handler = recoverExecutorFileMenuHandler(pluginMock);
		const menu = new Menu() as MenuWithItems;
		handler(menu, fakeAbstract("inbox/foo_instructions.md"), "src");
		await Promise.resolve();
		await Promise.resolve();

		const item = menu.items.find(
			(i) => i.setTitle.mock.calls[0]?.[0] === FILE_MENU_LABEL,
		);
		expect(item).toBeDefined();
		const onClick = item!.onClick.mock.calls[0]?.[0] as
			| (() => Promise<void> | void)
			| undefined;
		expect(onClick).toBeDefined();
		await onClick!();

		expect(executor.execute).toHaveBeenCalledTimes(1);
		expect(executor.execute.mock.calls[0]?.[0]).toEqual({
			kind: "single-file",
			sourcePath: "inbox/foo_instructions.json",
		});
	});
});

// ---------------------------------------------------------------------------
// 004 spec — Suggestions Editor open command (T4.1)
// ---------------------------------------------------------------------------
//
// Spec refs: spec-004 SDD §3 (ADR-S1); PRD F1; plan/phase-4.md T4.1.

import {
	GARDEN_AUDIT_JSON_RE,
	listGardenAuditDocs,
	listSuggestionsDocs,
	registerOpenTomoEditorCommand,
	resolveGardenAuditDocPath,
	resolveSuggestionsDocPath,
	type OpenTomoEditorCommandDeps,
} from "../../../src/commands/registerCommands";

const OPEN_SUGGESTIONS_EDITOR_ID = "open-suggestions-editor";
const OPEN_TOMO_EDITOR_LABEL = "Open Tomo editor";
const NO_TOMO_DOC_NOTICE =
	"No Tomo runs found — open a _suggestions.json or _garden-audit.json (or its .md) first";

describe("resolveSuggestionsDocPath", () => {
	it("returns the path itself when it ends with _suggestions.json", () => {
		expect(
			resolveSuggestionsDocPath("100 Inbox/2026-07-06_1115_suggestions.json"),
		).toBe("100 Inbox/2026-07-06_1115_suggestions.json");
	});

	it("derives the .json sibling when the path ends with _suggestions.md", () => {
		expect(
			resolveSuggestionsDocPath("100 Inbox/2026-07-06_1115_suggestions.md"),
		).toBe("100 Inbox/2026-07-06_1115_suggestions.json");
	});

	it("recognises the Force-Atomic Resolve fan variant (_suggestions-fan.json → itself)", () => {
		expect(
			resolveSuggestionsDocPath("100 Inbox/2026-07-08_1307_suggestions-fan.json"),
		).toBe("100 Inbox/2026-07-08_1307_suggestions-fan.json");
	});

	it("derives the fan .json sibling from its .md (_suggestions-fan.md → _suggestions-fan.json)", () => {
		expect(
			resolveSuggestionsDocPath("100 Inbox/2026-07-08_1307_suggestions-fan.md"),
		).toBe("100 Inbox/2026-07-08_1307_suggestions-fan.json");
	});

	it("returns null for an unrelated note", () => {
		expect(resolveSuggestionsDocPath("notes/random.md")).toBeNull();
	});

	it("returns null for an unrelated -fan-suffixed note that is not a suggestions doc", () => {
		expect(resolveSuggestionsDocPath("notes/ceiling-fan.md")).toBeNull();
	});

	it("returns null when there is no active file", () => {
		expect(resolveSuggestionsDocPath(null)).toBeNull();
	});

	it("returns null for a _garden-audit.json file (disjoint from garden-audit discovery)", () => {
		expect(
			resolveSuggestionsDocPath("100 Inbox/run-editor-001_garden-audit.json"),
		).toBeNull();
	});
});

describe("listSuggestionsDocs", () => {
	it("filters to *_suggestions(.json|-fan.json) paths only, sorted", () => {
		expect(
			listSuggestionsDocs([
				"100 Inbox/b_suggestions.json",
				"notes/random.md",
				"100 Inbox/a_suggestions-fan.json",
				"100 Inbox/x_garden-audit.json",
			]),
		).toEqual([
			"100 Inbox/a_suggestions-fan.json",
			"100 Inbox/b_suggestions.json",
		]);
	});

	it("returns an empty array when none match", () => {
		expect(listSuggestionsDocs(["notes/random.md"])).toEqual([]);
	});

	it("returns an empty array for an empty input", () => {
		expect(listSuggestionsDocs([])).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// 005 spec — garden-audit discovery resolver (T3.1)
// ---------------------------------------------------------------------------
//
// Spec refs: spec-005 SDD ADR-6; plan/phase-3.md T3.1. Disjoint from the 004
// suggestions resolver above by construction — a `_garden-audit.json` never
// matches SUGGESTIONS_JSON_RE and a `_suggestions.json` never matches
// GARDEN_AUDIT_JSON_RE — so the unified open command (T3.2) can check each
// resolver in turn without an ambiguous double-match.

describe("GARDEN_AUDIT_JSON_RE", () => {
	it("matches a garden-audit wire filename", () => {
		expect(
			GARDEN_AUDIT_JSON_RE.test("100 Inbox/run-editor-001_garden-audit.json"),
		).toBe(true);
	});

	it("does not match a suggestions wire filename", () => {
		expect(
			GARDEN_AUDIT_JSON_RE.test("100 Inbox/2026-07-06_1115_suggestions.json"),
		).toBe(false);
	});
});

describe("resolveGardenAuditDocPath", () => {
	it("returns the path itself when it ends with _garden-audit.json", () => {
		expect(
			resolveGardenAuditDocPath("100 Inbox/run-editor-001_garden-audit.json"),
		).toBe("100 Inbox/run-editor-001_garden-audit.json");
	});

	it("derives the .json sibling when the path ends with _garden-audit.md", () => {
		expect(
			resolveGardenAuditDocPath("100 Inbox/run-editor-001_garden-audit.md"),
		).toBe("100 Inbox/run-editor-001_garden-audit.json");
	});

	it("returns null for an unrelated note", () => {
		expect(resolveGardenAuditDocPath("notes/random.md")).toBeNull();
	});

	it("returns null for a _suggestions.json file (disjoint from suggestions discovery)", () => {
		expect(
			resolveGardenAuditDocPath("100 Inbox/2026-07-06_1115_suggestions.json"),
		).toBeNull();
	});

	it("returns null for a _suggestions.md file", () => {
		expect(
			resolveGardenAuditDocPath("100 Inbox/2026-07-06_1115_suggestions.md"),
		).toBeNull();
	});

	it("returns null when there is no active file", () => {
		expect(resolveGardenAuditDocPath(null)).toBeNull();
	});
});

describe("listGardenAuditDocs", () => {
	it("filters to *_garden-audit.json paths only, sorted", () => {
		expect(
			listGardenAuditDocs([
				"100 Inbox/b_garden-audit.json",
				"notes/random.md",
				"100 Inbox/a_garden-audit.json",
				"100 Inbox/x_suggestions.json",
			]),
		).toEqual([
			"100 Inbox/a_garden-audit.json",
			"100 Inbox/b_garden-audit.json",
		]);
	});

	it("returns an empty array when none match", () => {
		expect(listGardenAuditDocs(["notes/random.md"])).toEqual([]);
	});

	it("returns an empty array for an empty input", () => {
		expect(listGardenAuditDocs([])).toEqual([]);
	});
});

describe("registerOpenTomoEditorCommand", () => {
	let pluginMock: PluginMock;
	let plugin: Plugin;
	let getActiveFilePath: Mock<() => string | null>;
	let listSuggestionsDocs: Mock<() => string[]>;
	let listGardenAuditDocs: Mock<() => string[]>;
	let pickEditorDoc: Mock<(docs: string[], onPick: (docPath: string) => void) => void>;
	let openSuggestionsEditorSpy: Mock<(docPath: string) => Promise<void>>;
	let openGardenAuditEditorSpy: Mock<(docPath: string) => Promise<void>>;
	let deps: OpenTomoEditorCommandDeps;

	beforeEach(() => {
		vi.clearAllMocks();
		pluginMock = new PluginMock();
		plugin = asPlugin(pluginMock);
		getActiveFilePath = vi.fn<() => string | null>(() => null);
		// Default: no runs of either kind in the vault → the no-active-doc path
		// falls back to the Notice, matching the pre-picker tests below.
		listSuggestionsDocs = vi.fn<() => string[]>(() => []);
		listGardenAuditDocs = vi.fn<() => string[]>(() => []);
		pickEditorDoc = vi.fn<(docs: string[], onPick: (docPath: string) => void) => void>(
			() => {},
		);
		openSuggestionsEditorSpy = vi.fn<(docPath: string) => Promise<void>>(
			async () => {},
		);
		openGardenAuditEditorSpy = vi.fn<(docPath: string) => Promise<void>>(
			async () => {},
		);
		deps = {
			getActiveFilePath,
			listSuggestionsDocs,
			listGardenAuditDocs,
			pickEditorDoc,
			openSuggestionsEditor: openSuggestionsEditorSpy,
			openGardenAuditEditor: openGardenAuditEditorSpy,
		};
	});

	it("registers the 'Open Tomo editor' command under the unchanged 'open-suggestions-editor' id (ADR-6)", () => {
		registerOpenTomoEditorCommand(plugin, deps);

		const cmds = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID);
		expect(cmds).toHaveLength(1);
		expect(cmds[0]?.name).toBe(OPEN_TOMO_EDITOR_LABEL);
	});

	it("active _suggestions.json → opens the suggestions editor with that path", async () => {
		getActiveFilePath.mockReturnValue(
			"100 Inbox/2026-07-06_1115_suggestions.json",
		);
		registerOpenTomoEditorCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();
		await Promise.resolve();

		expect(openSuggestionsEditorSpy).toHaveBeenCalledWith(
			"100 Inbox/2026-07-06_1115_suggestions.json",
		);
		expect(openGardenAuditEditorSpy).not.toHaveBeenCalled();
		expect(vi.mocked(Notice)).not.toHaveBeenCalled();
	});

	it("active _suggestions.md → opens the suggestions editor with the .json sibling", async () => {
		getActiveFilePath.mockReturnValue(
			"100 Inbox/2026-07-06_1115_suggestions.md",
		);
		registerOpenTomoEditorCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();
		await Promise.resolve();

		expect(openSuggestionsEditorSpy).toHaveBeenCalledWith(
			"100 Inbox/2026-07-06_1115_suggestions.json",
		);
	});

	it("active _garden-audit.json → opens the garden-audit editor with that path", async () => {
		getActiveFilePath.mockReturnValue("100 Inbox/run-editor-001_garden-audit.json");
		registerOpenTomoEditorCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();
		await Promise.resolve();

		expect(openGardenAuditEditorSpy).toHaveBeenCalledWith(
			"100 Inbox/run-editor-001_garden-audit.json",
		);
		expect(openSuggestionsEditorSpy).not.toHaveBeenCalled();
		expect(vi.mocked(Notice)).not.toHaveBeenCalled();
	});

	it("active _garden-audit.md → opens the garden-audit editor with the .json sibling", async () => {
		getActiveFilePath.mockReturnValue("100 Inbox/run-editor-001_garden-audit.md");
		registerOpenTomoEditorCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();
		await Promise.resolve();

		expect(openGardenAuditEditorSpy).toHaveBeenCalledWith(
			"100 Inbox/run-editor-001_garden-audit.json",
		);
	});

	it("active file unrelated to either editor → shows a Notice and does NOT open", async () => {
		getActiveFilePath.mockReturnValue("notes/random.md");
		registerOpenTomoEditorCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();

		expect(openSuggestionsEditorSpy).not.toHaveBeenCalled();
		expect(openGardenAuditEditorSpy).not.toHaveBeenCalled();
		expect(vi.mocked(Notice)).toHaveBeenCalledWith(NO_TOMO_DOC_NOTICE);
	});

	it("no active file → shows a Notice and does NOT open", async () => {
		getActiveFilePath.mockReturnValue(null);
		registerOpenTomoEditorCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();

		expect(openSuggestionsEditorSpy).not.toHaveBeenCalled();
		expect(openGardenAuditEditorSpy).not.toHaveBeenCalled();
		expect(vi.mocked(Notice)).toHaveBeenCalledWith(NO_TOMO_DOC_NOTICE);
	});

	it("no active doc but suggestions runs exist → opens the combined picker instead of a Notice", async () => {
		getActiveFilePath.mockReturnValue("notes/random.md");
		listSuggestionsDocs.mockReturnValue([
			"100 Inbox/a_suggestions.json",
			"100 Inbox/b_suggestions.json",
		]);
		registerOpenTomoEditorCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();

		expect(pickEditorDoc).toHaveBeenCalledWith(
			["100 Inbox/a_suggestions.json", "100 Inbox/b_suggestions.json"],
			expect.any(Function),
		);
		expect(vi.mocked(Notice)).not.toHaveBeenCalled();
		expect(openSuggestionsEditorSpy).not.toHaveBeenCalled();
	});

	it("no active doc but only garden-audit runs exist → opens the combined picker over just those", async () => {
		getActiveFilePath.mockReturnValue(null);
		listGardenAuditDocs.mockReturnValue(["100 Inbox/run-a_garden-audit.json"]);
		registerOpenTomoEditorCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();

		expect(pickEditorDoc).toHaveBeenCalledWith(
			["100 Inbox/run-a_garden-audit.json"],
			expect.any(Function),
		);
		expect(vi.mocked(Notice)).not.toHaveBeenCalled();
	});

	it("no active doc, both kinds of runs exist → the combined picker lists both, merged", async () => {
		getActiveFilePath.mockReturnValue(null);
		listGardenAuditDocs.mockReturnValue(["100 Inbox/run-a_garden-audit.json"]);
		listSuggestionsDocs.mockReturnValue(["100 Inbox/b_suggestions.json"]);
		registerOpenTomoEditorCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();

		const [docsArg] = pickEditorDoc.mock.calls[0] ?? [];
		expect(docsArg).toEqual(
			expect.arrayContaining([
				"100 Inbox/run-a_garden-audit.json",
				"100 Inbox/b_suggestions.json",
			]),
		);
		expect(docsArg).toHaveLength(2);
	});

	it("choosing a suggestions doc in the combined picker opens the suggestions editor", async () => {
		getActiveFilePath.mockReturnValue(null);
		listSuggestionsDocs.mockReturnValue(["100 Inbox/a_suggestions.json"]);
		pickEditorDoc.mockImplementation((docs, onPick) => {
			onPick(docs[0]!);
		});
		registerOpenTomoEditorCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();
		await Promise.resolve();

		expect(openSuggestionsEditorSpy).toHaveBeenCalledWith("100 Inbox/a_suggestions.json");
		expect(openGardenAuditEditorSpy).not.toHaveBeenCalled();
	});

	it("choosing a garden-audit doc in the combined picker opens the garden-audit editor", async () => {
		getActiveFilePath.mockReturnValue(null);
		listGardenAuditDocs.mockReturnValue(["100 Inbox/run-a_garden-audit.json"]);
		pickEditorDoc.mockImplementation((docs, onPick) => {
			onPick(docs[0]!);
		});
		registerOpenTomoEditorCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_SUGGESTIONS_EDITOR_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();
		await Promise.resolve();

		expect(openGardenAuditEditorSpy).toHaveBeenCalledWith("100 Inbox/run-a_garden-audit.json");
		expect(openSuggestionsEditorSpy).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// 006 spec — Instruction Fixer open command (T4.1)
// ---------------------------------------------------------------------------
//
// Spec refs: spec-006-instruction-editor SDD ADR-3; PRD F1-AC1/AC4;
// plan/phase-4.md T4.1. ADR-3: a DEDICATED command (not click-to-open, no
// `obsidian://` handler) is what sidesteps the `_instructions.json`
// collision — "Execute instructions document" already claims that suffix, so
// two commands now act on the same file with distinct verbs (run it vs.
// open-to-repair). The tests below prove both halves of that contract: the
// new command resolves/opens correctly, AND the existing Execute command's
// behavior is unchanged when both are registered together.

import {
	INSTRUCTIONS_JSON_RE,
	listInstructionsDocs as listInstructionsFixerDocs,
	registerOpenInstructionFixerCommand,
	resolveInstructionsDocPath,
	type OpenInstructionFixerCommandDeps,
} from "../../../src/commands/registerCommands";

const OPEN_INSTRUCTION_FIXER_ID = "open-instruction-fixer";
const OPEN_INSTRUCTION_FIXER_LABEL = "Open instruction fixer";
const NO_INSTRUCTIONS_FIXER_DOC_NOTICE =
	"No instruction sets found — open a _instructions.json (or its .md) first";

describe("INSTRUCTIONS_JSON_RE", () => {
	it("matches an instructions wire filename", () => {
		expect(
			INSTRUCTIONS_JSON_RE.test("100 Inbox/2026-07-08_1307_instructions.json"),
		).toBe(true);
	});

	it("does not match a suggestions or garden-audit filename", () => {
		expect(INSTRUCTIONS_JSON_RE.test("100 Inbox/2026-07-06_1115_suggestions.json")).toBe(
			false,
		);
		expect(
			INSTRUCTIONS_JSON_RE.test("100 Inbox/run-editor-001_garden-audit.json"),
		).toBe(false);
	});
});

describe("resolveInstructionsDocPath", () => {
	it("returns the path itself when it ends with _instructions.json", () => {
		expect(
			resolveInstructionsDocPath("100 Inbox/2026-07-08_1307_instructions.json"),
		).toBe("100 Inbox/2026-07-08_1307_instructions.json");
	});

	it("derives the .json sibling when the path ends with _instructions.md", () => {
		expect(
			resolveInstructionsDocPath("100 Inbox/2026-07-08_1307_instructions.md"),
		).toBe("100 Inbox/2026-07-08_1307_instructions.json");
	});

	it("returns null for an unrelated note", () => {
		expect(resolveInstructionsDocPath("notes/random.md")).toBeNull();
	});

	it("returns null when there is no active file", () => {
		expect(resolveInstructionsDocPath(null)).toBeNull();
	});

	it("returns null for a _suggestions.json file (disjoint from instructions discovery)", () => {
		expect(
			resolveInstructionsDocPath("100 Inbox/2026-07-06_1115_suggestions.json"),
		).toBeNull();
	});
});

describe("listInstructionsDocs (006 resolver helper)", () => {
	it("filters to *_instructions.json paths only, sorted", () => {
		expect(
			listInstructionsFixerDocs([
				"100 Inbox/b_instructions.json",
				"notes/random.md",
				"100 Inbox/a_instructions.json",
				"100 Inbox/x_suggestions.json",
			]),
		).toEqual(["100 Inbox/a_instructions.json", "100 Inbox/b_instructions.json"]);
	});

	it("returns an empty array when none match", () => {
		expect(listInstructionsFixerDocs(["notes/random.md"])).toEqual([]);
	});
});

describe("registerOpenInstructionFixerCommand", () => {
	let pluginMock: PluginMock;
	let plugin: Plugin;
	let getActiveFilePath: Mock<() => string | null>;
	let listDocs: Mock<() => string[]>;
	let pickInstructionsDoc: Mock<(docs: string[], onPick: (docPath: string) => void) => void>;
	let openInstructionFixerSpy: Mock<(docPath: string) => Promise<void>>;
	let deps: OpenInstructionFixerCommandDeps;

	beforeEach(() => {
		vi.clearAllMocks();
		pluginMock = new PluginMock();
		plugin = asPlugin(pluginMock);
		getActiveFilePath = vi.fn<() => string | null>(() => null);
		listDocs = vi.fn<() => string[]>(() => []);
		pickInstructionsDoc = vi.fn<(docs: string[], onPick: (docPath: string) => void) => void>(
			() => {},
		);
		openInstructionFixerSpy = vi.fn<(docPath: string) => Promise<void>>(async () => {});
		deps = {
			getActiveFilePath,
			listInstructionsDocs: listDocs,
			pickInstructionsDoc,
			openInstructionFixer: openInstructionFixerSpy,
		};
	});

	it("registers the 'Open instruction fixer' command under a stable id", () => {
		registerOpenInstructionFixerCommand(plugin, deps);

		const cmds = commandsForId(plugin, OPEN_INSTRUCTION_FIXER_ID);
		expect(cmds).toHaveLength(1);
		expect(cmds[0]?.name).toBe(OPEN_INSTRUCTION_FIXER_LABEL);
	});

	it("active _instructions.json → opens the Fixer with that path", async () => {
		getActiveFilePath.mockReturnValue("100 Inbox/2026-07-08_1307_instructions.json");
		registerOpenInstructionFixerCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_INSTRUCTION_FIXER_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();
		await Promise.resolve();

		expect(openInstructionFixerSpy).toHaveBeenCalledWith(
			"100 Inbox/2026-07-08_1307_instructions.json",
		);
		expect(vi.mocked(Notice)).not.toHaveBeenCalled();
	});

	it("active _instructions.md → opens the Fixer with the .json sibling", async () => {
		getActiveFilePath.mockReturnValue("100 Inbox/2026-07-08_1307_instructions.md");
		registerOpenInstructionFixerCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_INSTRUCTION_FIXER_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();
		await Promise.resolve();

		expect(openInstructionFixerSpy).toHaveBeenCalledWith(
			"100 Inbox/2026-07-08_1307_instructions.json",
		);
	});

	it("no active doc, sets exist → offers the picker instead of a Notice", async () => {
		getActiveFilePath.mockReturnValue("notes/random.md");
		listDocs.mockReturnValue([
			"100 Inbox/a_instructions.json",
			"100 Inbox/b_instructions.json",
		]);
		registerOpenInstructionFixerCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_INSTRUCTION_FIXER_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();

		expect(pickInstructionsDoc).toHaveBeenCalledWith(
			["100 Inbox/a_instructions.json", "100 Inbox/b_instructions.json"],
			expect.any(Function),
		);
		expect(vi.mocked(Notice)).not.toHaveBeenCalled();
		expect(openInstructionFixerSpy).not.toHaveBeenCalled();
	});

	it("picking a doc from the picker opens the Fixer with the chosen path", async () => {
		getActiveFilePath.mockReturnValue(null);
		listDocs.mockReturnValue(["100 Inbox/a_instructions.json"]);
		pickInstructionsDoc.mockImplementation((docs, onPick) => {
			onPick(docs[0]!);
		});
		registerOpenInstructionFixerCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_INSTRUCTION_FIXER_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();
		await Promise.resolve();

		expect(openInstructionFixerSpy).toHaveBeenCalledWith("100 Inbox/a_instructions.json");
	});

	it("no active doc, no sets in the vault → Notice, no picker, no open", async () => {
		getActiveFilePath.mockReturnValue(null);
		listDocs.mockReturnValue([]);
		registerOpenInstructionFixerCommand(plugin, deps);

		const cmd = commandsForId(plugin, OPEN_INSTRUCTION_FIXER_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();

		expect(pickInstructionsDoc).not.toHaveBeenCalled();
		expect(openInstructionFixerSpy).not.toHaveBeenCalled();
		expect(vi.mocked(Notice)).toHaveBeenCalledWith(NO_INSTRUCTIONS_FIXER_DOC_NOTICE);
	});
});

describe("ADR-3: Open Instruction Fixer does not disturb Execute (regression guard)", () => {
	let pluginMock: PluginMock;
	let plugin: Plugin;
	let executor: ExecutorOnly;
	let vault: ExistsVault;
	let settings: PluginSettings;
	let executorDeps: ExecutorCommandDeps;
	let fixerDeps: OpenInstructionFixerCommandDeps;
	let openInstructionFixerSpy: Mock<(docPath: string) => Promise<void>>;

	const activeInstructionsPath = "inbox/2026-07-08_1307_instructions.json";

	beforeEach(() => {
		vi.clearAllMocks();
		pluginMock = new PluginMock();
		plugin = asPlugin(pluginMock);
		pluginMock.app.workspace.getActiveFile = vi.fn<() => TFile | null>(() =>
			fakeTFile(activeInstructionsPath),
		);

		executor = { execute: vi.fn(async () => ({})) };
		vault = { exists: vi.fn(async () => true) };
		settings = { ...DEFAULT_SETTINGS, tomoInboxFolder: "inbox" };
		executorDeps = {
			executor: executor as unknown as ExecutorCommandDeps["executor"],
			vault: vault as unknown as ExecutorCommandDeps["vault"],
			settings,
			listInstructionsDocs: vi.fn<() => string[]>(() => []),
			pickInstructionsDoc: vi.fn(),
		};

		openInstructionFixerSpy = vi.fn<(docPath: string) => Promise<void>>(async () => {});
		fixerDeps = {
			getActiveFilePath: () => activeInstructionsPath,
			listInstructionsDocs: vi.fn<() => string[]>(() => []),
			pickInstructionsDoc: vi.fn(),
			openInstructionFixer: openInstructionFixerSpy,
		};

		registerExecutorCommands(plugin, executorDeps);
		registerOpenInstructionFixerCommand(plugin, fixerDeps);
	});

	it("both commands register under stable, distinct ids", () => {
		expect(commandsForId(plugin, EXECUTE_ID)).toHaveLength(1);
		expect(commandsForId(plugin, OPEN_INSTRUCTION_FIXER_ID)).toHaveLength(1);
		expect(EXECUTE_ID).not.toBe(OPEN_INSTRUCTION_FIXER_ID);
	});

	it("invoking Execute on an active _instructions.json still runs it (unchanged) and does NOT open the Fixer", async () => {
		const cmd = commandsForId(plugin, EXECUTE_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();
		await Promise.resolve();

		expect(executor.execute).toHaveBeenCalledTimes(1);
		expect(executor.execute).toHaveBeenCalledWith({
			kind: "single-file",
			sourcePath: activeInstructionsPath,
		});
		expect(openInstructionFixerSpy).not.toHaveBeenCalled();
	});

	it("invoking Open Instruction Fixer on the same active file opens the Fixer and does NOT execute", async () => {
		const cmd = commandsForId(plugin, OPEN_INSTRUCTION_FIXER_ID).at(-1);
		cmd?.callback?.();
		await Promise.resolve();
		await Promise.resolve();

		expect(openInstructionFixerSpy).toHaveBeenCalledWith(activeInstructionsPath);
		expect(executor.execute).not.toHaveBeenCalled();
	});
});
