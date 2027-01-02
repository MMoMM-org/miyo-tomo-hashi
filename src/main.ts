/**
 * Plugin entry point — wires every Phase 1-4 surface into Obsidian's plugin
 * lifecycle:
 *   1. Settings tab (T2.x, T3.x — Tomo connection picker / disconnect)
 *   2. Chat view (T4.3 — `VIEW_TYPE_TOMO_CHAT`)
 *   3. Status bar icon (T4.2 — connection-state icon + popover)
 *   4. File menu (T4.4 — @file prefill into chat input)
 *   5. Commands (T5.1 — Reconnect, Show chat window)
 *   6. FS2 auto-reconnect on load (T3.x — `autoReconnectIfRemembered`)
 *
 * 002 surfaces (T6.2) wired AFTER 001:
 *   7. ObsidianVaultFS (production VaultFS adapter — v0.1)
 *   8. SchemaValidator (the `validate` function from src/schema/validator.ts —
 *      ajv compiles at module load per ADR-1 v2)
 *   9. HookRunner with askCallback bridging to HookDisclosureModal
 *  10. InstructionExecutor (singleton per plugin load)
 *  11. Status bar 橋 indicator (mountStatusBar — color states only)
 *  12. ExecutionModal glue (subscribes to executionStore; opens an
 *      ExecutionModal instance when a run leaves `idle` in confirm /
 *      auto-run mode — silent mode never opens the modal per PRD F11)
 *  13. Executor command + file-menu entry (T6.1)
 *
 * 004 surface (T4.1) wired AFTER 002:
 *  14. SuggestionsEditorView registration + "Open suggestions editor" command
 *
 * Spec refs: spec 001-session-view phase-5 T5.3; spec 002-instruction-executor
 *   phase-6 T6.2; spec 004-suggestions-editor phase-4 T4.1; PRD all features
 *   wired; SDD "Building Block View / Components", ADR-6 (chat view
 *   singleton), ADR-10 (plugin unload best-effort), ADR-S1 (Suggestions
 *   Editor leaf ItemView, one active doc).
 *
 * --- Decisions ---
 *
 * 1. Defensive double-onload guard. `onload()` throws if invoked while the
 *    plugin is already loaded — Obsidian's lifecycle is single-shot per
 *    plugin instance, but a buggy reload (or test) calling onload twice
 *    would silently double-register every surface. Throwing surfaces the
 *    bug instead of accumulating ghost handlers.
 *
 * 2. `app.setting.open()` + `openTabById(this.manifest.id)` is a real
 *    Obsidian runtime API but not part of the published `obsidian.d.ts`.
 *    The `as unknown as { setting?: ... }` cast is the only way to reach
 *    it without `any` / `@ts-ignore`. We guard every call with a typeof
 *    check so older Obsidian builds (where the API is missing) become
 *    no-ops rather than crashes.
 *
 * 3. File-menu @file injection writes directly to `connection.write()` after
 *    ensuring the chat view is visible. If not connected, the write is
 *    silently dropped — the user sees the disconnected state in the view.
 *
 * 4. `onunload` detaches every chat-view leaf via `getLeavesOfType()`. This
 *    cleans up multi-leaf scenarios (user manually cloned the view) — a
 *    plugin reload should not leave dangling leaves trying to talk to a
 *    disposed connection.
 *
 * 5. (002 / T6.2) `cleanups: Array<() => void>` is a LIFO drain on unload.
 *    Anything 002 needs torn down — the status-bar teardown closure, the
 *    executionStore modal-glue subscription — pushes here. 001 keeps its
 *    own field-scoped teardowns (`statusBarIcon`, `connection`); they
 *    don't share the same lifecycle and merging them would obscure
 *    ownership.
 *
 * 6. (002 / T6.2) The ExecutionModal is NOT pre-instantiated on load. main
 *    subscribes to `executionStore` and constructs a fresh modal on every
 *    idle→preparing/previewing transition (in confirm / auto-run mode).
 *    Each invocation gets a new modal instance per ADR-5 (modal lifecycle
 *    matches one run). Silent mode never opens a modal.
 *
 * 7. (002 / T6.2-fix) `HookLoader` is implemented as `FsHookLoader` — a
 *    synchronous filesystem-backed loader that scans the configured hooks
 *    directory on every `resolve()` call via `fs.readdirSync`. Obsidian
 *    desktop runs in Electron with full Node access; the directory listing
 *    is microseconds for a small hooks dir, so no caching is needed. SDD
 *    ADR-3 mandates sync `createRequire` + cache evict (HookRunner owns
 *    that); the loader contract is sync to match, which `vault.adapter.list`
 *    (async) cannot satisfy without a pre-warmed cache. The original T6.2
 *    inline stub returned null unconditionally — replaced here so hooks
 *    actually load in production.
 */

