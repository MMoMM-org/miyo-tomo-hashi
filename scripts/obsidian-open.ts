// Ported from MMoMM-org/obsidian-manabi scripts/live-open.ts (MIT). Changes: a jiti shim (ADR-3); exit code
// from test/obsidian-live/openSession.ts.
/**
 * `npm run obsidian:open [-- --empty|--docs|--keep]` (spec 008 T4.4, SDD ADR-10, PRD F10): a throw-away
 * Obsidian with the built Hashi plugin, open until you quit it, then cleaned up (unless --keep). Exit 0
 * with the skip reason where Obsidian is not installed; exit 1 with the usage on a bad flag.
 */
import { obsidianOpen } from "../test/obsidian-live/openSession";

obsidianOpen(process.argv.slice(2)).then(
	(code) => {
		process.exitCode = code;
	},
	(error: unknown) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	},
);
