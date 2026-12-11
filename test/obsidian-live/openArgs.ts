// Ported from MMoMM-org/obsidian-manabi test/live/openArgs.ts (MIT). Changes: Hashi's vaults (seeded /
// --empty / --docs instead of --demo), the vault file maps and a testable main (exit code, skip reason)
// here instead of in openSession.ts.
/**
 * Options and entry logic of `npm run obsidian:open` (spec 008 T4.4, SDD ADR-10, PRD F10).
 *
 * Why this file exists: openSession.ts imports the harness, which unit tests may not import. What the
 * command decides — which vault, keep or clean up, usage on a bad flag, exit 0 with the skip reason
 * where Obsidian is unavailable — lives here and is unit-tested (test/unit/obsidian-live/openArgs.test.ts).
 * This file must not import harness.ts or anything that imports `obsidian`.
 */
import { DOCS_BRIDGE_PORT, docsVault } from "./docsVault";
import { DATA_JSON, buildVault, hashiData, type VaultFiles } from "./fixtures";

/** Which vault the instance opens: the standard seed, Hashi only (no notes), or the docs demo vault. */
export type OpenVault = "seeded" | "empty" | "docs";

export interface OpenOptions {
	vault: OpenVault;
	/** `--keep`: leave the temp vault and profile on disk afterwards (their paths are printed). */
	keep: boolean;
	help: boolean;
}

export const OPEN_USAGE = `Usage: npm run obsidian:open -- [--empty | --docs] [--keep]
  Opens a throw-away Obsidian (temp profile) with the built Hashi plugin on the standard seeded vault.
  --empty  a vault with Hashi and its settings only, no notes
  --docs   the docs demo vault (the one docs:screenshots uses)
  --keep   keep the temp vault and profile afterwards and print their paths
Run npm run build first. Quitting Obsidian or Ctrl-C ends it and cleans up.`;

export function parseOpenArgs(argv: readonly string[]): OpenOptions {
	let empty = false;
	let docs = false;
	const options: OpenOptions = { vault: "seeded", keep: false, help: false };
	for (const arg of argv) {
		if (arg === "--") continue;
		else if (arg === "--empty") empty = true;
		else if (arg === "--docs") docs = true;
		else if (arg === "--keep") options.keep = true;
		else if (arg === "--help" || arg === "-h") options.help = true;
		else throw new Error(`Unknown option ${arg}\n${OPEN_USAGE}`);
	}
	if (empty && docs) throw new Error(`--empty and --docs exclude each other\n${OPEN_USAGE}`);
	if (empty) options.vault = "empty";
	if (docs) options.vault = "docs";
	return options;
}

/**
 * The bridge port the vault is seeded with: the docs vault uses the fixed DOCS_BRIDGE_PORT (like
 * docs:screenshots, so the settings screen looks the same); the others use a free port.
 */
export function openBridgePort(vault: OpenVault, freeBridgePort: number): number {
	return vault === "docs" ? DOCS_BRIDGE_PORT : freeBridgePort;
}

/** The temp vault's file map (the plugin itself is copied in by createTempVault). */
export function openVaultFiles(vault: OpenVault, ports: { bridge: number }): VaultFiles {
	if (vault === "docs") return docsVault(ports);
	if (vault === "seeded") return buildVault("standard", ports);
	// Standard settings (no chosenInstanceName, a free bridge port): Hashi loads without Docker contact.
	return { [DATA_JSON]: JSON.stringify(hashiData("standard", ports), null, "\t") };
}

/**
 * The launch's `keep` override: `--keep` forces it; without the flag there is no override, so
 * HASHI_OBSIDIAN_KEEP=1 still applies (passing `false` would override the env var).
 */
export function launchKeep(options: OpenOptions): true | undefined {
	return options.keep ? true : undefined;
}

const VAULT_LABELS: Record<OpenVault, string> = {
	seeded: "the standard seeded vault",
	empty: "an empty vault (Hashi only)",
	docs: "the docs demo vault",
};

/** What the launched session tells the user; `keep` is the session's effective keep (flag or env). */
export interface OpenedSession {
	appVersion: string;
	vaultDir: string;
	profileDir: string;
	logFile: string;
	keep: boolean;
}

/** Lines printed once Obsidian is up: the temp vault and profile (also after Ctrl-C with keep) and the log. */
export function openBanner(vault: OpenVault, session: OpenedSession): string[] {
	const afterwards = session.keep ? " (kept afterwards)" : " (removed afterwards)";
	return [
		`[obsidian:open] Obsidian ${session.appVersion} with ${VAULT_LABELS[vault]}`,
		`[obsidian:open] vault: ${session.vaultDir}${afterwards}`,
		`[obsidian:open] profile: ${session.profileDir}${afterwards}`,
		`[obsidian:open] Obsidian log: ${session.logFile}`,
		"[obsidian:open] Quit Obsidian (Cmd-Q) or press Ctrl-C to end and clean up.",
	];
}

export interface OpenMainDeps {
	available: boolean;
	skipReason?: string;
	/** Launches, waits until Obsidian exits, cleans up (openSession.ts). */
	run: (options: OpenOptions) => Promise<void>;
	log: (line: string) => void;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Entry of scripts/obsidian-open.ts; resolves the exit code. Arguments are checked before availability. */
export async function openMain(argv: readonly string[], deps: OpenMainDeps): Promise<number> {
	try {
		const options = parseOpenArgs(argv);
		if (options.help) {
			deps.log(OPEN_USAGE);
			return 0;
		}
		if (!deps.available) {
			deps.log(`[obsidian:open] ${deps.skipReason ?? "Live Obsidian is unavailable."}`);
			deps.log("[obsidian:open] Nothing opened (exit 0).");
			return 0;
		}
		await deps.run(options);
		return 0;
	} catch (error) {
		deps.log(`[obsidian:open] ${message(error)}`);
		return 1;
	}
}
