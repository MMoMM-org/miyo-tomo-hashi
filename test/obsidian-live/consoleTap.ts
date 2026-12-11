/**
 * Console tap of the live harness (spec 008, SDD ADR-7, PRD F3 AC4). New — not in manabi.
 *
 * Why this file exists: a live check must fail when Obsidian logs an unexpected
 * error during it, and the error must be attributable to the check and to the
 * window (main or settings) it came from. The tap listens to the CDP console,
 * exception and log events of every attached window target and also installs an
 * in-page hook (`console.error`, `error`, `unhandledrejection`) whose buffer
 * `collect()` drains as a fallback. Checks bracket themselves with
 * `mark()`/`since()` and MUST `await collect()` before `since()` — otherwise the
 * in-page-only entries are not in the slice yet. Only the `CdpClient` type is
 * used, never the transport.
 */
import type { CdpClient } from "./types";

export type ConsoleKind = "error" | "warn" | "exception" | "log-error";

export interface ConsoleEntry {
	/** Label of the window target the entry came from (`main`, `settings`, …). */
	window: string;
	kind: ConsoleKind;
	text: string;
	/** Epoch ms. */
	at: number;
}

export interface ConsoleTap {
	/** Position to slice from after the check. */
	mark(): number;
	/** Entries recorded since `mark`, across every attached window. */
	since(mark: number): ConsoleEntry[];
	/**
	 * Starts recording a window target. Attaching it again is a no-op; while the
	 * first attach is in flight, the second settles with it. A setup that fails is
	 * rolled back, so a later attach can retry.
	 */
	attach(target: CdpClient, label: string): Promise<void>;
	/**
	 * Stops recording a target (closed window): its listeners go, `collect()` skips
	 * it. An attach of it still in flight is cancelled: the target is not recorded
	 * when that setup completes.
	 */
	detach(target: CdpClient): void;
	/**
	 * Adds the in-page buffers' entries the CDP stream did not already record.
	 * Await it before `since()` in each check.
	 */
	collect(): Promise<void>;
}

/** Text matchers for recorded Obsidian-core noise: a string matches as a substring. */
export type AllowPattern = string | RegExp;

/** Never allowlisted: anything that names Hashi or a plugin frame is Hashi's to answer for. */
const NOT_HASHI = String.raw`^(?![\s\S]*(?:[Hh][Aa][Ss][Hh][Ii]|plugin:))`;

/**
 * Obsidian-core noise that does not fail a check (SDD ADR-7, ADR-11), recorded on
 * the first host run (Obsidian 1.15.0, output/20261211-093113; docs/ai/memory/tools.md).
 * Each pattern matches the whole first line and, for an exception, Obsidian's own
 * `app://obsidian.md/app.js` frame on top of the stack; add only core noise here.
 */
export const OBSIDIAN_CORE_NOISE: readonly AllowPattern[] = [
	// Chromium blocks Obsidian's haptic feedback (toggles, menus) before a real user gesture.
	new RegExp(
		NOT_HASHI +
			String.raw`Blocked call to navigator\.vibrate because user hasn't tapped on the frame or any embedded frame yet: https://www\.chromestatus\.com/feature/\d+\.$`,
	),
	// Obsidian's zoom status update calls an Electron API this webContents does not have (settings window).
	new RegExp(NOT_HASHI + String.raw`TypeError: [\w$]+\.webContents\.getZoomFactor is not a function\n\s+at [\w$.]+ \(app://obsidian\.md/app\.js:\d+:\d+\)`),
];

export interface ConsoleTapOptions {
	allowlist?: readonly AllowPattern[];
	now?: () => number;
}

const PAGE_BUFFER = "__hashiConsoleTap";

/**
 * In-page hook, evaluated in every document (and on every new document). It is
 * idempotent: a second evaluation finds the buffer and installs nothing.
 */
export const IN_PAGE_TAP = `(() => {
	const g = globalThis;
	if (g.${PAGE_BUFFER}) return;
	const buffer = [];
	g.${PAGE_BUFFER} = buffer;
	const show = (v) => {
		if (typeof v === "string") return v;
		if (v instanceof Error) return v.stack || String(v);
		if (v === null || typeof v !== "object") return String(v);
		try { return JSON.stringify(v); } catch (e) { return String(v); }
	};
	const push = (kind, text) => buffer.push({ kind, text, at: Date.now() });
	const original = console.error;
	console.error = function (...args) {
		push("error", args.map(show).join(" "));
		return original.apply(this, args);
	};
	window.addEventListener("error", (e) => push("exception", e.error ? show(e.error) : String(e.message)));
	window.addEventListener("unhandledrejection", (e) => push("exception", show(e.reason)));
})()`;

/** Returns and empties the in-page buffer (`[]` when the tap is not installed). */
export const IN_PAGE_DRAIN = `(() => {
	const buffer = globalThis.${PAGE_BUFFER};
	return buffer ? buffer.splice(0, buffer.length) : [];
})()`;

interface RemoteObject {
	type?: string;
	subtype?: string;
	value?: unknown;
	description?: string;
}

interface PageEntry {
	kind: ConsoleKind;
	text: string;
	at: number;
}

const CONSOLE_KINDS: Record<string, ConsoleKind> = { error: "error", assert: "error", warning: "warn" };

/**
 * A CDP entry that renders an object argument as a preview (`isObjectPreview`)
 * cannot match the page's JSON text, so it pairs with an in-page entry of the same
 * window and kind recorded within this many ms of it. Other CDP entries pair by
 * exact text only: a time match could swallow a distinct in-page error.
 */
const PAIR_WINDOW_MS = 2000;

/**
 * Whether CDP renders the argument as an object preview (`Object`, `Array(2)`,
 * `Map(1)`, a DOM node or date) where the in-page tap serialises it as JSON, so
 * the texts cannot match. Errors render as their stack on both sides, null as `null`.
 */
