// @vitest-environment jsdom
/**
 * In-page console tap snippet (spec 008 T1.6, SDD ADR-7): evaluated in every
 * Obsidian document, it hooks console.error plus the window `error` and
 * `unhandledrejection` events into a page buffer the harness drains. Installing
 * it twice must not double-record. Runs the snippet string in jsdom.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { IN_PAGE_DRAIN, IN_PAGE_TAP } from "../../obsidian-live/consoleTap";

interface PageEntry {
	kind: string;
	text: string;
	at: number;
}

const run = <T>(expr: string): T => (0, eval)(expr) as T;
const drain = (): PageEntry[] => run<PageEntry[]>(IN_PAGE_DRAIN);

const pristineConsoleError = console.error;

// Each test starts from a page without the tap: drop the buffer flag and unwrap
// console.error. Listeners of earlier installs stay but push into dropped buffers.
afterEach(() => {
	delete (globalThis as { __hashiConsoleTap?: unknown }).__hashiConsoleTap;
	console.error = pristineConsoleError;
});

describe("in-page console tap", () => {
	it("records console.error calls and still calls the original", () => {
		const original = vi.spyOn(console, "error").mockImplementation(() => {});
		run<void>(IN_PAGE_TAP);

		console.error("hashi broke", 7);

		expect(drain().map((e) => [e.kind, e.text])).toEqual([["error", "hashi broke 7"]]);
		expect(original).toHaveBeenCalledWith("hashi broke", 7);
		original.mockRestore();
	});

	it("records window error and unhandledrejection events as exceptions", () => {
		run<void>(IN_PAGE_TAP);

		window.dispatchEvent(new ErrorEvent("error", { message: "kaputt", error: new Error("kaputt") }));
		const rejection = new Event("unhandledrejection") as Event & { reason?: unknown };
		rejection.reason = new Error("rejected promise");
		window.dispatchEvent(rejection);

		const entries = drain();
		expect(entries.map((e) => e.kind)).toEqual(["exception", "exception"]);
		expect(entries[0]?.text).toContain("kaputt");
		expect(entries[1]?.text).toContain("rejected promise");
	});

	it("records a thrown string by its value and a non-Error rejection as JSON", () => {
		run<void>(IN_PAGE_TAP);

		window.dispatchEvent(new ErrorEvent("error", { message: "Uncaught oops", error: "oops" }));
		const rejection = new Event("unhandledrejection") as Event & { reason?: unknown };
		rejection.reason = { code: 1 };
		window.dispatchEvent(rejection);

		expect(drain().map((e) => [e.kind, e.text])).toEqual([
			["exception", "oops"],
			["exception", '{"code":1}'],
		]);
	});

	it("is idempotent: installing twice records each event once", () => {
		const silence = vi.spyOn(console, "error").mockImplementation(() => {});
		run<void>(IN_PAGE_TAP);
		run<void>(IN_PAGE_TAP);

		console.error("once");
		window.dispatchEvent(new ErrorEvent("error", { message: "one error" }));

		expect(drain().map((e) => e.text)).toEqual(["once", "one error"]);
		silence.mockRestore();
	});

	it("drain empties the buffer", () => {
		run<void>(IN_PAGE_TAP);
		window.dispatchEvent(new ErrorEvent("error", { message: "x" }));

		expect(drain()).toHaveLength(1);
		expect(drain()).toEqual([]);
	});
});
