// Ported from MMoMM-org/obsidian-manabi test/live/theme.ts and the ensureTheme/verifiedShot parts of
// test/live/capture.ts (MIT). Changes: DOM verdict over page.ts's per-document theme probe (body class)
// instead of a background colour, a theme-API fallback chain, verifiedShot reports a wrong capture
// (PRD F5 AC2 "retried and otherwise reported") instead of throwing, 1 take + 3 retakes.
/**
 * Theme switching and verification of the live harness (spec 008, SDD component `theme`).
 *
 * Why this file exists: rows 2.1/2.2 and the review shots need Obsidian in a
 * given theme. `app.changeTheme` applies asynchronously and a late switch back
 * can land after a check started, so the harness waits until every reachable
 * document shows the theme on two probes in a row, and a screenshot is only
 * kept once its pixels (png.ts brightness) show the theme too.
 */
import { themeProbeSnippet } from "./page";
import { decodePng, imageThemeMismatch, meanBrightness, type Theme } from "./png";
import type { CdpClient } from "./types";
import { sleep } from "./wait";

export type { Theme };

/**
 * Switches Obsidian's base theme; returns the API used, null when none exists.
 * `app.changeTheme` takes Obsidian's ids: "obsidian" (dark) / "moonstone" (light).
 * Fallback: `app.setTheme` (older builds). `theme` is a closed union — embedded as JSON anyway.
 */
export function applyThemeSnippet(theme: Theme): string {
	const id = JSON.stringify(theme === "dark" ? "obsidian" : "moonstone");
	return `(() => {
		const a = typeof app !== "undefined" ? app : null;
		if (a && typeof a.changeTheme === "function") { a.changeTheme(${id}); return "app.changeTheme"; }
		if (a && typeof a.setTheme === "function") { a.setTheme(${id}); return "app.setTheme"; }
		return null;
	})()`;
}

/** One entry of page.ts `themeProbeSnippet`. */
export interface DocumentTheme {
	mainDocument: boolean;
	theme: "light" | "dark" | "";
}

/** Why the documents do not all show `theme`, or null when they do. */
export function domThemeMismatch(docs: readonly DocumentTheme[], theme: Theme): string | null {
	if (docs.length === 0) return `no document reached to read the theme from, want ${theme}`;
	const wrong = docs.find((d) => d.theme !== theme);
	if (wrong === undefined) return null;
	const where = wrong.mainDocument ? "main window" : "settings/other window";
	return `${where} shows ${wrong.theme === "" ? "no theme class" : wrong.theme}, want ${theme}`;
}

export const THEME_WAIT = { timeoutMs: 3_000, intervalMs: 150, stableProbes: 2 } as const;

export interface ThemeWait {
	/** Matching probes in a row. */
	streak: number;
	matchedOnce: boolean;
	reapplied: boolean;
}

export type ThemeAction = "done" | "wait" | "reapply" | "fail";

/**
 * One step of the theme wait after a probe at `elapsedMs`: done after
 * enough matches in a row; one re-apply when the theme flipped back after
 * matching, or never matched by half the budget; fail when the budget is spent.
 */
export function nextThemeStep(state: ThemeWait, matched: boolean, elapsedMs: number): { action: ThemeAction; state: ThemeWait } {
	if (matched) {
		const next = { ...state, streak: state.streak + 1, matchedOnce: true };
		return { action: next.streak >= THEME_WAIT.stableProbes ? "done" : elapsedMs >= THEME_WAIT.timeoutMs ? "fail" : "wait", state: next };
	}
	const next = { ...state, streak: 0 };
	if (elapsedMs >= THEME_WAIT.timeoutMs) return { action: "fail", state: next };
	if (!state.reapplied && (state.matchedOnce || elapsedMs >= THEME_WAIT.timeoutMs / 2)) return { action: "reapply", state: { ...next, reapplied: true } };
	return { action: "wait", state: next };
}

/**
 * Switches to `theme` (evaluated in the main target, whose snippets reach the
 * settings window too) and waits until every document shows it, stable over two
 * probes; re-applies once. Returns the API used; throws with the last probe.
 */
export async function ensureTheme(main: CdpClient, theme: Theme): Promise<string> {
	const via = await main.evaluate<string | null>(applyThemeSnippet(theme));
	if (via === null) throw new Error(`No theme API (app.changeTheme / app.setTheme) to switch to ${theme}`);
	const started = Date.now();
	let state: ThemeWait = { streak: 0, matchedOnce: false, reapplied: false };
	for (;;) {
		const docs = await main.evaluate<DocumentTheme[]>(themeProbeSnippet());
		const mismatch = domThemeMismatch(docs, theme);
		const step = nextThemeStep(state, mismatch === null, Date.now() - started);
		state = step.state;
		if (step.action === "done") return via;
		if (step.action === "fail") {
			throw new Error(`Obsidian did not settle on the ${theme} theme within ${THEME_WAIT.timeoutMs} ms (${mismatch ?? "it flipped between probes"}). Last probe: ${JSON.stringify(docs)}`);
		}
		if (step.action === "reapply") await main.evaluate(applyThemeSnippet(theme));
		await sleep(THEME_WAIT.intervalMs);
	}
}

/** The theme a review shot is labelled with: "unknown" when the DOM probe found none (rejected, never guessed). */
export type ShotTheme = Theme | "unknown";

/** Retakes after a first wrong-theme capture before it is reported (PRD F5 AC2). */
export const SHOT_RETAKES = 3;

export interface ShotSteps {
	/** Brings the window to the theme and a painted frame (every attempt). */
	prepare(): Promise<void>;
	take(): Promise<Buffer>;
	/** Before a retake: let a late frame land. */
	retry(): Promise<void>;
}

export type VerifiedShot =
	| { ok: true; png: Buffer; brightness: number; attempt: number }
	/** Every take was wrong (or failed); `reasons` has one entry per take. Nothing may be saved. */
	| { ok: false; attempts: number; reasons: string[] };

/**
 * Takes a screenshot whose pixels show `theme` (mean brightness, png.ts):
 * prepare, take, check; on a wrong, undecodable or failed capture wait and
 * retake, up to `retakes` times, then report every reason instead of throwing.
 */
export async function verifiedShot(theme: ShotTheme, steps: ShotSteps, retakes = SHOT_RETAKES): Promise<VerifiedShot> {
	if (theme === "unknown") return { ok: false, attempts: 0, reasons: ["theme unknown: the DOM theme probe found no main document theme"] };
	const reasons: string[] = [];
	for (let attempt = 1; attempt <= retakes + 1; attempt++) {
		if (attempt > 1) await steps.retry();
		try {
			await steps.prepare();
			const png = await steps.take();
			const brightness = meanBrightness(decodePng(png));
			const mismatch = imageThemeMismatch(brightness, theme);
			if (mismatch === null) return { ok: true, png, brightness, attempt };
			reasons.push(mismatch);
		} catch (err) {
			reasons.push(`capture failed: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
	return { ok: false, attempts: reasons.length, reasons };
}
