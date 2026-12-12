// Ported from MMoMM-org/obsidian-manabi test/live/wait.ts (MIT). Changes: `waitFor` renamed `until`
// (spec 008 plan), synchronous probes accepted.
/**
 * Polling helper of the live harness (spec 008).
 *
 * Why this file exists: Obsidian state changes asynchronously (plugin load,
 * layout, settings saves), so every check waits for a condition with a bounded
 * timeout and a message naming what it waited for, never a fixed sleep.
 */

export interface WaitOptions {
	timeoutMs: number;
	intervalMs?: number;
	/** Named in the timeout error, e.g. "workspace layout ready". */
	what: string;
}

type Falsy = null | undefined | false | 0 | "";

/** A fixed pause — only for settle/hold steps of an action (drag holds, retakes), never to wait for state. */
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Calls `probe` until it returns a truthy value and resolves that value.
 * A probe that throws stops the wait at once (a fatal condition, such as
 * Obsidian exiting); probes that may fail transiently catch and return null.
 */
export async function until<T>(probe: () => Promise<T | Falsy> | T | Falsy, options: WaitOptions): Promise<T> {
	const { timeoutMs, intervalMs = 250, what } = options;
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const value = await probe();
		if (value) return value;
		if (Date.now() >= deadline) throw new Error(`Timed out after ${timeoutMs} ms waiting for ${what}`);
		await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
	}
}
