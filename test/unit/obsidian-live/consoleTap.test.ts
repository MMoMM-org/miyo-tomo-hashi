// @vitest-environment node
/**
 * Console tap of the live harness (spec 008 T1.6, SDD ADR-7, PRD F3 AC4): CDP
 * console/exception/log events of every attached window are recorded per window
 * label, sliced per check with mark()/since(), and recorded Obsidian-core noise is
 * filtered by an allowlist. Driven by a fake CdpClient — no Obsidian.
 */
import { describe, expect, it } from "vitest";
import { createConsoleTap, IN_PAGE_DRAIN, IN_PAGE_TAP } from "../../obsidian-live/consoleTap";
import type { CdpClient, Rect } from "../../obsidian-live/types";

class FakeCdp implements CdpClient {
	readonly sent: { method: string; params?: object }[] = [];
	readonly evaluated: string[] = [];
	pageBuffer: unknown[] = [];
	private readonly handlers = new Map<string, ((params: unknown) => void)[]>();

	send(method: string, params?: object): Promise<unknown> {
		this.sent.push({ method, params });
		return Promise.resolve({});
	}
	evaluate<T>(expr: string): Promise<T> {
		this.evaluated.push(expr);
		if (expr === IN_PAGE_DRAIN) {
			const drained = this.pageBuffer;
			this.pageBuffer = [];
			return Promise.resolve(drained as T);
		}
		return Promise.resolve(undefined as T);
	}
	on(method: string, cb: (params: unknown) => void): () => void {
		this.handlers.set(method, [...(this.handlers.get(method) ?? []), cb]);
		return () => this.handlers.set(method, (this.handlers.get(method) ?? []).filter((h) => h !== cb));
	}
	screenshot(_clip?: Rect): Promise<Buffer> {
		return Promise.resolve(Buffer.alloc(0));
	}
	close(): void {}

	emit(method: string, params: unknown): void {
		for (const h of this.handlers.get(method) ?? []) h(params);
	}
	listeners(method: string): number {
		return (this.handlers.get(method) ?? []).length;
	}
	consoleCall(type: string, ...values: string[]): void {
		this.emit("Runtime.consoleAPICalled", { type, args: values.map((value) => ({ type: "string", value })) });
	}
}

const fixedNow = (): number => 1000;

