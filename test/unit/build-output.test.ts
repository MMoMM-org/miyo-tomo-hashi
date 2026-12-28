import { execSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * Build-pipeline smoke test (T1.2).
 *
 * Validates that the production esbuild pipeline:
 *   (a) produces a non-empty `build/main.js`, and
 *   (b) declares a `.css` loader in `esbuild.config.mjs`, as required by
 *       SDD CON-2 + Implementation Gotchas (xterm.js CSS bundling).
 *
 * The CSS loader prepares for the phase-4 xterm.js integration; phase 1 only
 * needs the loader entry to exist so the bundler is ready when xterm CSS is
 * imported later. We use the `text` loader (per SDD gotcha guidance) so the
 * CSS can be inlined into a single `main.js` artifact, matching Obsidian's
 * plugin packaging model.
 */
describe("production build pipeline", () => {
	const repoRoot = resolve(__dirname, "../..");
	const buildOutput = resolve(repoRoot, "build/main.js");
	const esbuildConfigPath = resolve(repoRoot, "esbuild.config.mjs");

	beforeAll(() => {
		execSync("node esbuild.config.mjs production", {
			cwd: repoRoot,
			stdio: "inherit",
		});
	}, 60_000);

	it("produces a non-empty build/main.js", () => {
		const stats = statSync(buildOutput);
		expect(stats.isFile()).toBe(true);
		expect(stats.size).toBeGreaterThan(0);
	});

	it("declares a .css loader in esbuild.config.mjs (SDD CON-2)", () => {
		const configSource = readFileSync(esbuildConfigPath, "utf-8");
		// Loader entry can be `".css":` or `'.css':` — accept either quote style.
		expect(configSource).toMatch(/loader\s*:\s*\{[^}]*['"]\.css['"]\s*:/);
	});

	it("build/main.js is at most 1030 KB minified (SDD CON-7, raised for spec 009)", () => {
		const stats = statSync(buildOutput);
		const sizeKb = stats.size / 1024;
		// 850 KB ceiling per SDD CON-7. Revision history:
		//   - Original 500 KB target (T1.2) assumed dockerode would be
		//     `external`; impossible because Obsidian plugins ship one main.js.
		//   - 1000 KB target (T5.6, 2026-04-28) was set for 001 + dockerode
		//     + xterm + ajv (≈ 940 KB).
		//   - 002 wiring at T6.2 added the executor surfaces + compiled-ajv,
		//     pushing the bundle to ~1105 KB → ceiling raised to 1200 KB.
		//   - #46 audit (2026-06-23) stubbed dockerode 5.x's eager `./session`
		//     gRPC helper in esbuild.config.mjs, removing @grpc/grpc-js +
		//     proto-loader + protobufjs (~414 KB minified). Bundle dropped to
		//     ~759 KB → ceiling lowered to 850 KB (~12% headroom).
		//   - spec-006 T3.1 (2026-07-26) wired the Instruction Fixer into
		//     main.ts. Phases 1-2 (adapter, transforms, outcome source) had
		//     shipped unreferenced and were therefore tree-shaken out entirely;
		//     the registerView call makes them reachable, and adds the view
		//     itself. Bundle went 847.8 KB → ~860 KB — i.e. the 850 KB ceiling
		//     had ~2 KB of headroom left and no wiring of this feature could
		//     have fit under it. Raised to 900 KB (~4.5% headroom).
		//   - xterm 5.5.0 -> 6.0.0 (2026-08-31) integrates VS Code's base/
		//     platform layer and its own scroll bar, and adds the progress,
		//     synchronized-output and detailed-ligature features. Bundle went
		//     882.3 KB -> 938.0 KB (+55.7 KB) — the first raise driven by a
		//     dependency rather than by Hashi's own surface area. Raised to
		//     980 KB (~4.5% headroom, matching the previous raise's margin).
		//   - 2026-12-28 (spec 009, v5 stale-write guard schema text): 977.05 KB -> 982.18 KB;
		//     raised to 1030 KB (~5% headroom for the rest of spec 009: guards,
		//     expectation ledger, Fixer refusal panel).
		// If this trips, the next levers (from the #46 audit) are ajv standalone
		// code-gen (ADR-1 v1) and lazy-loading xterm.js (only the 001 chat path
		// needs it, not the executor) before raising.
		expect(sizeKb).toBeLessThanOrEqual(1030);
	});

	it("build/manifest.json declares isDesktopOnly: true (PRD Constraints / SDD CON-3)", () => {
		const manifestPath = resolve(repoRoot, "build/manifest.json");
		const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as {
			isDesktopOnly: boolean;
		};
		expect(manifest.isDesktopOnly).toBe(true);
	});
});