import { createRequire } from "node:module";

import { EditorView } from "@codemirror/view";
import { Notice, Plugin, TFile, type WorkspaceLeaf } from "obsidian";

import {
	listGardenAuditDocs,
	listInstructionsDocs,
	listSuggestionsDocs,
	registerCommands,
	registerExecutorCommands,
	registerIdeBridgeCommand,
	registerOpenInstructionFixerCommand,
	registerOpenTomoEditorCommand,
} from "./commands/registerCommands";
import { registerFileMenu, registerExecutorFileMenu } from "./commands/fileMenu";
import { TomoConnection } from "./connection/TomoConnection";
import { loadSettings, saveSettings } from "./connection/settingsPersistence";
import { IdeBridge } from "./ide-bridge/IdeBridge";
import { executionStore } from "./executor/executionStore";
import { InstructionExecutor } from "./executor/InstructionExecutor";
import type { Invocation } from "./executor/InstructionExecutor";
import { markActionDropped, markActionFields } from "./executor/jsonAppliedWriter";
import { FsHookLoader } from "./hooks/FsHookLoader";
import { HookDisclosureModal } from "./hooks/HookDisclosureModal";
import { HookRunner } from "./hooks/HookRunner";
import { settingsHookApprovals } from "./hooks/settingsHookApprovals";
import type { HookLogger } from "./hooks/HookContext";
import { validate } from "./schema/validator";
import { ObsidianGardenAuditDoc } from "./garden-audit/ObsidianGardenAuditDoc";
import { registerHashiIcon } from "./settings/hashiIcon";
import { SettingsTab } from "./settings/SettingsTab";
import { ObsidianSuggestionsDoc } from "./suggestions/ObsidianSuggestionsDoc";
import {
	DEFAULT_SETTINGS,
	type PluginSettings,
	type ZoomLevel,
} from "./types/index";
import { TomoChatView, VIEW_TYPE_TOMO_CHAT } from "./ui/chat-view/index";
import { showChatWindow } from "./ui/chat-view/showChatWindow";
import {
	GardenAuditEditorView,
	HOVER_LINK_SOURCE,
	openGardenAuditEditor,
	TomoEditorDocPicker,
	VIEW_TYPE_GARDEN_AUDIT_EDITOR,
} from "./ui/garden-audit-view/index";
import { ObsidianInstructionSetDoc } from "./instruction-fixer/ObsidianInstructionSetDoc";
import {
	actionCardRenderer,
	InstructionFixerView,
	openInstructionFixer,
	resolveOutcomes,
	VIEW_TYPE_INSTRUCTION_FIXER,
} from "./ui/instruction-fixer/index";
import { StatusBarIcon, copyAuthToken } from "./ui/status-bar/StatusBarIcon";
import {
	openSuggestionsEditor,
	SuggestionsEditorView,
	VIEW_TYPE_SUGGESTIONS_EDITOR,
} from "./ui/suggestions-view/index";
import { ExecutionModal } from "./ui/ExecutionModal";
import { InstructionsDocPicker } from "./ui/InstructionsDocPicker";
import { mountStatusBar } from "./ui/statusBar";
import { ObsidianVaultFS } from "./vault/ObsidianVaultFS";

interface SettingApi {
	open?: () => void;
	openTabById?: (id: string) => void;
}

interface AppWithSetting {
	setting?: SettingApi;
}

interface AdapterStat {
	type: "file" | "folder";
	size: number;
	ctime: number;
	mtime: number;
}

interface VaultAdapterShape {
	stat(path: string): Promise<AdapterStat | null>;
	getBasePath?(): string;
}

/**
 * "Open Instruction Fixer" ordering (spec-006 T4.2 / ADR-3a, code-quality
 * review W1): idle the run-state store ONLY after `opener` settles, success
 * or failure. `outcomeSource.resolveOutcomes` reads the store LIVE when the
 * Fixer view loads; idling before `opener` (which awaits the view's
 * `onOpen`/`setState`, and therefore its outcome resolution) would erase the
 * terminal "summary" state before the view can read it — silently demoting
 * this entry point to the cold-open/no-signal fail-closed path. Extracted
 * (rather than inlined in the modal-glue closure) so this invariant is
 * independently testable without an Obsidian `App`/`Plugin`.
 */
export async function openFixerThenIdle(
	opener: (sourcePath: string) => Promise<void>,
	sourcePath: string,
	idle: () => void,
): Promise<void> {
	try {
		await opener(sourcePath);
	} finally {
		idle();
	}
}

