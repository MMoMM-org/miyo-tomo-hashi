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
import { launchKeep, openBanner, openBridgePort, openMain, openVaultFiles, type OpenOptions } from "./openArgs";
import { freePort } from "./standins";

async function openForInspection(options: OpenOptions): Promise<void> {
	const ports = { bridge: openBridgePort(options.vault, await freePort()) };
	const keep = launchKeep(options);
	const session = await launch({ label: "open", files: openVaultFiles(options.vault, ports), ...(keep === undefined ? {} : { keep }) });
	for (const line of openBanner(options.vault, session)) console.log(line);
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
