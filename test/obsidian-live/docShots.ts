// Ported from MMoMM-org/obsidian-manabi test/live/docShots.ts and scripts/docs-screenshots.ts (MIT).
// Changes: only the live stage and the run wiring are here (the logic is in docShotsPlan.ts); launch via
// Hashi's harness on the docs demo vault, relaunch for a shot's data.json settings, the settings window's
// own viewport pinned too, frozen page clock, images into assets/, report into <run output>/docs-shots.
/**
 * The docs screenshot run (spec 008 T4.3, SDD ADR-9, PRD F6): `npm run docs:screenshots [-- --only a,b]`.
 *
 * Why this file exists: it is the glue between the pure runner (docShotsPlan.ts), the scenes
 * (docScenes.ts) and a real temporary Obsidian (harness.ts): one launch on the docs vault, the main
 * window pinned to 1200 × 800 @1x, the light theme and the clean state for every capture, and a
 * relaunch when a shot needs other launch settings (hooks "ask"). Where Obsidian is unavailable it
 * prints the skip reason and exits 0. Unit tests never import this file (it imports the harness).
 */
import path from "node:path";
import { CleanupStack } from "./cleanups";
import { REPO_ROOT } from "./config";
import { DOC_SHOTS, assertDocShotRegistry, mouseAway, resetDocWindow, type DocContext } from "./docScenes";
import { DOCS_BRIDGE_PORT, docsSettings, docsVault } from "./docsVault";
import {
	DOC_SHOT_NAMES,
	DOC_WINDOW,
	docShotsMain,
	firstSettings,
	freezeClockSnippet,
	restoreClockSnippet,
	runDocShots,
	settingsKey,
	type DocRun,
	type RegionRect,
	type ShotStage,
} from "./docShotsPlan";
import { DATA_JSON } from "./fixtures";
import { launch, liveConfig, type LiveSession } from "./harness";
import { cleanStateSnippet, undoCleanStateSnippet } from "./page";
import { ensureTheme } from "./theme";
import type { CdpClient } from "./types";
import { sleep } from "./wait";
import { clearViewport, setViewport, sizeWindow } from "./window";

/** Settle time after the clean state, and after the reset before the scene. */
const SETTLE_MS = 400;

export const IMAGES_DIR = path.join(REPO_ROOT, "assets");

/** Two animation frames in the window of `client`: the clean state and the layout are painted. */
async function painted(client: CdpClient): Promise<void> {
	await client.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
}

/** The main window at 1200 × 800 @1x: sized where the screen allows, the viewport pinned in any case. */
async function pinMainWindow(s: LiveSession): Promise<void> {
	await sizeWindow(s.driver.main, DOC_WINDOW).catch(() => undefined);
	await setViewport(s.driver.main, DOC_WINDOW);
}

/** The live stage over one session; `prepare` relaunches it when a shot's settings differ. */
function liveStage(s: LiveSession, ports: { bridge: number }, startKey: string): ShotStage<DocContext> {
	const cleanups = new CleanupStack();
	let currentKey = startKey;
	const ctx: DocContext = {
		get d() {
			return s.driver;
		},
		ports,
		onCleanup: (fn) => cleanups.add(fn),
	};
	return {
		ctx,
		cleanups,
		prepare: async (shot) => {
			const key = settingsKey(shot);
			if (key === currentKey) return;
			await s.restart((v) => v.write(DATA_JSON, JSON.stringify(docsSettings(ports, shot.settings ?? {}), null, "\t")));
			currentKey = key;
			await pinMainWindow(s);
		},
		reset: async () => {
			await resetDocWindow(s.driver);
			await mouseAway(s.driver);
			await sleep(SETTLE_MS);
		},
		freezeClock: async (iso) => {
			await s.driver.eval(freezeClockSnippet(iso));
		},
		restoreClock: async () => {
			await s.driver.eval(restoreClockSnippet());
		},
		diagnose: () => s.driver.diagnose(),
		windows: () => s.driver.evidenceShots(),
		openFrame: async ({ hideStatusBar }) => {
			const d = s.driver;
			const settings = await d.lookup.settings();
			const undo = async () => {
				await d.eval(undoCleanStateSnippet()).catch(() => undefined);
				if (settings !== null) await clearViewport(settings).catch(() => undefined);
			};
			try {
				await setViewport(d.main, DOC_WINDOW);
				if (settings !== null) await setViewport(settings, DOC_WINDOW);
				await ensureTheme(d.main, "light");
				await d.eval(cleanStateSnippet({ hideStatusBar }));
				await sleep(SETTLE_MS);
				await painted(d.main);
				if (settings !== null) await painted(settings);
			} catch (e) {
				await undo();
				throw e;
			}
			const clientOf = async (at: RegionRect): Promise<CdpClient> => {
				if (at.mainDocument) return d.main;
				const own = await d.lookup.settings();
				if (own === null) throw new Error("the region is in the settings window, but it has no CDP target");
				return own;
			};
			return {
				measure: (region) => d.eval<RegionRect | null>(region.snippet),
				shoot: async (at) => (await clientOf(at)).screenshot(at.rect),
				settle: async () => {
					await mouseAway(d);
					await ensureTheme(d.main, "light");
					await painted(d.main);
				},
				close: undo,
			};
		},
	};
}

/** Launches Obsidian on the docs vault and takes the shots (`only`: those names). */
async function takeDocShots(only: readonly string[] | null): Promise<DocRun> {
	assertDocShotRegistry();
	// Fixed, not freePort(): a random port would change the settings screenshot on every run.
	const ports = { bridge: DOCS_BRIDGE_PORT };
	const start = firstSettings(DOC_SHOTS, only);
	const session = await launch({ label: "docs", files: docsVault(ports, start) });
	try {
		await pinMainWindow(session);
		const report = path.join(session.outputDir, "docs-shots");
		console.log(`[docs:screenshots] Obsidian ${session.appVersion}, ${only?.length ?? DOC_SHOTS.length} shot(s) into ${path.relative(REPO_ROOT, IMAGES_DIR)}`);
		const run = await runDocShots(liveStage(session, ports, settingsKey({ settings: start })), DOC_SHOTS, {
			images: IMAGES_DIR,
			report,
			obsidian: session.appVersion,
			log: (line) => console.log(line),
			only,
		});
		console.log(`[docs:screenshots] report: ${path.relative(REPO_ROOT, path.join(report, "report.json"))}`);
		return run;
	} finally {
		await session.close();
	}
}

/** Entry point of scripts/docs-screenshots.ts; resolves the exit code. */
export function docsScreenshots(argv: readonly string[]): Promise<number> {
	return docShotsMain(argv, {
		names: DOC_SHOT_NAMES,
		available: liveConfig.available,
		...(liveConfig.skipReason === undefined ? {} : { skipReason: liveConfig.skipReason }),
		run: takeDocShots,
		log: (line) => console.log(line),
	});
}