export default class TomoHashiPlugin extends Plugin {
	settings: PluginSettings = DEFAULT_SETTINGS;
	private connection: TomoConnection | null = null;
	private statusBarIcon: StatusBarIcon | null = null;
	private executor: InstructionExecutor | null = null;
	private ideBridge: IdeBridge | null = null;
	private cleanups: Array<() => void> = [];
	private loaded = false;

	/**
	 * Persist the current `this.settings` to Obsidian's data store.
	 * Used by SettingsTab controls — keeps the settings-tab wiring simple
	 * (no closure juggling, mirrors the Kado plugin pattern).
	 */
	async saveSettings(): Promise<void> {
		await saveSettings(this, this.settings);
	}

	async onload(): Promise<void> {
		if (this.loaded) {
			// See header decision (1) — fail loud rather than silently
			// double-register every surface.
			throw new Error(
				"TomoHashiPlugin.onload called twice — plugin already loaded",
			);
		}
		this.loaded = true;

		this.settings = await loadSettings(this);

		// Persist in place: merge the incoming snapshot onto the ONE shared
		// `this.settings` object instead of reassigning the reference. Every
		// subsystem (TomoConnection, IdeBridge, SettingsTab) captures or reads
		// `this.settings`; if persist reassigned the reference, a subsystem that
		// captured the object at construction time (TomoConnection) would keep a
		// stale snapshot and, on its next save, clobber fields another subsystem
		// had written in the meantime (e.g. IdeBridge's freshly-minted auth
		// token → token regenerated on every reload). Mutating in place keeps
		// the reference identical forever, so divergence is impossible.
		const persist = async (settings: PluginSettings): Promise<void> => {
			if (settings !== this.settings) {
				Object.assign(this.settings, settings);
			}
			await saveSettings(this, this.settings);
		};
		this.connection = new TomoConnection(this.settings, persist);
		const conn = this.connection;

		const getChosenInstanceName = (): string | null =>
			this.settings.chosenInstanceName;

		// 1. Chat view registration (T4.3).
		const onZoomChange = async (level: ZoomLevel): Promise<void> => {
			await persist({ ...this.settings, zoomLevel: level });
		};
		this.registerView(
			VIEW_TYPE_TOMO_CHAT,
			(leaf: WorkspaceLeaf) =>
				new TomoChatView(
					leaf,
					conn,
					getChosenInstanceName,
					this.settings.zoomLevel,
					onZoomChange,
				),
		);

		// 2. Settings tab (T4.1 — already wired; kept here for SDD ordering).
		// Construct IdeBridge for T4.3 settings section wiring. Start/stop and
		// lifecycle (T4.5) are deferred — only constructing + passing here.
		this.ideBridge = new IdeBridge({
			app: this.app,
			version: this.manifest.version,
			getSettings: () => this.settings,
			persist,
			log: {
				debug: (...a: unknown[]) => {
					if (this.settings.debugLogging) console.debug("[hashi/ide-bridge]", ...a);
				},
				warn: console.warn.bind(console),
				error: console.error.bind(console),
			},
			// PRD F15: the one notice when crash recovery gives up.
			notify: (message) => new Notice(message),
		});
		// The declarative tab references the icon by id (spec 007 ADR-7).
		registerHashiIcon();
		this.addSettingTab(new SettingsTab(this.app, this, conn, this.ideBridge));

		// 2b. IDE Bridge lifecycle (T4.5) — editor-activity wiring, start-if-
		//     enabled, toggle command, teardown. Per ADR-5, selection tracking is
		//     driven by two signals: CM6 selection/doc updates (per-editor) and
		//     active-leaf-change (switching the focused note). The bridge debounces
		//     the resulting broadcasts internally.
		const ideBridge = this.ideBridge;

		// CM6 update listener — forward only real selection/content changes (a
		// pure scroll/viewport update sets neither flag). registerEditorExtension
		// is auto-torn-down by Obsidian on unload — do NOT unregister manually.
		this.registerEditorExtension(
			EditorView.updateListener.of((update) => {
				if (update.selectionSet || update.docChanged) {
					ideBridge.onEditorActivity();
				}
			}),
		);

		// active-leaf-change must wait for layout-ready (SDD gotcha 683): the
		// workspace is not fully constructed during onload, so registering the
		// event earlier can miss or mis-fire. registerEvent is auto-torn-down.
		this.app.workspace.onLayoutReady(() => {
			this.registerEvent(
				this.app.workspace.on("active-leaf-change", () => {
					ideBridge.onEditorActivity();
				}),
			);
		});

		// Start the bridge if enabled. Fire-and-forget — onload must not block on
		// a TCP bind; the bridge routes any listen failure to ideBridgeStore for
		// the UI surfaces (mirrors conn.autoReconnectIfRemembered below).
		if (this.settings.ideBridgeEnabled) void ideBridge.start();

		// Toggle command (PRD F13). getPort reads the configured port live so a
		// settings change reaches the started-Notice fallback without a restart.
		registerIdeBridgeCommand(this, {
			ideBridge,
			getPort: () => this.settings.ideBridgePort,
		});

		// Teardown — stop() disposes the tracker timer + closes the server. The
		// editor extension and active-leaf-change event auto-unregister; only the
		// server/timer need an explicit stop. Drained LIFO in onunload.
		this.cleanups.push(() => {
			void this.ideBridge?.stop();
		});

		// 3. Status bar icon (T4.2).
		this.statusBarIcon = new StatusBarIcon(
			this,
			{
				onForceReconnect: (): void => {
					void conn.forceReconnect();
				},
				onOpenChat: (): void => {
					void showChatWindow(this.app);
				},
				onOpenSettings: (): void => {
					// See header decision (2) — `app.setting` is real but not in
					// obsidian.d.ts. Guarded so older builds become a no-op.
					const setting = (this.app as unknown as AppWithSetting).setting;
					if (setting === undefined) return;
					if (typeof setting.open === "function") setting.open();
					if (typeof setting.openTabById === "function") {
						setting.openTabById(this.manifest.id);
					}
				},
			},
			getChosenInstanceName,
			() => { copyAuthToken(() => this.ideBridge?.getToken() ?? ""); },
		);
		this.statusBarIcon.mount();

		// 4. File menu @file injection (T4.4).
		registerFileMenu(this, {
			openChatAndInject: async (text: string): Promise<void> => {
				await showChatWindow(this.app);
				try {
					conn.write(text);
				} catch {
					// Not connected — chat view is now visible so the user
					// can see the disconnected state and connect manually.
				}
				const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_TOMO_CHAT);
				const first = leaves[0];
				if (first?.view instanceof TomoChatView) {
					first.view.focus();
				}
			},
		});

