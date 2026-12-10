// Ported from MMoMM-org/obsidian-manabi test/live/openSession.ts (MIT). Changes: Hashi's harness `launch`
// (temp vault built from openArgs' file map, keep passed per launch), --docs instead of --demo, the
// argument and skip handling in openArgs.ts' testable `openMain`.
/**
 * `npm run obsidian:open [-- --empty|--docs|--keep]` (spec 008 T4.4, SDD ADR-10, PRD F10).
 *
 * Why this file exists: the maintainer inspects Hashi by hand in a throw-away Obsidian launched exactly
 * like the live checks (temp profile, trusted temp vault, the built plugin, version gate). It stays open
 * until Obsidian is quit; then Obsidian's temp vault and profile are removed unless `--keep`. Ctrl-C is
 * handled by the harness's emergency cleanup (kills Obsidian, removes the temp dirs unless kept). Unit
 * tests never import this file (it imports the harness); its logic is in openArgs.ts.
 */
import { launch, liveConfig } from "./harness";
import { openMain, openVaultFiles, type OpenOptions, type OpenVault } from "./openArgs";
import { freePort } from "./standins";

const LABELS: Record<OpenVault, string> = {
	seeded: "the standard seeded vault",
	empty: "an empty vault (Hashi only)",
	docs: "the docs demo vault",
};

async function openForInspection(options: OpenOptions): Promise<void> {
	const ports = { bridge: await freePort() };
	const session = await launch({ label: "open", files: openVaultFiles(options.vault, ports), keep: options.keep });
	console.log(`[obsidian:open] Obsidian ${session.appVersion} with ${LABELS[options.vault]}`);
	console.log(`[obsidian:open] vault: ${session.vaultDir}${options.keep ? " (kept afterwards)" : " (removed afterwards)"}`);
	console.log(`[obsidian:open] Obsidian log: ${session.logFile}`);
	console.log("[obsidian:open] Quit Obsidian (Cmd-Q) or press Ctrl-C to end and clean up.");
	await session.exited;
	console.log("[obsidian:open] Obsidian quit; cleaning up.");
	// With keep, close() prints the kept vault and profile paths.
	await session.close();
}

/** Entry point of scripts/obsidian-open.ts; resolves the exit code. */
export function obsidianOpen(argv: readonly string[]): Promise<number> {
	return openMain(argv, {
		available: liveConfig.available,
		...(liveConfig.skipReason === undefined ? {} : { skipReason: liveConfig.skipReason }),
		run: openForInspection,
		log: (line) => console.log(line),
	});
}
