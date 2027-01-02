/**
 * Plugin-wide settings persisted via Obsidian's `loadData`/`saveData`.
 *
 * Spec: docs/XDD/specs/001-session-view — SDD "Application Data Models";
 *       docs/XDD/specs/002-instruction-executor — SDD "Plugin Settings".
 */

import type { ExecutionMode } from "../executor/state";

/**
 * Permitted xterm font-size multipliers for the chat-view "magnify" control.
 * Discrete to keep the UI a fixed-arity selector and avoid the rounding /
 * fit-loop instability of a continuous slider against xterm's cell grid.
 */
export const ZOOM_LEVELS = [0.5, 1, 1.5] as const;
export type ZoomLevel = (typeof ZOOM_LEVELS)[number];

/**
 * Default `miyo.component` Docker label value. Historically the only value
 * Hashi connected to (Tomo containers); now the fallback for a blank
 * `containerComponent` setting. Lives here so it is a leaf-module constant
 * shared by `DEFAULT_SETTINGS`, container discovery, and the settings UI
 * without any of them importing the docker runtime.
 */
export const DEFAULT_COMPONENT = "tomo";

export interface PluginSettings {
	// --- meta ---

	/**
	 * Schema version for the persisted settings shape (review L3). Bump on
	 * any rename / type change so loadSettings can run a migration block
	 * before merging defaults. Optional in storage so upgrades from v0.0.x
	 * (no field) read as version 1 by default; loadSettings normalizes.
	 */
	settings_version?: number;

	// --- 001 fields ---

	/**
	 * Tomo instance name (from the `miyo.tomo.instance-name` Docker label,
	 * set by begin-tomo.sh per Tomo install). Stable across container
	 * stop+start, unlike the container ID — that's why we persist by name.
	 * `null` if the user has never successfully connected, or if the chosen
	 * instance had no name label (rare; production Tomo always sets it).
	 */
	chosenInstanceName: string | null;
	/**
	 * Value matched against the `miyo.component` Docker label when discovering
	 * connectable containers. The instance picker only lists containers labelled
	 * `miyo.component=<containerComponent>`. Defaults to `"tomo"` (the original
	 * Tomo-only behaviour); set to e.g. `"stories"` to connect Hashi chat to a
	 * different, non-Tomo container fleet instead. Empty/blank falls back to
	 * `"tomo"` at discovery time.
	 */
	containerComponent: string;
	/**
	 * Font-size multiplier for the chat view's xterm. Persisted so the user
	 * doesn't re-pick on every reload.
	 */
	zoomLevel: ZoomLevel;

	// --- 002 fields (NEW — instruction executor) ---

