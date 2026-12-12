// @vitest-environment node
/**
 * Console tap of the live harness (spec 008 T1.6, SDD ADR-7, PRD F3 AC4): CDP
 * console/exception/log events of every attached window are recorded per window
 * label, sliced per check with mark()/since(), and recorded Obsidian-core noise is
 * filtered by an allowlist. Driven by a fake CdpClient — no Obsidian.
 */
import { describe, expect, it } from "vitest";
import { createConsoleTap, IN_PAGE_DRAIN, IN_PAGE_TAP, OBSIDIAN_CORE_NOISE } from "../../obsidian-live/consoleTap";
import type { CdpClient, Rect } from "../../obsidian-live/types";

class FakeCdp implements CdpClient {
	readonly sent: { method: string; params?: object }[] = [];
	readonly evaluated: string[] = [];
	pageBuffer: unknown[] = [];
	private readonly handlers = new Map<string, ((params: unknown) => void)[]>();
	private readonly held = new Map<string, Promise<unknown>>();

	send(method: string, params?: object): Promise<unknown> {
		this.sent.push({ method, params });
		const held = this.held.get(method);
		this.held.delete(method);
		return held ?? Promise.resolve({});
	}
	/** Makes the next `send(method)` pend until the test releases or fails it. */
	hold(method: string): { release(): void; fail(message: string): void } {
		const controls = { release: (): void => {}, fail: (_message: string): void => {} };
		this.held.set(
			method,
			new Promise((resolve, reject) => {
				controls.release = () => resolve({});
				controls.fail = (message) => reject(new Error(message));
			}),
		);
		return controls;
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

	describe("OBSIDIAN_CORE_NOISE (recorded on the first host run, Obsidian 1.15.0)", () => {
		/** Verbatim from failures/4.4/console.txt and 5.9/console.txt of output/20261211-093113. */
		const VIBRATE = "Blocked call to navigator.vibrate because user hasn't tapped on the frame or any embedded frame yet: https://www.chromestatus.com/feature/5644273861001216.";
		const ZOOM = "TypeError: e.webContents.getZoomFactor is not a function\n    at tH.updateStatus (app://obsidian.md/app.js:215:13646)\n    at c (app://obsidian.md/app.js:41:38522)\n    at d (app://obsidian.md/app.js:41:38630)";

		const recorded = async (emit: (main: FakeCdp) => void): Promise<string[]> => {
			const tap = createConsoleTap();
			const main = new FakeCdp();
			await tap.attach(main, "main");
			emit(main);
			await tap.collect();
			return tap.since(0).map((e) => e.text);
		};

		it("is the default allowlist and filters Obsidian's vibrate log entry and zoom-factor exception", async () => {
			expect(
				await recorded((main) => {
					main.emit("Log.entryAdded", { entry: { level: "error", text: VIBRATE } });
					main.emit("Runtime.exceptionThrown", { exceptionDetails: { text: "Uncaught", exception: { description: ZOOM } } });
					// The in-page tap sees the same exception (window error event: e.error.stack).
					main.pageBuffer = [{ kind: "exception", text: ZOOM, at: 1 }];
				}),
			).toEqual([]);
		});

		it("still reports a Hashi entry that looks like the noise", async () => {
			const hashiZoom = "TypeError: e.webContents.getZoomFactor is not a function\n    at t.updateStatus (plugin:miyo-tomo-hashi:12:34)";
			const hashiAppFrame = ZOOM + "\n    at HashiStatus.refresh (app://obsidian.md/app.js:1:2)";
			const hashiVibrate = "[hashi] Blocked call to navigator.vibrate because user hasn't tapped on the frame or any embedded frame yet";
			const vibrateFromHashi = VIBRATE + " (hashi)";
			expect(
				await recorded((main) => {
					main.emit("Runtime.exceptionThrown", { exceptionDetails: { text: "Uncaught", exception: { description: hashiZoom } } });
					main.emit("Runtime.exceptionThrown", { exceptionDetails: { text: "Uncaught", exception: { description: hashiAppFrame } } });
					main.consoleCall("error", hashiVibrate);
					main.emit("Log.entryAdded", { entry: { level: "error", text: vibrateFromHashi } });
				}),
			).toEqual([hashiZoom, hashiAppFrame, hashiVibrate, vibrateFromHashi]);
		});

		it("still reports the zoom-factor TypeError without Obsidian's app.js frame", async () => {
			const bare = "TypeError: e.webContents.getZoomFactor is not a function";
			expect(await recorded((main) => main.emit("Runtime.exceptionThrown", { exceptionDetails: { text: "Uncaught", exception: { description: bare } } }))).toEqual([bare]);
		});

		it("holds only patterns: no string matches everything", () => {
			expect(OBSIDIAN_CORE_NOISE.length).toBe(2);
			for (const p of OBSIDIAN_CORE_NOISE) expect(p).toBeInstanceOf(RegExp);
		});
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

	it("shares one setup between concurrent attaches of the same target", async () => {
		const tap = createConsoleTap();
		const main = new FakeCdp();

		const first = tap.attach(main, "main");
		const second = tap.attach(main, "main");
		await Promise.all([first, second]);

		expect(main.listeners("Runtime.consoleAPICalled")).toBe(1);
		expect(main.sent.filter((s) => s.method === "Runtime.enable")).toHaveLength(1);
		main.consoleCall("error", "once");
		expect(tap.since(0)).toHaveLength(1);
	});

	it("rejects every concurrent attach when their shared setup fails, and a later attach retries", async () => {
		const tap = createConsoleTap();
		const main = new FakeCdp();
		const enable = main.hold("Runtime.enable");

		const first = tap.attach(main, "main");
		const second = tap.attach(main, "main");
		enable.fail("not ready");
		await Promise.all([expect(first).rejects.toThrow("not ready"), expect(second).rejects.toThrow("not ready")]);

		expect(main.listeners("Runtime.consoleAPICalled")).toBe(0);
		await tap.attach(main, "main");
		expect(main.listeners("Runtime.consoleAPICalled")).toBe(1);
		main.consoleCall("error", "after retry");
		expect(tap.since(0).map((e) => e.text)).toEqual(["after retry"]);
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

	it("collect() pairs a call mixing text and an object with its in-page twin", async () => {
		const tap = createConsoleTap({ now: fixedNow });
		const main = new FakeCdp();
		await tap.attach(main, "main");

		// console.error("failed:", { a: 1 }): CDP shows `failed: Object`, the page `failed: {"a":1}`.
		main.emit("Runtime.consoleAPICalled", {
			type: "error",
			args: [
				{ type: "string", value: "failed:" },
				{ type: "object", className: "Object", description: "Object" },
			],
		});
		main.pageBuffer = [{ kind: "error", text: 'failed: {"a":1}', at: 1500 }];
		await tap.collect();

		expect(tap.since(0).map((e) => e.text)).toEqual(["failed: Object"]);
	});

	it("collect() keeps an in-page entry far apart in time as its own entry", async () => {
		const tap = createConsoleTap({ now: fixedNow });
		const main = new FakeCdp();
		await tap.attach(main, "main");

		main.emit("Runtime.consoleAPICalled", { type: "error", args: [{ type: "object", description: "Object" }] });
		main.pageBuffer = [{ kind: "error", text: "later, only in the page", at: 60_000 }];
		await tap.collect();

		expect(tap.since(0).map((e) => e.text)).toEqual(["Object", "later, only in the page"]);
	});

	// console.assert reaches only CDP: the in-page tap hooks console.error, not console.assert.
	it.each<[string, object]>([
		["text", { type: "string", value: "assertion failed" }],
		["an Error (its stack)", { type: "object", subtype: "error", description: "Error: assertion failed\n    at x" }],
	])("collect() keeps an in-page-only error close in time to a CDP-only error rendering %s", async (_, arg) => {
		const tap = createConsoleTap({ now: fixedNow });
		const main = new FakeCdp();
		await tap.attach(main, "main");

		main.emit("Runtime.consoleAPICalled", { type: "assert", args: [arg] });
		main.pageBuffer = [{ kind: "error", text: "only the page saw this", at: 1500 }];
		await tap.collect();

		expect(tap.since(0).map((e) => e.text)).toEqual([
			expect.stringContaining("assertion failed"),
			"only the page saw this",
		]);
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

	it("detach() cancels an attach in flight: recording stops at once and the setup never registers", async () => {
		const tap = createConsoleTap();
		const main = new FakeCdp();
		const enable = main.hold("Runtime.enable");

		const attaching = tap.attach(main, "main");
		tap.detach(main);
		main.consoleCall("error", "while attaching");
		enable.release();
		await attaching;
		main.consoleCall("error", "after the setup");
		main.evaluated.length = 0;
		await tap.collect();

		const events = ["Runtime.consoleAPICalled", "Runtime.exceptionThrown", "Log.entryAdded"];
		expect(events.map((m) => main.listeners(m))).toEqual([0, 0, 0]);
		expect(main.evaluated).toEqual([]);
		expect(tap.since(0)).toEqual([]);
	});

	it("records a target re-attached while its cancelled attach is still in flight", async () => {
		const tap = createConsoleTap();
		const main = new FakeCdp();
		const cancelledEnable = main.hold("Runtime.enable");
		const cancelled = tap.attach(main, "main");
		tap.detach(main);
		const reEnable = main.hold("Runtime.enable");
		const reattached = tap.attach(main, "main");

		cancelledEnable.release();
		await cancelled;
		reEnable.release();
		await reattached;
		main.consoleCall("error", "once");
		main.evaluated.length = 0;
		await tap.collect();

		expect(main.listeners("Runtime.consoleAPICalled")).toBe(1);
		expect(main.evaluated).toEqual([IN_PAGE_DRAIN]);
		expect(tap.since(0).map((e) => e.text)).toEqual(["once"]);
	});
});
