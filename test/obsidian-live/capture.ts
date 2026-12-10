// Ported from MMoMM-org/obsidian-manabi test/live/capture.ts (MIT). Changes: the marked-target search is
// a cached settings-window lookup the driver also routes input through; window/region shots over the
// `CdpClient` contract; review shots (PRD F5) gated on HASHI_OBSIDIAN_REVIEW_SHOTS and theme-verified,
// reported instead of thrown; viewport fitting/tiling and docs-shot scrolling dropped (docShots, T4.x).
/**
 * Screenshots and the settings window's CDP target (spec 008, SDD component `capture`).
 *
 * Why this file exists: on Obsidian 1.15 desktop the settings live in a window
 * of their own, which neither the main target's screenshots nor its input
 * reach (SDD Implementation Gotchas). The settings document is marked in the
 * page (`TARGET_MARK` on its `<html>`, set from the main target) and the page
 * target carrying the mark is found among `/json/list` — that second client is
 * used for the settings window's screenshots, input, focus emulation and
 * evidence. Review shots (PRD F5) are written only when opted in and only once
 * their pixels show the requested theme.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { CdpClient as CdpSocketClient, connectWebSocket, listTargets, type CdpTarget } from "./cdp";
import { markSettingsDocumentSnippet, readMarkSnippet, type ActionPoint, type MarkResult } from "./pageActions";
import { verifiedShot, type ShotSteps, type ShotTheme } from "./theme";
import type { CdpClient, Rect } from "./types";

/** Timeout of one call to a candidate target while searching for the mark. */
const PROBE_MS = 3_000;

