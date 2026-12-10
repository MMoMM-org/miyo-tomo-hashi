/**
 * Console tap of the live harness (spec 008, SDD ADR-7, PRD F3 AC4). New — not in manabi.
 *
 * Why this file exists: a live check must fail when Obsidian logs an unexpected
 * error during it, and the error must be attributable to the check and to the
 * window (main or settings) it came from. The tap listens to the CDP console,
 * exception and log events of every attached window target and also installs an
 * in-page hook (`console.error`, `error`, `unhandledrejection`) whose buffer
 * `collect()` drains as a fallback. Checks bracket themselves with
 * `mark()`/`since()`. Only the `CdpClient` type is used, never the transport.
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
	/** Starts recording a window target; attaching the same target again is a no-op. */
	attach(target: CdpClient, label: string): Promise<void>;
	/** Adds the in-page buffers' entries the CDP stream did not already record. */
	collect(): Promise<void>;
}

/** Text matchers for recorded Obsidian-core noise: a string matches as a substring. */
export type AllowPattern = string | RegExp;

/**
 * Obsidian-core noise that does not fail a check. Empty until the first host run
 * records what Obsidian itself logs (SDD ADR-7, ADR-11); add only core noise here.
 */
export const OBSIDIAN_CORE_NOISE: readonly AllowPattern[] = [];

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
	value?: unknown;
	description?: string;
}

interface PageEntry {
	kind: ConsoleKind;
	text: string;
	at: number;
}

const CONSOLE_KINDS: Record<string, ConsoleKind> = { error: "error", assert: "error", warning: "warn" };

export function createConsoleTap(options: ConsoleTapOptions = {}): ConsoleTap {
	const allowlist = options.allowlist ?? OBSIDIAN_CORE_NOISE;
	const now = options.now ?? Date.now;
	const entries: ConsoleEntry[] = [];
	const targets = new Map<CdpClient, string>();
	/** Indexes of CDP entries already paired with an in-page entry. */
	const paired = new Set<number>();

	const allowed = (text: string): boolean =>
		allowlist.some((p) => (typeof p === "string" ? text.includes(p) : p.test(text)));

	const record = (window: string, kind: ConsoleKind, text: string, at = now()): void => {
		if (!allowed(text)) entries.push({ window, kind, text, at });
	};

	return {
		mark: () => entries.length,
		since: (mark) => entries.slice(mark),

		async attach(target, label) {
			if (targets.has(target)) return;
			targets.set(target, label);
			target.on("Runtime.consoleAPICalled", (p) => {
				const { type, args } = p as { type?: string; args?: RemoteObject[] };
				const kind = CONSOLE_KINDS[type ?? ""];
				if (kind !== undefined) record(label, kind, (args ?? []).map(showRemote).join(" "));
			});
			target.on("Runtime.exceptionThrown", (p) => {
				const details = (p as { exceptionDetails?: { text?: string; exception?: RemoteObject } }).exceptionDetails;
				record(label, "exception", details?.exception?.description ?? details?.text ?? "unknown exception");
			});
			target.on("Log.entryAdded", (p) => {
				const entry = (p as { entry?: { level?: string; text?: string } }).entry;
				if (entry?.level === "error") record(label, "log-error", entry.text ?? "");
			});
			await target.send("Runtime.enable");
			await target.send("Log.enable");
			await target.send("Page.addScriptToEvaluateOnNewDocument", { source: IN_PAGE_TAP });
			await target.evaluate<void>(IN_PAGE_TAP);
		},

		async collect() {
			for (const [target, label] of targets) {
				let page: PageEntry[];
				try {
					page = await target.evaluate<PageEntry[]>(IN_PAGE_DRAIN);
				} catch {
					continue; // window closed meanwhile: its CDP entries are already recorded
				}
				for (const p of page) {
					const twin = entries.findIndex(
						(e, i) => !paired.has(i) && e.window === label && e.kind === p.kind && e.text === p.text,
					);
					if (twin === -1) record(label, p.kind, p.text, p.at);
					else paired.add(twin);
				}
			}
		},
	};
}

function showRemote(arg: RemoteObject): string {
	if (typeof arg.value === "string") return arg.value;
	if (arg.value !== undefined) return String(arg.value as string | number | boolean);
	return arg.description ?? arg.type ?? "";
}
