// @vitest-environment node
// Ported from MMoMM-org/obsidian-manabi test/live-unit/cdp.test.ts and test/live/cdp.socket.test.ts (MIT).
// Changes: event-bus tests (spec 008 ADR-7), screenshot(clip) signature, IME tests dropped, the
// real-WebSocket tests run in the unit suite (Node 24 global WebSocket against a local fake endpoint).
/**
 * CDP client of the live harness (spec 008 T1.2, SDD CdpClient): request/response
 * matching, `Runtime.evaluate` values and exceptions, the event bus the console
 * tap subscribes to, timeouts, a closed socket, and target discovery.
 */
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
	CdpClient,
	CdpError,
	connectWebSocket,
	listTargets,
	pickWorkspaceTarget,
	type CdpTarget,
	type CdpTransport,
} from "../../obsidian-live/cdp";
import type { CdpClient as CdpClientContract } from "../../obsidian-live/types";

interface Sent {
	id: number;
	method: string;
	params?: Record<string, unknown>;
}

/** An in-memory transport: `reply` maps each request to a response body (or nothing, to stay silent). */
function fakeTransport(reply: (msg: Sent) => Record<string, unknown> | undefined) {
	const sent: Sent[] = [];
	let onMessage: (text: string) => void = () => undefined;
	let onClose: (reason: string) => void = () => undefined;
	let closed = false;
	const transport: CdpTransport = {
		send(text) {
			const msg = JSON.parse(text) as Sent;
			sent.push(msg);
			const body = reply(msg);
			if (body !== undefined) queueMicrotask(() => onMessage(JSON.stringify({ id: msg.id, ...body })));
		},
		onMessage(cb) {
			onMessage = cb;
		},
		onClose(cb) {
			onClose = cb;
		},
		close() {
			closed = true;
		},
	};
	return {
		transport,
		sent,
		isClosed: () => closed,
		emit: (text: string) => onMessage(text),
		event: (method: string, params: unknown) => onMessage(JSON.stringify({ method, params })),
		drop: (reason: string) => onClose(reason),
	};
}