	/**
	 * Vault-relative path to the Tomo inbox folder watched for
	 * `_instructions.json` files. Empty string until configured by the user.
	 * Spec: docs/XDD/specs/002-instruction-executor — PRD F1, SDD "Plugin Settings".
	 */
	tomoInboxFolder: string;
	/**
	 * Controls how the executor presents a run to the user.
	 * - "confirm": preview modal, user must approve before execution.
	 * - "auto-run": preview shown then auto-proceeds after brief delay.
	 * - "silent": executes immediately with no modal.
	 * Spec: PRD F11.
	 */
	executionMode: ExecutionMode;
	/**
	 * Whether run logs are retained after every run or only after a failed run.
	 * Spec: PRD F11.
	 */
	runLogRetention: "always" | "only-after-failed";
	/**
	 * Vault-relative path to the directory scanned for user-authored hook
	 * scripts (before-X / after-X .js files). Spec: PRD F8, F11.
	 */
	hooksDir: string;
	/**
	 * Policy for executing hook scripts.
	 * - "enabled": run all hooks unconditionally.
	 * - "disabled": kill-switch — no hooks run (equivalent to disableAllHooks).
	 * - "ask": prompt the user for each hook file; "Always enable" is kept in
	 *   `hookApprovals` until the file changes, "Disable" for the session.
	 * Spec: PRD F8, F11. Note: no separate `disableAllHooks` field — "disabled"
	 * IS the kill-switch per SDD decision recorded in plan/README.md.
	 */
	hooksPolicy: "enabled" | "disabled" | "ask";
	/**
	 * Hooks approved with "Always enable" in the disclosure dialog, by hook key
	 * (e.g. `before-link_to_moc`), with the size and modification time of the
	 * approved file: a changed file is asked about again. Issue #266.
	 */
	hookApprovals: Partial<Record<string, { size: number; mtimeMs: number }>>;
	/**
	 * When true, verbose executor logging is written to the developer console.
	 * Spec: PRD F11.
	 */
	debugLogging: boolean;
	/**
	 * One-shot flag: set once the permanent-delete warning has been shown, so
	 * it never repeats. Surfaced when a run contains `delete_source` actions and
	 * the user's Obsidian "Deleted files" preference is "Permanently delete".
	 * Spec: docs/XDD/specs/002-instruction-executor — F4 trash-semantics
	 * amendment (Kokoro decision 2026-06-12).
	 */
	permanentDeleteWarningShown: boolean;
	/**
	 * Opt-in cleanup after a fully successful apply (default off). When on,
	 * every instruction set whose actions all ended applied has `tomo.state`
	 * flipped to `applied`, then its `tomo.sources[]` and the instructions doc
	 * (`.md` + `.json`) trashed. Spec: Kokoro ADR-018 §4 (amended 2026-10-11),
	 * miyo-tomo-hashi#146.
	 */
	cleanupAfterFullApply: boolean;

	// --- 003 fields (NEW — ide-bridge) ---

	/**
	 * Whether the IDE bridge WebSocket server is active. Persisted so the user's
	 * preference survives plugin reload. Spec: docs/XDD/specs/003-ide-bridge — SDD lines 300-308.
	 */
	ideBridgeEnabled: boolean;
	/**
	 * Port the IDE bridge WebSocket server listens on.
	 * Spec: docs/XDD/specs/003-ide-bridge — SDD lines 300-308.
	 */
	ideBridgePort: number;
	/**
	 * Bearer token used to authenticate IDE clients.
	 * Empty string until first enable; format: `hashi_<UUID>`.
	 * Spec: docs/XDD/specs/003-ide-bridge — SDD lines 300-308.
	 */
	ideBridgeAuthToken: string;

	// --- 004 fields (NEW — suggestions editor picker scopes) ---

	/**
	 * Single folder the Suggestions Editor's template picker is limited to.
	 * Empty string ⇒ no limit (the picker keeps its `Templates/`-then-all
	 * fallback). Spec: docs/XDD/specs/004-suggestions-editor — owner pre-live
	 * refinement (limit the template picker to one directory).
	 */
	suggestionsTemplateFolder: string;
	/**
	 * Folders the Suggestions Editor's location picker is limited to (a folder
	 * and its descendants each count). Empty array ⇒ no limit (all folders).
	 */
	suggestionsLocationFolders: string[];
	/**
	 * Tag prefixes the Suggestions Editor's tag picker is limited to (namespace
	 * match, e.g. `topic/` keeps `topic/people`). Empty array ⇒ no limit.
	 */
	suggestionsTagFilters: string[];
}

export const DEFAULT_SETTINGS: PluginSettings = {
	settings_version: 3,
	// 001 defaults
	chosenInstanceName: null,
	containerComponent: DEFAULT_COMPONENT,
	zoomLevel: 1,
	// 002 defaults
	tomoInboxFolder: "",
	executionMode: "confirm",
	runLogRetention: "always",
	hooksDir: ".tomo-hashi/hooks",
	hooksPolicy: "ask",
	hookApprovals: {},
	debugLogging: false,
	permanentDeleteWarningShown: false,
	cleanupAfterFullApply: false,
	// 003 defaults
	ideBridgeEnabled: false,
	ideBridgePort: 23027,
	ideBridgeAuthToken: "",
	// 004 defaults
	suggestionsTemplateFolder: "",
	suggestionsLocationFolders: [],
	suggestionsTagFilters: [],
};