		// 5. Commands (T5.1 — Reconnect dynamic label + Show chat window).
		registerCommands(this, {
			connection: conn,
			showChatWindow: () => showChatWindow(this.app),
			getChosenInstanceName,
		});

		// 6. FS2 auto-reconnect on load. Fire-and-forget — onload must not
		//    block on a Docker round-trip; the connection store carries any
		//    failure to the UI surfaces.
		//
		//    M7 (review/spec-001): when a `chosenInstanceName` is found,
		//    surface a Notice before the silent re-attach. Obsidian Sync
		//    propagates `data.json` across devices; on a second device the
		//    auto-attach lands on whichever local container matches the
		//    synced label name — potentially unrelated to what the user
		//    saved on the original device. The Notice gives the user a
		//    visible signal of which instance they were just connected to,
		//    so a wrong-container attach is detectable rather than silent.
		const remembered = this.settings.chosenInstanceName;
		if (remembered !== null) {
			new Notice(`Auto-connecting to '${remembered}' from saved session`);
		}
		void conn.autoReconnectIfRemembered();

		// =========================================================================
		// 002 wiring (T6.2) — instruction executor surfaces
		// =========================================================================

		// 7. ObsidianVaultFS — production VaultFS adapter for v0.1.
		const vault = new ObsidianVaultFS(this.app);

		// 8. Schema validator — validate function backed by ajv (ADR-1 v2).
		const validator = { validate };

		// 9. HookRunner with askCallback bridging absolutePath → vault-relative
		//    + size → HookDisclosureModal.present().
		const adapter = this.app.vault.adapter as unknown as VaultAdapterShape;
		const askCallback = async (absolutePath: string): Promise<
			"enable-always" | "enable-once" | "disable"
		> => {
			const vaultRelativePath = toVaultRelative(
				absolutePath,
				this.settings.hooksDir,
			);
			const stat = await adapter.stat(vaultRelativePath).catch(() => null);
			const fileSizeBytes = stat?.size ?? 0;
			const modal = new HookDisclosureModal(this.app, {
				vaultRelativePath,
				fileSizeBytes,
			});
			return await modal.present();
		};

		const hookLogger: HookLogger = {
			info: (msg) => {
				if (this.settings.debugLogging) console.debug(`[hashi/hook] ${msg}`);
			},
			warn: (msg) => {
				console.warn(`[hashi/hook] ${msg}`);
			},
			error: (msg) => {
				console.error(`[hashi/hook] ${msg}`);
			},
		};