describe("CdpClient", () => {
	it("satisfies the shared CdpClient contract of types.ts", () => {
		const contract: CdpClientContract = new CdpClient(fakeTransport(() => undefined).transport);
		expect(typeof contract.on).toBe("function");
	});

	it("sends Runtime.evaluate with awaitPromise and returnByValue and resolves the value", async () => {
		const fake = fakeTransport(() => ({ result: { result: { type: "number", value: 42 } } }));
		const cdp = new CdpClient(fake.transport);

		await expect(cdp.evaluate<number>("6 * 7")).resolves.toBe(42);
		expect(fake.sent).toEqual([
			{ id: 1, method: "Runtime.evaluate", params: { expression: "6 * 7", awaitPromise: true, returnByValue: true } },
		]);
	});

	it("resolves undefined for an expression without a value", async () => {
		const fake = fakeTransport(() => ({ result: { result: { type: "undefined" } } }));
		await expect(new CdpClient(fake.transport).evaluate("void 0")).resolves.toBeUndefined();
	});

	it("rejects with the exception description when the expression throws", async () => {
		const fake = fakeTransport(() => ({
			result: {
				result: { type: "object", subtype: "error" },
				exceptionDetails: { text: "Uncaught", exception: { description: "Error: boom\n    at <anonymous>:1:7" } },
			},
		}));

		const failure = new CdpClient(fake.transport).evaluate("throw new Error('boom')");

		await expect(failure).rejects.toThrow(CdpError);
		await expect(failure).rejects.toThrow(/Error: boom/);
	});

	it("rejects with the exception text when no description is given", async () => {
		const fake = fakeTransport(() => ({ result: { result: { type: "undefined" }, exceptionDetails: { text: "Uncaught (in promise)" } } }));
		await expect(new CdpClient(fake.transport).evaluate("Promise.reject()")).rejects.toThrow(/Uncaught \(in promise\)/);
	});

	it("rejects on a protocol error naming the method", async () => {
		const fake = fakeTransport(() => ({ error: { code: -32601, message: "'Foo.bar' wasn't found" } }));
		await expect(new CdpClient(fake.transport).send("Foo.bar")).rejects.toThrow(/Foo\.bar.*wasn't found/);
	});

	it("passes params through and omits them when none are given", async () => {
		const fake = fakeTransport(() => ({ result: {} }));
		const cdp = new CdpClient(fake.transport);

		await cdp.send("Runtime.enable");
		await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });

		expect(fake.sent).toEqual([
			{ id: 1, method: "Runtime.enable" },
			{ id: 2, method: "Emulation.setFocusEmulationEnabled", params: { enabled: true } },
		]);
	});

	it("matches responses to requests by id when they arrive out of order", async () => {
		const fake = fakeTransport(() => undefined);
		const cdp = new CdpClient(fake.transport);
		const first = cdp.send("A.one");
		const second = cdp.send("A.two");

		fake.emit(JSON.stringify({ id: 2, result: { n: 2 } }));
		fake.event("Runtime.consoleAPICalled", {});
		fake.emit(JSON.stringify({ id: 1, result: { n: 1 } }));

		await expect(first).resolves.toEqual({ n: 1 });
		await expect(second).resolves.toEqual({ n: 2 });
	});

	it("ignores malformed messages and answers to unknown ids", async () => {
		const fake = fakeTransport(() => undefined);
		const cdp = new CdpClient(fake.transport);
		const call = cdp.send("A.one");

		fake.emit("not json");
		fake.emit(JSON.stringify({ id: 99, result: {} }));
		fake.emit(JSON.stringify({ id: 1, result: "ok" }));

		await expect(call).resolves.toBe("ok");
	});

	it("rejects a call that gets no answer within its timeout", async () => {
		const fake = fakeTransport(() => undefined);
		await expect(new CdpClient(fake.transport).evaluate("new Promise(() => {})", { timeoutMs: 20 })).rejects.toThrow(/timed out after 20 ms/);
	});

	it("rejects pending calls when the socket closes and refuses new ones", async () => {
		const fake = fakeTransport(() => undefined);
		const cdp = new CdpClient(fake.transport);
		const pending = cdp.send("A.wait");

		fake.drop("socket closed by peer");

		await expect(pending).rejects.toThrow(/socket closed by peer/);
		await expect(cdp.send("A.after")).rejects.toThrow(/closed/);
	});

	it("rejects at once, without a pending entry or timer, when the transport cannot send", async () => {
		const fake = fakeTransport(() => ({ result: {} }));
		const throwing: CdpTransport = {
			...fake.transport,
			send() {
				throw new Error("InvalidStateError: still CONNECTING");
			},
		};
		const cdp = new CdpClient(throwing, 60_000);

		await expect(cdp.send("A.early")).rejects.toThrow(/A\.early: send failed: InvalidStateError: still CONNECTING/);
		cdp.close();
		expect(fake.isClosed()).toBe(true);
	});

	it("keeps the socket's close reason when close() follows", async () => {
		const fake = fakeTransport(() => undefined);
		const cdp = new CdpClient(fake.transport);
		fake.drop("code 1006");

		cdp.close();

		await expect(cdp.send("A.after")).rejects.toThrow(/CDP socket closed: code 1006/);
	});

	it("close() rejects pending calls and closes the transport", async () => {
		const fake = fakeTransport(() => undefined);
		const cdp = new CdpClient(fake.transport);
		const pending = cdp.send("A.wait");

		cdp.close();

		await expect(pending).rejects.toThrow(/closed/);
		expect(fake.isClosed()).toBe(true);
	});

	it("screenshot() returns the decoded PNG bytes", async () => {
		const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
		const fake = fakeTransport(() => ({ result: { data: png.toString("base64") } }));

		const bytes = await new CdpClient(fake.transport).screenshot();

		expect(Buffer.compare(bytes, png)).toBe(0);
		expect(fake.sent[0]).toEqual({ id: 1, method: "Page.captureScreenshot", params: { format: "png" } });
	});

	it("screenshot(clip) captures only that rectangle, in CSS pixels at scale 1", async () => {
		const fake = fakeTransport(() => ({ result: { data: "" } }));

		await new CdpClient(fake.transport).screenshot({ x: 10, y: 20, width: 300, height: 150 });

		expect(fake.sent[0]).toEqual({
			id: 1,
			method: "Page.captureScreenshot",
			params: { format: "png", clip: { x: 10, y: 20, width: 300, height: 150, scale: 1 } },
		});
	});

	it("pressKey() sends keyDown with text, or a shortcut as rawKeyDown without text", async () => {
		const fake = fakeTransport(() => ({ result: {} }));
		const cdp = new CdpClient(fake.transport);

		await cdp.pressKey({ key: "Enter", code: "Enter", keyCode: 13, text: "\r" });
		await cdp.pressKey({ key: "Enter", code: "Enter", keyCode: 13, text: "\r", modifiers: 4 });

		expect(fake.sent.map((m) => [m.method, m.params])).toEqual([
			["Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", modifiers: 0 }],
			["Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 0 }],
			["Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 4 }],
			["Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 4 }],
		]);
	});

	it("insertText() commits text through the Input domain", async () => {
		const fake = fakeTransport(() => ({ result: {} }));
		await new CdpClient(fake.transport).insertText("hello");
		expect(fake.sent[0]).toEqual({ id: 1, method: "Input.insertText", params: { text: "hello" } });
	});
});

describe("CdpClient event bus (ADR-7)", () => {
	it("delivers events of the subscribed method with their params", () => {
		const fake = fakeTransport(() => undefined);
		const cdp = new CdpClient(fake.transport);
		const seen: unknown[] = [];
		cdp.on("Runtime.consoleAPICalled", (params) => seen.push(params));

		fake.event("Runtime.consoleAPICalled", { type: "error", args: [{ type: "string", value: "boom" }] });
		fake.event("Log.entryAdded", { entry: { level: "error" } });

		expect(seen).toEqual([{ type: "error", args: [{ type: "string", value: "boom" }] }]);
	});

	it("delivers to every subscriber of a method", () => {
		const fake = fakeTransport(() => undefined);
		const cdp = new CdpClient(fake.transport);
		const seen: string[] = [];
		cdp.on("Runtime.exceptionThrown", () => seen.push("a"));
		cdp.on("Runtime.exceptionThrown", () => seen.push("b"));

		fake.event("Runtime.exceptionThrown", {});

		expect(seen).toEqual(["a", "b"]);
	});

	it("stops delivery after the returned unsubscribe is called, leaving other subscribers", () => {
		const fake = fakeTransport(() => undefined);
		const cdp = new CdpClient(fake.transport);
		const seen: string[] = [];
		const offA = cdp.on("Log.entryAdded", () => seen.push("a"));
		cdp.on("Log.entryAdded", () => seen.push("b"));

		fake.event("Log.entryAdded", {});
		offA();
		offA();
		fake.event("Log.entryAdded", {});

		expect(seen).toEqual(["a", "b", "b"]);
	});

	it("keeps delivering and answering calls when a subscriber throws", async () => {
		const fake = fakeTransport(() => undefined);
		const cdp = new CdpClient(fake.transport);
		const seen: string[] = [];
		cdp.on("Log.entryAdded", () => {
			throw new Error("listener bug");
		});
		cdp.on("Log.entryAdded", () => seen.push("second"));
		const call = cdp.send("A.one");

		fake.event("Log.entryAdded", {});
		fake.emit(JSON.stringify({ id: 1, result: "ok" }));

		expect(seen).toEqual(["second"]);
		await expect(call).resolves.toBe("ok");
	});

	it("an event does not settle a pending call", async () => {
		const fake = fakeTransport(() => undefined);
		const cdp = new CdpClient(fake.transport);
		let settled = false;
		void cdp.send("A.one", undefined, { timeoutMs: 50 }).then(
			() => (settled = true),
			() => undefined,
		);

		fake.event("A.one", {});
		await new Promise((resolve) => setTimeout(resolve, 5));

		expect(settled).toBe(false);
	});
});

const target = (over: Partial<CdpTarget>): CdpTarget => ({
	id: "t",
	type: "page",
	title: "Vault - Obsidian",
	url: "app://obsidian.md/index.html",
	webSocketDebuggerUrl: "ws://127.0.0.1:1/devtools/page/t",
	...over,
});

describe("pickWorkspaceTarget", () => {
	it("picks the vault window page, not workers, the vault chooser or devtools", () => {
		const vault = target({ id: "vault" });
		const picked = pickWorkspaceTarget([
			target({ id: "worker", type: "service_worker" }),
			target({ id: "starter", url: "app://obsidian.md/starter.html" }),
			target({ id: "devtools", url: "devtools://devtools/bundled/inspector.html" }),
			vault,
		]);
		expect(picked).toBe(vault);
	});

	it("returns null while no vault window is attachable", () => {
		expect(pickWorkspaceTarget([target({ webSocketDebuggerUrl: undefined }), target({ url: "app://obsidian.md/starter.html" })])).toBeNull();
	});
});

describe("listTargets", () => {
	let server: Server | null = null;
	afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

	function serve(handler: (url: string) => [number, string]): Promise<number> {
		server = createServer((req, res) => {
			const [status, body] = handler(req.url ?? "");
			res.writeHead(status, { "content-type": "application/json" });
			res.end(body);
		});
		return new Promise((resolve) => server?.listen(0, "127.0.0.1", () => resolve((server?.address() as AddressInfo).port)));
	}

	it("reads the targets from /json/list", async () => {
		const targets = [target({ id: "a" })];
		const port = await serve((url) => (url === "/json/list" ? [200, JSON.stringify(targets)] : [404, "{}"]));
		await expect(listTargets(port)).resolves.toEqual(targets);
	});

	it("rejects on a non-200 answer", async () => {
		const port = await serve(() => [500, "{}"]);
		await expect(listTargets(port)).rejects.toThrow(/HTTP 500/);
	});

	it("rejects when nothing listens on the port", async () => {
		const port = await serve(() => [200, "[]"]);
		await new Promise<void>((resolve) => server?.close(() => resolve()));
		server = null;
		await expect(listTargets(port)).rejects.toThrow();
	});
});

// --- over a real WebSocket: Node's global WebSocket against a minimal local RFC 6455 endpoint ---

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** Server → client text frame (unmasked). */
function encodeFrame(text: string): Buffer {
	const payload = Buffer.from(text, "utf8");
	const length = payload.length;
	if (length < 126) return Buffer.concat([Buffer.from([0x81, length]), payload]);
	const header = Buffer.from([0x81, 126, 0, 0]);
	header.writeUInt16BE(length, 2);
	return Buffer.concat([header, payload]);
}

/** Client → server frames (always masked); returns the decoded messages and the unread rest. */
function decodeFrames(buffer: Buffer): { messages: { opcode: number; text: string }[]; rest: Buffer } {
	const messages: { opcode: number; text: string }[] = [];
	let offset = 0;
	while (buffer.length - offset >= 2) {
		const opcode = (buffer[offset] ?? 0) & 0x0f;
		let length = (buffer[offset + 1] ?? 0) & 0x7f;
		let head = offset + 2;
		if (length === 126) {
			if (buffer.length < head + 2) break;
			length = buffer.readUInt16BE(head);
			head += 2;
		}
		if (buffer.length < head + 4 + length) break;
		const mask = buffer.subarray(head, head + 4);
		const payload = Buffer.from(buffer.subarray(head + 4, head + 4 + length));
		for (let i = 0; i < payload.length; i++) payload[i] = (payload[i] ?? 0) ^ (mask[i % 4] ?? 0);
		messages.push({ opcode, text: payload.toString("utf8") });
		offset = head + 4 + length;
	}
	return { messages, rest: buffer.subarray(offset) };
}

interface FakeDevtools {
	port: number;
	sockets: Socket[];
}

/**
 * A DevTools endpoint: `/json/list` with a chooser and a vault page; over the
 * socket it answers `Runtime.evaluate` of `<n> * <m>`, throws for anything else,
 * and emits a `Runtime.consoleAPICalled` event before every answer.
 */
function startFakeDevtools(server: Server): Promise<FakeDevtools> {
	const sockets: Socket[] = [];
	server.on("request", (req, res) => {
		const port = (server.address() as AddressInfo).port;
		const targets = [
			{ id: "chooser", type: "page", title: "Obsidian", url: "app://obsidian.md/starter.html", webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/chooser` },
			{ id: "vault", type: "page", title: "Vault - Obsidian", url: "app://obsidian.md/index.html", webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/vault` },
		];
		res.writeHead(req.url === "/json/list" ? 200 : 404, { "content-type": "application/json" });
		res.end(JSON.stringify(req.url === "/json/list" ? targets : {}));
	});
	server.on("upgrade", (req, socket: Socket) => {
		sockets.push(socket);
		const accept = createHash("sha1").update(`${String(req.headers["sec-websocket-key"])}${WS_GUID}`).digest("base64");
		socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
		let pending: Buffer = Buffer.alloc(0);
		socket.on("data", (chunk: Buffer) => {
			const { messages, rest } = decodeFrames(Buffer.concat([pending, chunk]));
			pending = rest;
			for (const { opcode, text } of messages) {
				if (opcode === 0x8) {
					socket.end(Buffer.from([0x88, 0]));
					continue;
				}
				if (opcode !== 0x1) continue;
				const msg = JSON.parse(text) as { id: number; method: string; params: { expression: string } };
				const product = /^(\d+) \* (\d+)$/.exec(msg.params.expression);
				const result = product
					? { result: { type: "number", value: Number(product[1]) * Number(product[2]) } }
					: { result: { type: "object" }, exceptionDetails: { text: "Uncaught", exception: { description: "ReferenceError: nope is not defined" } } };
				socket.write(encodeFrame(JSON.stringify({ method: "Runtime.consoleAPICalled", params: { type: "log", expression: msg.params.expression } })));
				socket.write(encodeFrame(JSON.stringify({ id: msg.id, result })));
			}
		});
	});
	return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ port: (server.address() as AddressInfo).port, sockets })));
}

