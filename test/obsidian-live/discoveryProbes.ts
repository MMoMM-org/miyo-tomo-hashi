/**
 * In-page probes of the live self-test (spec 008 T2.4, SDD ADR-11, Implementation Gotchas). New — not in manabi.
 *
 * Why this file exists: two facts the self-test needs are only readable inside
 * Hashi's runtime objects, not from the DOM:
 * - "no Docker contact" (PRD F1 AC4): Hashi dials Docker through Node `http` on a
 *   socket, which CDP cannot see — so the self-test asserts its precondition:
 *   no remembered instance (`chosenInstanceName` null) and the Tomo connection
 *   still idle (`disconnected`, no reason = never tried).
 * - the executor's time source (ADR-9 frozen clock of the docs run): the executor
 *   takes time from `clock.now()` (src/main.ts wires `() => new Date()`); the probe
 *   freezes `Date`, then `performance`, calls it and sees which one moved it.
 *   Both shims are restored before the snippet returns, also when the clock throws.
 *
 * Reads private plugin fields (`settings`, `connection`, `executor`) by name, as
 * at runtime; string-producing like page.ts, so CDP evaluates them in the window.
 */
import { HASHI_TAB_ID, lit } from "./page";

export interface HashiPrecondition {
	loaded: boolean;
	hasSettings: boolean;
	/** Omitted (undefined) when the settings are not readable. */
	chosenInstanceName?: string | null;
	/** `ConnectionState.kind`, null when the connection is not reachable. */
	connection: string | null;
	/** `ConnectionError.code` of a disconnected state, null when none. */
	connectionReason: string | null;
	vaultPath: string | null;
}

export function hashiPreconditionSnippet(): string {
	return `(() => {
	const app = globalThis.app;
	const p = app && app.plugins && app.plugins.plugins ? app.plugins.plugins[${lit(HASHI_TAB_ID)}] : undefined;
	const settings = p ? p.settings : undefined;
	const state = p && p.connection ? p.connection.state : undefined;
	const out = {
		loaded: !!p,
		hasSettings: !!settings,
		connection: state && typeof state.kind === "string" ? state.kind : null,
		connectionReason: state && state.reason && typeof state.reason.code === "string" ? state.reason.code : null,
		vaultPath: app && app.vault && app.vault.adapter && typeof app.vault.adapter.basePath === "string" ? app.vault.adapter.basePath : null,
	};
	if (settings) out.chosenInstanceName = settings.chosenInstanceName;
	return out;
})()`;
}

export interface ExecutorClockProbe {
	/** What `executor.clock.now()` reads: "Date", "performance", "other" (neither shim moved it) or "unknown". */
	source: "Date" | "performance" | "other" | "unknown";
	reason?: string;
}

/** A fixed epoch far from now, so a frozen read cannot be mistaken for a real one. */
const FROZEN_MS = 946_684_800_000; // 2000-01-01T00:00:00Z

export function executorClockSnippet(): string {
	return `(() => {
	const app = globalThis.app;
	const p = app && app.plugins && app.plugins.plugins ? app.plugins.plugins[${lit(HASHI_TAB_ID)}] : undefined;
	const clock = p && p.executor ? p.executor.clock : undefined;
	if (!clock || typeof clock.now !== "function") return { source: "unknown", reason: "executor.clock.now not reachable" };
	const FROZEN = ${FROZEN_MS};
	const ms = (v) => (v instanceof RealDate ? v.getTime() : typeof v === "number" ? v : NaN);
	const RealDate = globalThis.Date;
	const perf = globalThis.performance;
	const frozenDate = () => {
		class FrozenDate extends RealDate {
			constructor(...args) { if (args.length === 0) super(FROZEN); else super(...args); }
			static now() { return FROZEN; }
		}
		globalThis.Date = FrozenDate;
		return () => { globalThis.Date = RealDate; };
	};
	const frozenPerformance = () => {
		if (!perf) return () => undefined;
		const own = Object.prototype.hasOwnProperty.call(perf, "now");
		const before = perf.now;
		const origin = typeof perf.timeOrigin === "number" ? perf.timeOrigin : 0;
		perf.now = () => FROZEN - origin;
		return () => { if (own) perf.now = before; else delete perf.now; };
	};
	const readWith = (freeze) => {
		const restore = freeze();
		try { return Math.abs(ms(clock.now()) - FROZEN) < 1000; } finally { restore(); }
	};
	try {
		if (readWith(frozenDate)) return { source: "Date" };
		if (readWith(frozenPerformance)) return { source: "performance" };
		return { source: "other" };
	} catch (e) {
		return { source: "unknown", reason: String(e && e.message || e) };
	}
})()`;
}