		// Per header decision (7) — sync filesystem-backed loader. Obsidian
		// desktop's `FileSystemAdapter.getBasePath()` gives us the absolute
		// vault root (manifest is `isDesktopOnly: true`, so the call is safe);
		// we fall back to `""` for the unrealistic case where the API is
		// missing (older Obsidian builds), in which case the loader's
		// `readdirSync` will resolve a relative path against `process.cwd()`
		// and almost certainly return null — which is the safe failure mode.
		const vaultBasePath =
			typeof adapter.getBasePath === "function" ? adapter.getBasePath() : "";
		const hookLoader = new FsHookLoader(
			vaultBasePath,
			() => this.settings.hooksDir,
			// Debug-gated trace sink — silent unless the user enables
			// debugLogging. Hook resolution is cached per run (issue #52), so
			// this fires at most once per hook key per run, never per action.
			(msg) => {
				if (this.settings.debugLogging) console.debug(`[hashi:hooks] ${msg}`);
			},
		);

		// `import.meta.url` is empty in the CJS bundle (esbuild target=es2018,
		// format=cjs). Anchor at `__filename` (CJS global) — at runtime this
		// is the bundled main.js path; createRequire uses it as resolution
		// origin for `require()` calls into the hooks directory.
		 
		const cjsRequire = createRequire(__filename);
		const hookRunner = new HookRunner(this.app, hookLoader, hookLogger, {
			askCallback,
			// Getters: a changed Hooks setting applies to the next run (#266), and
			// "Always enable" is kept in the settings across restarts.
			policy: () => this.settings.hooksPolicy,
			approvals: settingsHookApprovals(this),
			requireFn: cjsRequire,
		});

		// 10. InstructionExecutor — singleton per plugin load.
		// Pass settings as a getter (review M4): the executor must always see
		// live values. persist() now mutates `this.settings` in place, so a
		// captured reference would also stay current — but the getter is kept as
		// the contract so any future reassignment can't silently freeze the
		// executor at load-time values.
		this.executor = new InstructionExecutor({
			vault,
			validator,
			hookRunner,
			settings: () => this.settings,
			// Actions may not touch the config folder, whatever the user named it.
			configDir: this.app.vault.configDir,
			clock: { now: () => new Date() },
			// The run-end notice and "already in progress". Sticky (timeout 0)
			// when the executor asks for it: a silent run with refusals has no
			// modal, so the notice stays until dismissed (spec 009 F6-AC1).
			notify: (msg, options) => {
				new Notice(msg, options?.sticky === true ? 0 : undefined);
			},
			// One-shot permanent-delete warning (Spec 002 F4 amendment, Kokoro
			// decision 2026-06-12). `getConfig("trashOption")` is an internal,
			// untyped Vault method — values: "system" (OS trash), "local"
			// (.trash folder), "none" (permanent delete). Guarded read so a
			// future API change degrades to "not permanent" rather than throwing.
			permanentDeleteWarning: {
				isPermanent: () => {
					const getConfig = (
						this.app.vault as { getConfig?: (key: string) => unknown }
					).getConfig;
					return getConfig?.call(this.app.vault, "trashOption") === "none";
				},
				hasWarned: () => this.settings.permanentDeleteWarningShown,
				markWarned: async () => {
					this.settings.permanentDeleteWarningShown = true;
					await this.saveSettings();
				},
				notify: (msg: string) => {
					// Sticky Notice (timeout 0 → stays until the user dismisses it).
					// This warning fires at most ONCE per install; a 5s auto-dismiss
					// is too easy to miss for a one-shot permanent-deletion heads-up,
					// so it persists until clicked away.
					new Notice(msg, 0);
				},
			},
		});

		// 11. Status bar 橋 indicator (color states only per ADR-6 v2).
		const teardownStatusBar = mountStatusBar(this, {
			onActiveModalFocus: () => {
				// Reveal-the-modal click: Obsidian re-focuses the open modal
				// when a fresh `Modal.open()` is invoked, but we don't keep a
				// modal reference here. The modal-glue subscription below owns
				// the active instance — the click is a best-effort no-op when
				// the modal is already open (Obsidian z-orders it on top).
				// PRD F10 only requires the click registers; it does not require
				// us to track the modal instance from the status bar callback.
			},
		});
		this.cleanups.push(teardownStatusBar);