const isObjectPreview = (arg: RemoteObject): boolean =>
	arg.type === "object" && arg.subtype !== "null" && arg.subtype !== "error";

interface Attached {
	label: string;
	/** Emptied when the listeners go, so removing them twice is harmless. */
	unsubscribe: (() => void)[];
}

/** An attach in flight: a concurrent attach of its target joins `setup`, `detach` cancels it. */
interface Attaching {
	attached: Attached;
	setup: Promise<void>;
}

export function createConsoleTap(options: ConsoleTapOptions = {}): ConsoleTap {
	const allowlist = options.allowlist ?? OBSIDIAN_CORE_NOISE;
	const now = options.now ?? Date.now;
	const entries: ConsoleEntry[] = [];
	const targets = new Map<CdpClient, Attached>();
	const attaching = new Map<CdpClient, Attaching>();
	/** Indexes of entries no in-page entry may pair with: CDP entries already paired, in-page-only entries. */
	const paired = new Set<number>();
	/** Indexes of CDP entries rendering an object as a preview: only these pair by time. */
	const previews = new Set<number>();

	const allowed = (text: string): boolean =>
		allowlist.some((p) => (typeof p === "string" ? text.includes(p) : p.test(text)));

	/** Records an entry unless it is allowlisted noise; returns its index, or -1. */
	const record = (window: string, kind: ConsoleKind, text: string, at = now()): number =>
		allowed(text) ? -1 : entries.push({ window, kind, text, at }) - 1;

	const recordRemote = (window: string, kind: ConsoleKind, objects: RemoteObject[]): void => {
		const i = record(window, kind, objects.map(showRemote).join(" "));
		if (i !== -1 && objects.some(isObjectPreview)) previews.add(i);
	};

	const listen = (target: CdpClient, label: string): (() => void)[] => [
		target.on("Runtime.consoleAPICalled", (p) => {
			const { type, args } = p as { type?: string; args?: RemoteObject[] };
			const kind = CONSOLE_KINDS[type ?? ""];
			if (kind !== undefined) recordRemote(label, kind, args ?? []);
		}),
		target.on("Runtime.exceptionThrown", (p) => {
			const details = (p as { exceptionDetails?: { text?: string; exception?: RemoteObject } }).exceptionDetails;
			if (details?.exception) recordRemote(label, "exception", [details.exception]);
			else record(label, "exception", details?.text ?? "unknown exception");
		}),
		target.on("Log.entryAdded", (p) => {
			const entry = (p as { entry?: { level?: string; text?: string } }).entry;
			if (entry?.level === "error") record(label, "log-error", entry.text ?? "");
		}),
	];

	const unlisten = (attached: Attached): void => {
		for (const off of attached.unsubscribe.splice(0)) off();
	};

	/** Whether `attached` is still its target's attach in flight: `detach` cancels it by removal. */
	const inFlight = (target: CdpClient, attached: Attached): boolean => attaching.get(target)?.attached === attached;

	const setUp = async (target: CdpClient, attached: Attached): Promise<void> => {
		try {
			await target.send("Runtime.enable");
			await target.send("Log.enable");
			await target.send("Page.addScriptToEvaluateOnNewDocument", { source: IN_PAGE_TAP });
			await target.evaluate<void>(IN_PAGE_TAP);
		} catch (err) {
			unlisten(attached);
			throw err;
		}
		if (inFlight(target, attached)) targets.set(target, attached);
	};

	/** Index of the unpaired CDP entry an in-page entry duplicates, or -1. */
	const twinOf = (label: string, p: PageEntry, by: "text" | "time"): number =>
		entries.findIndex(
			(e, i) =>
				!paired.has(i) &&
				e.window === label &&
				e.kind === p.kind &&
				(by === "text" ? e.text === p.text : previews.has(i) && Math.abs(e.at - p.at) <= PAIR_WINDOW_MS),
		);

	return {
		mark: () => entries.length,
		since: (mark) => entries.slice(mark),

		attach(target, label) {
			if (targets.has(target)) return Promise.resolve();
			const pending = attaching.get(target);
			if (pending) return pending.setup;
			const attached: Attached = { label, unsubscribe: listen(target, label) };
			const setup = setUp(target, attached).finally(() => {
				if (inFlight(target, attached)) attaching.delete(target);
			});
			attaching.set(target, { attached, setup });
			return setup;
		},

		detach(target) {
			const pending = attaching.get(target);
			if (pending) unlisten(pending.attached);
			attaching.delete(target);
			const attached = targets.get(target);
			if (attached) unlisten(attached);
			targets.delete(target);
		},

		async collect() {
			for (const [target, { label }] of targets) {
				let page: PageEntry[];
				try {
					page = await target.evaluate<PageEntry[]>(IN_PAGE_DRAIN);
				} catch {
					continue; // window closed meanwhile: its CDP entries are already recorded
				}
				// Exact-text twins first, so a time-window match cannot steal another entry's twin.
				const unmatched = page.filter((p) => {
					const twin = twinOf(label, p, "text");
					if (twin !== -1) paired.add(twin);
					return twin === -1;
				});
				for (const p of unmatched) {
					const twin = twinOf(label, p, "time");
					if (twin !== -1) {
						paired.add(twin);
						continue;
					}
					const i = record(label, p.kind, p.text, p.at);
					if (i !== -1) paired.add(i);
				}
			}
		},
	};
}

function showRemote(arg: RemoteObject): string {
	if (typeof arg.value === "string") return arg.value;
	if (arg.value !== undefined) return String(arg.value as string | number | boolean);
	return arg.description ?? arg.subtype ?? arg.type ?? "unknown";
}