/** A one-off token for a mark. */
export function markToken(): string {
	return `hashi-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Page targets that may hold an Obsidian window: debuggable, not DevTools, not `exclude` (the main target). */
export function captureCandidates(targets: readonly CdpTarget[], excludeIds: readonly string[] = []): CdpTarget[] {
	return targets.filter((t) => t.type === "page" && t.webSocketDebuggerUrl !== undefined && !t.url.startsWith("devtools://") && !excludeIds.includes(t.id));
}

const describeTargets = (targets: readonly CdpTarget[]): string => targets.map((t) => `${t.type} "${t.title}" ${t.url}`).join("; ") || "(none)";

/** The settings window's CDP client — the "target lookup" the driver is constructed with. */
export interface TargetLookup {
	/**
	 * The client of the separate settings window, or null when the settings are
	 * closed or live in the main document (modal mode). Throws when they are in
	 * another window that no CDP target holds — never falls back to the main one.
	 */
	settings(): Promise<CdpClient | null>;
	/** Drops (closes) the cached settings-window client, e.g. after the settings closed. */
	release(): void;
}

export interface LookupDeps {
	/** `/json/list` of the running Obsidian. */
	listTargets(): Promise<CdpTarget[]>;
	/** Opens a client on a target. */
	connect(target: CdpTarget): Promise<CdpClient>;
	/** Target ids never probed (the main window's). */
	excludeIds?: readonly string[];
}

/** {@link LookupDeps} for a live Obsidian on `port`. */
export function liveLookupDeps(port: number, mainTargetId?: string): LookupDeps {
	return {
		listTargets: () => listTargets(port),
		connect: async (target) => new CdpSocketClient(await connectWebSocket(target.webSocketDebuggerUrl ?? "", PROBE_MS)),
		...(mainTargetId === undefined ? {} : { excludeIds: [mainTargetId] }),
	};
}

/**
 * Finds the settings window's target by a fresh mark on every call: a cached
 * client is kept while it still shows the new mark (same window), and replaced
 * when the settings were reopened in a new window. Every multi-target decision
 * starts with the main target saying where the settings are.
 */
export class SettingsWindowLookup implements TargetLookup {
	private cached: CdpClient | null = null;

	constructor(
		private readonly main: CdpClient,
		private readonly deps: LookupDeps,
	) {}

	async settings(): Promise<CdpClient | null> {
		const token = markToken();
		const mark = await this.main.evaluate<MarkResult>(markSettingsDocumentSnippet(token));
		if (mark.where !== "other") {
			this.release();
			return null;
		}
		if (this.cached !== null) {
			if ((await this.readMark(this.cached)) === token) return this.cached;
			this.release();
		}
		const targets = await this.deps.listTargets();
		for (const target of captureCandidates(targets, this.deps.excludeIds)) {
			const client = await this.deps.connect(target).catch(() => null);
			if (client === null) continue;
			if ((await this.readMark(client)) === token) {
				this.cached = client;
				return client;
			}
			client.close();
		}
		throw new Error(`The settings are in another window ("${mark.title}"), but no CDP page target holds it. Targets: ${describeTargets(targets)}`);
	}

	release(): void {
		this.cached?.close();
		this.cached = null;
	}

	/** The candidate's mark; null when it has none, fails, or does not answer within PROBE_MS. */
	private async readMark(client: CdpClient): Promise<string | null> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const silent = new Promise<null>((resolve) => {
			timer = setTimeout(() => resolve(null), PROBE_MS);
		});
		try {
			return await Promise.race([client.evaluate<string | null>(readMarkSnippet()).catch(() => null), silent]);
		} finally {
			clearTimeout(timer);
		}
	}
}

export type WindowName = "main" | "settings";

/** Shared by every "element/window is not in main, but no settings target" failure (driver.ts too). */
export const NO_SETTINGS_TARGET = "no settings window target was found";

/**
 * The client of `which`: main, or the settings window's own target. Throws for
 * "settings" when they have no window of their own (closed, or a modal in the
 * main document — then the caller asks for "main"); never main as a stand-in.
 */
export async function clientFor(main: CdpClient, lookup: TargetLookup, which: WindowName): Promise<CdpClient> {
	if (which === "main") return main;
	const settings = await lookup.settings();
	if (settings === null) throw new Error(`The settings window was requested, but ${NO_SETTINGS_TARGET} (settings closed, or a modal in the main document: ask for "main")`);
	return settings;
}

/** The client showing the settings: their own window when they have one, else main (closed, or a modal there). */
export async function settingsShownIn(main: CdpClient, lookup: TargetLookup): Promise<CdpClient> {
	return (await lookup.settings()) ?? main;
}

/** The client rendering a located element: main for the main document, else the settings window's own (throws without one). */
export async function clientOf(main: CdpClient, lookup: TargetLookup, mainDocument: boolean): Promise<CdpClient> {
	if (mainDocument) return main;
	const settings = await lookup.settings();
	if (settings === null) throw new Error(`The element is outside the main document, but ${NO_SETTINGS_TARGET}`);
	return settings;
}

/** Screenshot of a whole window (`main`, or the settings' own window — throws when they have none). */
export async function shootWindow(main: CdpClient, lookup: TargetLookup, which: WindowName): Promise<Buffer> {
	return (await clientFor(main, lookup, which)).screenshot();
}

/** Screenshot of a located region (pageActions point), from the window that holds it, grown by `pad` px. */
export async function shootRegion(main: CdpClient, lookup: TargetLookup, at: ActionPoint, pad = 0): Promise<Buffer> {
	return (await clientOf(main, lookup, at.mainDocument)).screenshot(padRect(at.rect, pad));
}

export function padRect(rect: Rect, pad: number): Rect {
	const x = Math.max(0, rect.x - pad);
	const y = Math.max(0, rect.y - pad);
	return { x, y, width: rect.width + (rect.x - x) + pad, height: rect.height + (rect.y - y) + pad };
}

/**
 * Evidence captures (evidence.ts) of both windows. The settings capture throws
 * (recorded by writeEvidence) when the settings are closed or a modal — then
 * `main.png` already shows them.
 */
export function evidenceShots(main: CdpClient, lookup: TargetLookup): Record<string, () => Promise<Buffer>> {
	return {
		main: () => main.screenshot(),
		settings: async () => {
			const client = await lookup.settings();
			if (client === null) throw new Error("no settings window of its own (closed, or a modal shown in main.png)");
			return client.screenshot();
		},
	};
}

// ── Review shots (PRD F5) ─────────────────────────────────────────────

/** `review/<row>-<name slug>-<theme>.png` — named after the 007 row (PRD F5 AC1). */
export function reviewShotFile(row: string, name: string, theme: ShotTheme): string {
	if (!/^\d+\.\d+$/.test(row)) throw new Error(`Review shot row must be a 007 row id like "2.1", got ${JSON.stringify(row)}`);
	const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
	return `${row}-${slug === "" ? "shot" : slug}-${theme}.png`;
}

export type ReviewShotResult =
	| { status: "off" }
	| { status: "saved"; file: string; attempt: number; brightness: number }
	/** Every take showed the wrong theme (or failed): nothing written, reasons reported. */
	| { status: "rejected"; file: string; reasons: string[] };

export interface ReviewShotsOptions {
	/** `LiveConfig.reviewShots` (HASHI_OBSIDIAN_REVIEW_SHOTS=1). */
	enabled: boolean;
	/** `<outputDir>/review`. */
	dir: string;
	write?: (file: string, png: Buffer) => Promise<void>;
	warn?: (message: string) => void;
}

const writePng = async (file: string, png: Buffer): Promise<void> => {
	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file, png);
};

/** Review screenshots: nothing at all unless opted in (PRD F5 AC3); theme-verified before writing (F5 AC2). */
export class ReviewShots {
	private readonly write: (file: string, png: Buffer) => Promise<void>;
	private readonly warn: (message: string) => void;

	constructor(private readonly options: ReviewShotsOptions) {
		this.write = options.write ?? writePng;
		this.warn = options.warn ?? ((message) => console.warn(message));
	}

	get enabled(): boolean {
		return this.options.enabled;
	}

	async take(row: string, name: string, theme: ShotTheme, steps: ShotSteps): Promise<ReviewShotResult> {
		if (!this.options.enabled) return { status: "off" };
		const file = reviewShotFile(row, name, theme);
		const shot = await verifiedShot(theme, steps);
		if (!shot.ok) {
			this.warn(`[obsidian-live] review shot ${file} not saved: wrong ${theme} capture after ${shot.attempts} takes — ${shot.reasons.join("; ")}`);
			return { status: "rejected", file, reasons: shot.reasons };
		}
		await this.write(path.join(this.options.dir, file), shot.png);
		return { status: "saved", file, attempt: shot.attempt, brightness: shot.brightness };
	}
}