		// 12. ExecutionModal glue — open a fresh modal on idle→preparing/previewing
		//     transition in confirm / auto-run mode. Silent mode never opens.
		let activeModal: ExecutionModal | null = null;
		let lastKind: import("./executor/state").RunState["kind"] = "idle";
		const unsubModalGlue = executionStore.subscribe((state) => {
			const prev = lastKind;
			lastKind = state.kind;
			// Open on the first non-idle transition.
			if (prev === "idle" && state.kind !== "idle" && activeModal === null) {
				// review round 2 / L47: every non-idle RunState branch
				// carries `mode` per state.ts. The "mode" in state guard
				// + "confirm" fallback was defensive against a kind that
				// no longer exists; TypeScript narrows state.mode safely
				// after the kind !== "idle" check.
				const mode = state.mode;
				if (mode === "silent") return;
				if (this.executor === null) return;
				const exec = this.executor;
				const app = this.app;
				const modal = new ExecutionModal(app, exec, {
					onExecute: () => exec.proceed(),
					onCancel: () => exec.cancel(),
					// User clicked Close on summary / validation-failed → drive the
					// idle transition (the executor no longer auto-idles in
					// confirm/auto-run modes; otherwise the modal would re-render
					// blank — empty-modal regression of 2026-04-30).
					onClose: () => {
						exec.state.set({ kind: "idle" });
						modal.close();
					},
					// User clicked View errors on the summary → open the run log
					// file in the active leaf AND close the modal so the log is
					// actually visible (the modal would otherwise overlay it).
					onViewErrors: (logFilePath: string | null) => {
						if (logFilePath !== null) {
							void app.workspace.openLinkText(logFilePath, "", false);
						}
						exec.state.set({ kind: "idle" });
						modal.close();
					},
					// User clicked "Open Instruction Fixer" on the summary → close the
					// modal so the newly revealed Fixer leaf isn't hidden behind it,
					// then hand off to `openFixerThenIdle` for the ordering (see its
					// doc comment — idle only after the opener settles).
					onOpenInstructionFixer: (sourcePath: string) => {
						modal.close();
						void openFixerThenIdle(
							(p) => openInstructionFixer(app, p),
							sourcePath,
							() => exec.state.set({ kind: "idle" }),
						);
					},
				});
				activeModal = modal;
				modal.open();
			}
			// Drop the reference once the run is done.
			if (state.kind === "idle" && activeModal !== null) {
				activeModal = null;
			}
		});
		this.cleanups.push(unsubModalGlue);

		// 13. 002 commands + file-menu (T6.1).
		// review round 2 / L46: settings is exposed via a getter that
		// reads `this.settings` live, so a user-changed tomoInboxFolder
		// / hooksPolicy reaches the command handlers without an
		// Obsidian restart. Pre-fix `settings: this.settings`
		// snapshotted the object at plugin-onload time. The ExecutorCmdDeps
		// shape declares `settings` so callers `executorCmdDeps.settings`
		// dispatches through the getter on every access.
		const getSettings = (): PluginSettings => this.settings;
		const executorCmdDeps = {
			executor: this.executor,
			vault,
			get settings(): PluginSettings {
				return getSettings();
			},
			// Inbox-scoped so the picker's list matches what the "run whole inbox"
			// batch entry would execute (resolveBatch is inbox-folder-scoped too).
			listInstructionsDocs: (): string[] => {
				const folder = this.settings.tomoInboxFolder;
				if (folder === "") return [];
				const prefix = folder.endsWith("/") ? folder : `${folder}/`;
				return this.app.vault
					.getFiles()
					.map((file) => file.path)
					.filter((path) => path.startsWith(prefix) && path.endsWith("_instructions.json"))
					.sort();
			},
			pickInstructionsDoc: (
				docs: string[],
				onPick: (invocation: Invocation) => void,
			): void => {
				new InstructionsDocPicker(this.app, docs, onPick).open();
			},
		} as const;
		registerExecutorCommands(this, executorCmdDeps);
		registerExecutorFileMenu(this, {
			executor: this.executor,
			get settings(): PluginSettings {
				return getSettings();
			},
			// Synchronous vault-index lookup: the menu is shown as soon as the
			// file-menu handlers return, so the decision cannot await (#195).
			fileExists: (path: string): boolean => this.app.vault.getAbstractFileByPath(path) instanceof TFile,
		});

		// =========================================================================
		// 004 wiring (T4.1) — Suggestions Editor
		// =========================================================================

