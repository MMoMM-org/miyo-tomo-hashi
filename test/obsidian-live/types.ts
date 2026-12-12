/**
 * Shared harness types (spec 008, SDD Application Data Models).
 *
 * Why this file exists: the CDP client (`cdp.ts`) and its consumers (console tap,
 * capture, driver) are built in separate tasks; this type-only module is the
 * contract they share, so no consumer has to import the transport implementation.
 */

/** A region in CSS px of the page viewport. */
export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Chrome DevTools Protocol client for one target (window) of the running Obsidian. */
export interface CdpClient {
	/** Sends a raw CDP command and resolves with its result. */
	send(method: string, params?: object): Promise<unknown>;
	/** Evaluates an expression in the page (awaiting promises) and returns its value by value. */
	evaluate<T>(expr: string): Promise<T>;
	/** Subscribes to a CDP event; returns the unsubscribe function. */
	on(method: string, cb: (params: unknown) => void): () => void;
	/** PNG screenshot of the viewport, or of `clip`. */
	screenshot(clip?: Rect): Promise<Buffer>;
	close(): void;
}