describe("CDP over a real WebSocket", () => {
	let server: Server;
	let devtools: FakeDevtools | undefined;
	let cdp: CdpClient | null = null;

	afterEach(async () => {
		cdp?.close();
		cdp = null;
		for (const s of devtools?.sockets ?? []) s.destroy();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	async function connect(): Promise<CdpClient> {
		server = createServer();
		devtools = await startFakeDevtools(server);
		const picked = pickWorkspaceTarget(await listTargets(devtools.port));
		expect(picked?.id).toBe("vault");
		cdp = new CdpClient(await connectWebSocket(picked?.webSocketDebuggerUrl ?? ""));
		return cdp;
	}

	it("discovers the vault window and evaluates in it", async () => {
		const client = await connect();
		await expect(client.evaluate<number>("6 * 7")).resolves.toBe(42);
		await expect(client.evaluate<number>("300 * 300")).resolves.toBe(90_000);
	});

	it("delivers events received on the socket to subscribers", async () => {
		const client = await connect();
		const seen: unknown[] = [];
		client.on("Runtime.consoleAPICalled", (params) => seen.push(params));

		await client.evaluate("6 * 7");

		expect(seen).toEqual([{ type: "log", expression: "6 * 7" }]);
	});

	it("rejects an evaluation that throws in the page", async () => {
		const client = await connect();
		await expect(client.evaluate("nope")).rejects.toThrow(/ReferenceError: nope is not defined/);
	});

	it("rejects pending calls when the endpoint drops the socket", async () => {
		const client = await connect();
		for (const s of devtools?.sockets ?? []) s.destroy();
		await expect(client.evaluate("6 * 7", { timeoutMs: 5_000 })).rejects.toThrow(/closed/);
	});

	it("fails to connect to a port where nothing listens", async () => {
		server = createServer();
		devtools = await startFakeDevtools(server);
		const dead = devtools.port;
		await new Promise<void>((resolve) => server.close(() => resolve()));
		server = createServer();
		server.listen(0);
		await expect(connectWebSocket(`ws://127.0.0.1:${dead}/devtools/page/x`, 2_000)).rejects.toThrow();
	});
});