		// 14. SuggestionsEditorView registration + open command. Reuses the
		//     `vault` constructed above (7.) — `ObsidianSuggestionsDoc` is the ONE
		//     wire-aware adapter (SDD ADR-S5); main.ts never touches
		//     `_suggestions.json` directly. A fresh adapter per leaf-open is
		//     correct: the adapter tracks its own `docPath` internally (SDD §9),
		//     so one instance per leaf keeps each leaf's "one active doc"
		//     independent of any other open Suggestions Editor leaf.
		this.registerView(
			VIEW_TYPE_SUGGESTIONS_EDITOR,
			(leaf: WorkspaceLeaf) =>
				new SuggestionsEditorView(leaf, {
					adapter: new ObsidianSuggestionsDoc(vault),
					getPickerScopes: () => ({
						templateFolder: this.settings.suggestionsTemplateFolder,
						locationFolders: this.settings.suggestionsLocationFolders,
						tagFilters: this.settings.suggestionsTagFilters,
						inboxFolder: this.settings.tomoInboxFolder,
					}),
				}),
		);

		// =========================================================================
		// 005 wiring (T3.2/T3.3) — Garden-Audit Editor suffix-dispatch (ADR-6)
		// =========================================================================
		//
		// 15. GardenAuditEditorView registration (T3.3 wiring; the real
		//     Phase-4 view). Reuses the same `vault` (7.) via
		//     `ObsidianGardenAuditDoc`, the ONE wire-aware adapter for
		//     `_garden-audit.json` (mirrors ObsidianSuggestionsDoc's role).
		this.registerView(
			VIEW_TYPE_GARDEN_AUDIT_EDITOR,
			(leaf: WorkspaceLeaf) =>
				new GardenAuditEditorView(leaf, {
					adapter: new ObsidianGardenAuditDoc(vault),
					vault,
				}),
		);

		// =========================================================================
		// 006 wiring (T3.1) — Instruction Fixer
		// =========================================================================
		//
		// 16. InstructionFixerView registration. Same shape as 15. above:
		//     `ObsidianInstructionSetDoc` is the ONE wire-aware adapter for
		//     `_instructions.json`, one instance per leaf-open (it tracks its own
		//     docPath, so each leaf's "one active doc" stays independent).
		//
		//     `resolveOutcomes` is bound HERE rather than inside the view so its
		//     `logFolder` dep reads the LIVE `tomoInboxFolder` setting on every
		//     call — a user changing it mid-session must not leave an open leaf
		//     parsing run logs out of the old folder. `getRunState` likewise
		//     closes over the module-level executionStore singleton so the view
		//     never imports it (SDD ADR-4: the resolver is pure w.r.t. its deps).
		//
		//     `card` (T3.2) renders each card's body — intent line, per-kind
		//     repair fields, note link. It is a stateless module-level renderer
		//     (every per-card input arrives through `FixerCardContext`), so one
		//     shared instance serves every leaf.
		//
		//     `rerun` (T3.3) is the SAME `InstructionExecutor` singleton the
		//     execute command drives (10. above), invoked with the same
		//     `single-file` invocation — SDD ADR-9: one executor, one atomic
		//     write path, no second writer racing the applied-flag flush. It is
		//     read off `this.executor` per call rather than captured, because
		//     `onunload` nulls it; and the existing ExecutionModal glue (12.)
		//     picks the run up off `executionStore` exactly as it does for a
		//     command-initiated run, so a Fixer re-run gets the same preview /
		//     progress / summary surface for free.
		//
		//     `decisions` (spec 009 T5.3) is what "Apply anyway" and "Drop" on a
		//     refused action need: the note read, the set file's two atomic
		//     writers, and `executeAction` on that same executor singleton
		//     (ADR-6: a silent single-action run, no second write path).
		this.registerView(
			VIEW_TYPE_INSTRUCTION_FIXER,
			(leaf: WorkspaceLeaf) =>
				new InstructionFixerView(leaf, {
					adapter: new ObsidianInstructionSetDoc(vault),
					resolveOutcomes: (set, docPath) =>
						resolveOutcomes(set, docPath, {
							vault,
							getRunState: () => executionStore.get(),
							logFolder: this.settings.tomoInboxFolder,
						}),
					card: actionCardRenderer,
					rerun: async (docPath: string) => {
						const executor = this.executor;
						if (executor === null) {
							throw new Error("Hashi is still loading — try again in a moment.");
						}
						await executor.execute({ kind: "single-file", sourcePath: docPath });
					},
					decisions: {
						readNote: (path) => vault.read(path),
						patchAction: (docPath, actionId, patch) =>
							markActionFields(vault, docPath, actionId, patch),
						executeAction: async (docPath, actionId, options) => {
							const executor = this.executor;
							if (executor === null) {
								return { kind: "failed", reason: "Hashi is still loading — try again in a moment." };
							}
							return executor.executeAction(docPath, actionId, options);
						},
						dropAction: (docPath, actionId) => markActionDropped(vault, docPath, actionId),
						docExists: (docPath) => vault.exists(docPath),
						runActive: () => this.executor?.busy ?? false,
					},
				}),
		);