describe("consoleTap", () => {
	it("records error, warn, exception and log-error entries with the window label", async () => {
		const tap = createConsoleTap({ now: fixedNow });
		const main = new FakeCdp();
		await tap.attach(main, "main");

		main.consoleCall("error", "boom", "now");
		main.consoleCall("warning", "careful");
		main.consoleCall("log", "chatter");
		main.emit("Runtime.exceptionThrown", {
			exceptionDetails: { text: "Uncaught", exception: { description: "TypeError: x is undefined" } },
		});
		main.emit("Log.entryAdded", { entry: { level: "error", text: "net::ERR_FAILED" } });
		main.emit("Log.entryAdded", { entry: { level: "info", text: "fine" } });

		expect(tap.since(0)).toEqual([
			{ window: "main", kind: "error", text: "boom now", at: 1000 },
			{ window: "main", kind: "warn", text: "careful", at: 1000 },
			{ window: "main", kind: "exception", text: "TypeError: x is undefined", at: 1000 },
			{ window: "main", kind: "log-error", text: "net::ERR_FAILED", at: 1000 },
		]);
	});

	it("enables the Runtime and Log domains and installs the in-page tap on attach", async () => {
		const tap = createConsoleTap();
		const main = new FakeCdp();
		await tap.attach(main, "main");

		const methods = main.sent.map((s) => s.method);
		expect(methods).toContain("Runtime.enable");
		expect(methods).toContain("Log.enable");
		expect(main.evaluated).toContain(IN_PAGE_TAP);
		expect(main.sent).toContainEqual({
			method: "Page.addScriptToEvaluateOnNewDocument",
			params: { source: IN_PAGE_TAP },
		});
	});

	it("attributes entries to the window they came from", async () => {
		const tap = createConsoleTap({ now: fixedNow });
		const main = new FakeCdp();
		const settings = new FakeCdp();
		await tap.attach(main, "main");
		await tap.attach(settings, "settings");

		settings.consoleCall("error", "in settings");
		main.consoleCall("error", "in main");

		expect(tap.since(0).map((e) => [e.window, e.text])).toEqual([
			["settings", "in settings"],
			["main", "in main"],
		]);
	});

	it("slices entries per check with mark() and since()", async () => {
		const tap = createConsoleTap();
		const main = new FakeCdp();
		await tap.attach(main, "main");

		main.consoleCall("error", "check one");
		const mark = tap.mark();
		main.consoleCall("error", "check two");

		expect(tap.since(mark).map((e) => e.text)).toEqual(["check two"]);
		expect(tap.since(tap.mark())).toEqual([]);
	});

	it("drops entries matching the allowlist (substring or RegExp)", async () => {
		const tap = createConsoleTap({ allowlist: ["ResizeObserver loop", /^Electron Security Warning/] });
		const main = new FakeCdp();
		await tap.attach(main, "main");

		main.consoleCall("error", "ResizeObserver loop completed with undelivered notifications.");
		main.consoleCall("warning", "Electron Security Warning (Insecure CSP)");
		main.consoleCall("error", "real Hashi error");

		expect(tap.since(0).map((e) => e.text)).toEqual(["real Hashi error"]);
	});

	it("is a no-op when the same target is attached twice", async () => {
		const tap = createConsoleTap();
		const main = new FakeCdp();
		await tap.attach(main, "main");
		const sentAfterFirst = main.sent.length;
		await tap.attach(main, "again");

		expect(main.listeners("Runtime.consoleAPICalled")).toBe(1);
		expect(main.sent.length).toBe(sentAfterFirst);
		main.consoleCall("error", "once");
		expect(tap.since(0)).toHaveLength(1);
		expect(tap.since(0)[0]?.window).toBe("main");
	});

	it("formats non-string console arguments by value or description", async () => {
		const tap = createConsoleTap();
		const main = new FakeCdp();
		await tap.attach(main, "main");

		main.emit("Runtime.consoleAPICalled", {
			type: "error",
			args: [
				{ type: "string", value: "failed:" },
				{ type: "number", value: 42 },
				{ type: "object", description: "Error: nope\n    at x" },
				{ type: "undefined" },
			],
		});

		expect(tap.since(0)[0]?.text).toBe("failed: 42 Error: nope\n    at x undefined");
	});

	it("collect() adds in-page entries the CDP stream did not already record", async () => {
		const tap = createConsoleTap({ now: fixedNow });
		const main = new FakeCdp();
		await tap.attach(main, "main");

		main.consoleCall("error", "seen by both");
		main.pageBuffer = [
			{ kind: "error", text: "seen by both", at: 5 },
			{ kind: "exception", text: "only the page saw this", at: 6 },
		];
		await tap.collect();

		expect(tap.since(0)).toEqual([
			{ window: "main", kind: "error", text: "seen by both", at: 1000 },
			{ window: "main", kind: "exception", text: "only the page saw this", at: 6 },
		]);
	});

	it("collect() ignores a target whose page cannot be evaluated", async () => {
		const tap = createConsoleTap();
		const main = new FakeCdp();
		await tap.attach(main, "main");
		main.evaluate = <T>(): Promise<T> => Promise.reject(new Error("target closed"));

		await expect(tap.collect()).resolves.toBeUndefined();
		expect(tap.since(0)).toEqual([]);
	});

	it("collect() pairs an object argument with its in-page twin despite different text", async () => {
		const tap = createConsoleTap({ now: fixedNow });
		const main = new FakeCdp();
		await tap.attach(main, "main");

		// console.error({ a: 1 }): CDP shows the object description, the page JSON.
		main.emit("Runtime.consoleAPICalled", {
			type: "error",
			args: [{ type: "object", className: "Object", description: "Object" }],
		});
		main.pageBuffer = [{ kind: "error", text: '{"a":1}', at: 1000 }];
		await tap.collect();

		expect(tap.since(0)).toHaveLength(1);
		expect(tap.since(0)[0]?.kind).toBe("error");
	});

	it("collect() pairs a non-Error unhandled rejection with its in-page twin", async () => {
		const tap = createConsoleTap({ now: fixedNow });
		const main = new FakeCdp();
		await tap.attach(main, "main");

		main.emit("Runtime.exceptionThrown", {
			exceptionDetails: { text: "Uncaught (in promise)", exception: { type: "object", description: "Object" } },
		});
		main.pageBuffer = [{ kind: "exception", text: '{"code":1}', at: 1000 }];
		await tap.collect();

		expect(tap.since(0)).toHaveLength(1);
		expect(tap.since(0)[0]?.kind).toBe("exception");
	});

	it("records a thrown string by its value and pairs it with its in-page twin", async () => {
		const tap = createConsoleTap({ now: fixedNow });
		const main = new FakeCdp();
		await tap.attach(main, "main");

		main.emit("Runtime.exceptionThrown", {
			exceptionDetails: { text: "Uncaught", exception: { type: "string", value: "oops" } },
		});
		expect(tap.since(0)[0]?.text).toBe("oops");

		main.pageBuffer = [{ kind: "exception", text: "oops", at: 4000 }];
		await tap.collect();
		expect(tap.since(0)).toHaveLength(1);
	});

	it("collect() keeps an in-page entry far apart in time as its own entry", async () => {
		const tap = createConsoleTap({ now: fixedNow });
		const main = new FakeCdp();
		await tap.attach(main, "main");

		main.consoleCall("error", "first");
		main.pageBuffer = [
			{ kind: "error", text: "first", at: 1000 },
			{ kind: "error", text: "later, only in the page", at: 60_000 },
		];
		await tap.collect();

		expect(tap.since(0).map((e) => e.text)).toEqual(["first", "later, only in the page"]);
	});

	it("falls back to the subtype or type for an argument without value or description", async () => {
		const tap = createConsoleTap();
		const main = new FakeCdp();
		await tap.attach(main, "main");

		main.emit("Runtime.consoleAPICalled", {
			type: "error",
			args: [{ type: "object", subtype: "null" }, { type: "symbol" }],
		});

		expect(tap.since(0)[0]?.text).toBe("null symbol");
	});

	it("rolls back a failed attach so a retry attaches fully", async () => {
		const tap = createConsoleTap({ now: fixedNow });
		const main = new FakeCdp();
		const send = main.send.bind(main);
		let failures = 1;
		main.send = (method: string, params?: object): Promise<unknown> => {
			if (method === "Runtime.enable" && failures-- > 0) return Promise.reject(new Error("not ready"));
			return send(method, params);
		};

		await expect(tap.attach(main, "main")).rejects.toThrow("not ready");
		expect(main.listeners("Runtime.consoleAPICalled")).toBe(0);
		main.evaluated.length = 0;
		await tap.collect();
		expect(main.evaluated).toEqual([]);

		await tap.attach(main, "main");
		expect(main.listeners("Runtime.consoleAPICalled")).toBe(1);
		expect(main.evaluated).toContain(IN_PAGE_TAP);
		main.consoleCall("error", "after retry");
		expect(tap.since(0).map((e) => e.text)).toEqual(["after retry"]);
	});

	it("detach() stops recording a target and collect() no longer evaluates it", async () => {
		const tap = createConsoleTap();
		const main = new FakeCdp();
		await tap.attach(main, "main");

		tap.detach(main);
		main.consoleCall("error", "after detach");
		main.evaluated.length = 0;
		await tap.collect();

		expect(main.listeners("Runtime.consoleAPICalled")).toBe(0);
		expect(main.listeners("Runtime.exceptionThrown")).toBe(0);
		expect(main.listeners("Log.entryAdded")).toBe(0);
		expect(main.evaluated).toEqual([]);
		expect(tap.since(0)).toEqual([]);
	});
});
