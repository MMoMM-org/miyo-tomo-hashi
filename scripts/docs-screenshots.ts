// Ported from MMoMM-org/obsidian-manabi scripts/docs-screenshots.ts (MIT). Changes: a jiti shim (ADR-3);
// the run lives in test/obsidian-live/docShots.ts.
/**
 * `npm run docs:screenshots [-- --only <name>[,<name>…]]` (spec 008 T4.3, SDD ADR-9, PRD F6): regenerates
 * the 12 docs images in assets/ from a temporary Obsidian on the invented docs vault. Exit 1 when a shot
 * failed (its old image is kept, diagnosis in test/obsidian-live/output/<run>/docs-shots/failed/); exit 0
 * with the skip reason where Obsidian is not installed. See docs/live-testing.md.
 */
import { docsScreenshots } from "../test/obsidian-live/docShots";

docsScreenshots(process.argv.slice(2)).then(
	(code) => {
		process.exitCode = code;
	},
	(error: unknown) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	},
);