		// Registers Hashi's `hover-link` source (T6.2 note navigation, PRD F9)
		// with Obsidian's Page Preview core plugin — without this, Page Preview
		// has no settings entry for Hashi and hovering a note link falls back to
		// the Mod-key-gated default instead of the always-on preview the
		// navigation contract wants (`defaultMod: false`).
		this.registerHoverLinkSource(HOVER_LINK_SOURCE, {
			display: "Tomo editor",
			defaultMod: false,
		});

		// The "Open Tomo editor" command (registered once, below) now
		// suffix-dispatches to EITHER editor.
		registerOpenTomoEditorCommand(this, {
			getActiveFilePath: () => this.app.workspace.getActiveFile()?.path ?? null,
			listSuggestionsDocs: () =>
				listSuggestionsDocs(this.app.vault.getFiles().map((file) => file.path)),
			listGardenAuditDocs: () =>
				listGardenAuditDocs(this.app.vault.getFiles().map((file) => file.path)),
			pickEditorDoc: (docs, onPick) =>
				new TomoEditorDocPicker(this.app, docs, onPick).open(),
			openSuggestionsEditor: (docPath: string) =>
				openSuggestionsEditor(this.app, docPath),
			openGardenAuditEditor: (docPath: string) =>
				openGardenAuditEditor(this.app, docPath),
		});

		// =========================================================================
		// 006 wiring (T4.1) — Instruction Fixer entry command (ADR-3)
		// =========================================================================
		//
		// 17. A DEDICATED command, separate from "Open Tomo editor" above and
		//     from "Execute instructions document" (13.) — ADR-3: this is what
		//     sidesteps the `_instructions.json` collision, since Execute
		//     already claims that suffix for a different verb (run vs.
		//     open-to-repair). Reuses `TomoEditorDocPicker` (15.'s import) for
		//     the no-active-doc fallback — it's already a content-agnostic
		//     "choose a Tomo run" picker, so no new picker class is needed here.
		registerOpenInstructionFixerCommand(this, {
			getActiveFilePath: () => this.app.workspace.getActiveFile()?.path ?? null,
			listInstructionsDocs: () =>
				listInstructionsDocs(this.app.vault.getFiles().map((file) => file.path)),
			pickInstructionsDoc: (docs, onPick) =>
				new TomoEditorDocPicker(this.app, docs, onPick).open(),
			openInstructionFixer: (docPath: string) => openInstructionFixer(this.app, docPath),
		});
	}

	override onunload(): void {
		// L10: reset the module-level executionStore singleton FIRST so a
		// reload of this plugin in the same Obsidian process doesn't re-fire
		// the modal subscription with a stale non-idle state and a null
		// executor. CJS module caching means executionStore survives plugin
		// disable/enable in the same session.
		executionStore.set({ kind: "idle" });

		// Drain 002 cleanups in LIFO order — see header decision (5).
		while (this.cleanups.length > 0) {
			const fn = this.cleanups.pop();
			if (fn !== undefined) {
				try {
					fn();
				} catch (err) {
					console.error("[hashi] cleanup threw during onunload:", err);
				}
			}
		}
		this.executor = null;

		if (this.statusBarIcon !== null) {
			this.statusBarIcon.unmount();
			this.statusBarIcon = null;
		}
		if (this.connection !== null) {
			// Per ADR-10 — best-effort dispose. Obsidian's `Plugin.onunload`
			// signature is `(): void` (no awaiting at the host), so we
			// fire-and-forget. `TomoConnection.dispose` is designed to never
			// throw and tears down internal state synchronously enough to
			// release the `loaded` flag below.
			void this.connection.dispose();
			this.connection = null;
		}
		// Detach any remaining chat leaves so a reload doesn't leave them
		// pointing at a disposed connection.
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_TOMO_CHAT);
		for (const leaf of leaves) leaf.detach();

		this.loaded = false;
	}
}

function toVaultRelative(absolutePath: string, hooksDir: string): string {
	// If the path already looks vault-relative (matches the hooksDir prefix),
	// return as-is. Otherwise strip everything up to and including the
	// hooksDir segment. This mirrors what HookDisclosureModal expects per
	// T5.3 deviations.
	if (absolutePath.startsWith(hooksDir)) return absolutePath;
	const idx = absolutePath.indexOf(`/${hooksDir}/`);
	if (idx >= 0) return absolutePath.slice(idx + 1);
	const lastSlash = absolutePath.lastIndexOf("/");
	return lastSlash === -1 ? absolutePath : absolutePath.slice(lastSlash + 1);
}
