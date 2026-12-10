// @vitest-environment node
/**
 * Stand-ins of the live harness (spec 008 T1.5): free-port policy, port holder
 * and the IDE-bridge stand-in client, the latter driven against Hashi's real
 * `WsServer` on a loopback ephemeral port.
 */
import { createServer, type Server, type Socket } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { decodeFrames, encodeClose, encodePing } from "../../../src/ide-bridge/frame";
import { secWebSocketAccept } from "../../../src/ide-bridge/handshake";
import { WsServer } from "../../../src/ide-bridge/wsServer";
import {
	bridgeClient,
	encodeClientFrame,
	freePort,
	holdPort,
	isPortBusy,
	RESERVED_PORTS,
	type BridgeClient,
} from "../../obsidian-live/standins";
import { until } from "../../obsidian-live/wait";

// WsServer uses window.setTimeout/setInterval (Electron renderer timers). In the
// node environment there is no window, so alias it to globalThis for this file.
const g = globalThis as unknown as { window?: unknown };
const hadWindow = "window" in g;
beforeAll(() => {
	if (!hadWindow) g.window = globalThis;
});
afterAll(() => {
	if (!hadWindow) delete g.window;
});

const TOKEN = "hashi_standin-test-token";
const PING_MS = 20;

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	while (cleanups.length > 0) await cleanups.pop()?.();
});

function listenOn(port: number): Promise<Server> {
	return new Promise((resolve, reject) => {
		const srv = createServer();
		srv.once("error", reject);
		srv.listen(port, "127.0.0.1", () => resolve(srv));
	});
}

describe("freePort", () => {
	it("returns a bindable port >= 1024 that is not reserved", async () => {
		const port = await freePort();

		expect(port).toBeGreaterThanOrEqual(1024);
		expect(RESERVED_PORTS).not.toContain(port);
		const srv = await listenOn(port);
		await new Promise<void>((r) => srv.close(() => r()));
	});

	it("never returns 23026, 23027, a port < 1024 or an excluded port — it retries", async () => {
		const probe = vi.fn<() => Promise<number>>()
			.mockResolvedValueOnce(23026)
			.mockResolvedValueOnce(23027)
			.mockResolvedValueOnce(80)
			.mockResolvedValueOnce(40001)
			.mockResolvedValueOnce(40002);

		const port = await freePort([40001], probe);

		expect(port).toBe(40002);
		expect(probe).toHaveBeenCalledTimes(5);
	});

	it("gives up after 5 attempts", async () => {
		const probe = vi.fn<() => Promise<number>>().mockResolvedValue(23027);

		await expect(freePort([], probe)).rejects.toThrow(/5 attempts/);
		expect(probe).toHaveBeenCalledTimes(5);
	});
});

describe("holdPort", () => {
	it("occupies the port until release()", async () => {
		const port = await freePort();
		const holder = await holdPort(port);

		await expect(listenOn(port)).rejects.toMatchObject({ code: "EADDRINUSE" });

		await holder.release();
		const srv = await listenOn(port);
		await new Promise<void>((r) => srv.close(() => r()));
	});

	it("rejects when the port is already taken", async () => {
		const srv = await listenOn(0);
		cleanups.push(() => new Promise<void>((r) => srv.close(() => r())));
		const addr = srv.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;

		await expect(holdPort(port)).rejects.toMatchObject({ code: "EADDRINUSE" });
	});
});

describe("isPortBusy (007 7.1/7.2 skip when 23027 is taken, ADR-8)", () => {
	const inUse = Object.assign(new Error("listen EADDRINUSE"), { code: "EADDRINUSE" });

	it("is false when the port can be bound, and releases it again", async () => {
		const release = vi.fn<() => Promise<void>>(async () => {});
		const hold = vi.fn<(port: number) => Promise<{ release(): Promise<void> }>>(async () => ({ release }));
		expect(await isPortBusy(23027, hold)).toBe(false);
		expect(hold).toHaveBeenCalledWith(23027);
		expect(release).toHaveBeenCalledOnce();
	});

	it("is true when binding fails with EADDRINUSE", async () => {
		expect(await isPortBusy(23027, async () => Promise.reject(inUse))).toBe(true);
	});

	it("rethrows any other bind failure (a broken probe must not turn into a silent skip)", async () => {
		const denied = Object.assign(new Error("listen EACCES"), { code: "EACCES" });
		await expect(isPortBusy(23027, async () => Promise.reject(denied))).rejects.toThrow(/EACCES/);
	});

	it("detects a port really held on loopback", async () => {
		const port = await freePort();
		const held = await holdPort(port);
		cleanups.push(() => held.release());
		expect(await isPortBusy(port)).toBe(true);
		await held.release();
		expect(await isPortBusy(port)).toBe(false);
	});
});

describe("encodeClientFrame", () => {
	it("masks client frames per RFC 6455 and round-trips through Hashi's decoder", () => {
		const payload = Buffer.from("hello bridge", "utf8");
		const frame = encodeClientFrame(0xa, payload);

		expect(frame[0]).toBe(0x80 | 0xa);
		expect((frame[1] as number) & 0x80).toBe(0x80);
		expect((frame[1] as number) & 0x7f).toBe(payload.length);
		expect(frame.subarray(6).equals(payload)).toBe(false);
		const { frames, rest } = decodeFrames(frame);
		expect(rest.length).toBe(0);
		expect(frames).toEqual([{ kind: "pong", payload }]);
	});

	it("accepts the largest legal control payload (125 bytes)", () => {
		const payload = Buffer.alloc(125, 7);
		const frame = encodeClientFrame(0xa, payload);

		expect((frame[1] as number) & 0x7f).toBe(125);
		expect(decodeFrames(frame).frames).toEqual([{ kind: "pong", payload }]);
	});

	it("refuses a payload over 125 bytes — control frames cannot carry more", () => {
		expect(() => encodeClientFrame(0xa, Buffer.alloc(126))).toThrow(/125/);
	});
});

/**
 * A plain TCP server that speaks just enough of the handshake to drive the
 * client's byte buffering: it answers the upgrade with a valid 101 and then
 * hands the 101 head + any follow-up frames to `deliver`, which controls how
 * the bytes are chunked onto the wire.
 */
interface RawServer {
	port: number;
	/** Bytes the client sent after its upgrade request. */
	received(): Buffer;
}

function startRawServer(
	deliver: (socket: Socket, head: Buffer) => Promise<void> | void,
): Promise<RawServer> {
	let received = Buffer.alloc(0);
	const sockets = new Set<Socket>();
	const srv = createServer((socket) => {
		sockets.add(socket);
		socket.on("error", () => undefined);
		socket.on("close", () => sockets.delete(socket));
		let request = Buffer.alloc(0);
		let upgraded = false;
		socket.on("data", (chunk: Buffer) => {
			if (upgraded) {
				received = Buffer.concat([received, chunk]);
				return;
			}
			request = Buffer.concat([request, chunk]);
			const end = request.indexOf("\r\n\r\n");
			if (end === -1) return;
			upgraded = true;
			received = request.subarray(end + 4);
			const key = request
				.subarray(0, end)
				.toString("latin1")
				.split("\r\n")
				.find((l) => l.toLowerCase().startsWith("sec-websocket-key:"))
				?.slice("sec-websocket-key:".length)
				.trim();
			const head = Buffer.from(
				[
					"HTTP/1.1 101 Switching Protocols",
					"Upgrade: websocket",
					"Connection: Upgrade",
					`Sec-WebSocket-Accept: ${secWebSocketAccept(key ?? "")}`,
				].join("\r\n") + "\r\n\r\n",
				"latin1",
			);
			void deliver(socket, head);
		});
	});
	return new Promise((resolve, reject) => {
		srv.once("error", reject);
		srv.listen(0, "127.0.0.1", () => {
			cleanups.push(
				() =>
					new Promise<void>((r) => {
						for (const s of sockets) s.destroy();
						srv.close(() => r());
					}),
			);
			const addr = srv.address();
			resolve({
				port: typeof addr === "object" && addr ? addr.port : 0,
				received: () => received,
			});
		});
	});
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe("bridgeClient byte buffering against a raw server", () => {
	const PING_PAYLOAD = Buffer.from("keepalive", "utf8");

	async function expectOneMaskedPong(server: RawServer, client: BridgeClient): Promise<void> {
		await until(() => client.pingsAnswered >= 1, {
			timeoutMs: 2_000,
			intervalMs: 5,
			what: "the PING to be answered",
		});
		expect(client.pingsAnswered).toBe(1);
		await until(() => decodeFrames(server.received()).frames.length >= 1, {
			timeoutMs: 2_000,
			intervalMs: 5,
			what: "the PONG to reach the server",
		});
		const bytes = server.received();
		expect((bytes[1] as number) & 0x80).toBe(0x80); // masked, as RFC 6455 requires of clients
		expect(decodeFrames(bytes).frames).toEqual([{ kind: "pong", payload: PING_PAYLOAD }]);
	}

	it("handles the 101 head and a PING arriving in a single write", async () => {
		const server = await startRawServer((socket, head) => {
			socket.write(Buffer.concat([head, encodePing(PING_PAYLOAD)]));
		});

		const client = await bridgeClient(server.port, TOKEN);
		cleanups.push(() => client.close());

		expect(client.connected).toBe(true);
		await expectOneMaskedPong(server, client);
	});

	it("reassembles the 101 head and a PING split byte by byte across writes", async () => {
		const server = await startRawServer(async (socket, head) => {
			const bytes = Buffer.concat([head, encodePing(PING_PAYLOAD)]);
			for (let i = 0; i < bytes.length; i++) {
				if (socket.destroyed) return;
				socket.write(bytes.subarray(i, i + 1));
				await delay(1);
			}
		});

		const client = await bridgeClient(server.port, TOKEN);
		cleanups.push(() => client.close());

		expect(client.connected).toBe(true);
		await expectOneMaskedPong(server, client);
	});

	it("turns not connected when the server sends CLOSE", async () => {
		let serverSocket: Socket | undefined;
		const server = await startRawServer((socket, head) => {
			serverSocket = socket;
			socket.write(head);
		});
		const client = await bridgeClient(server.port, TOKEN);
		cleanups.push(() => client.close());
		expect(client.connected).toBe(true);

		serverSocket?.write(encodeClose(1000));

		await until(() => !client.connected, {
			timeoutMs: 2_000,
			intervalMs: 5,
			what: "the client to drop the connection",
		});
		await until(() => decodeFrames(server.received()).frames.length >= 1, {
			timeoutMs: 2_000,
			intervalMs: 5,
			what: "the client's CLOSE reply",
		});
		expect(decodeFrames(server.received()).frames[0]?.kind).toBe("close");
	});
});

describe("bridgeClient against Hashi's WsServer", () => {
	async function startServer(): Promise<{ server: WsServer; port: number }> {
		const server = new WsServer({
			port: 0,
			getToken: () => TOKEN,
			registry: {},
			onClientCountChange: () => undefined,
			onListenError: () => undefined,
			log: { debug: () => undefined, warn: () => undefined, error: () => undefined },
			pingIntervalMs: PING_MS,
		});
		const port = await server.listen();
		cleanups.push(() => server.stop());
		return { server, port };
	}

	function track(client: BridgeClient): BridgeClient {
		cleanups.push(() => client.close());
		return client;
	}

	it("connects with the auth header and answers PING past several intervals", async () => {
		const { server, port } = await startServer();
		const client = track(await bridgeClient(port, TOKEN));

		expect(client.connected).toBe(true);
		expect(server.clientCount()).toBe(1);

		// The server reaps a client that misses one PONG between two sweeps; four
		// answered pings span at least four sweeps.
		await until(() => client.pingsAnswered >= 4, {
			timeoutMs: 2_000,
			intervalMs: 5,
			what: "four answered pings",
		});
		expect(client.connected).toBe(true);
		expect(server.clientCount()).toBe(1);
	});

	it("reports not connected on a wrong token", async () => {
		const { server, port } = await startServer();
		const client = track(await bridgeClient(port, "wrong-token"));

		expect(client.connected).toBe(false);
		expect(server.clientCount()).toBe(0);
	});

	it("reports not connected when nothing listens", async () => {
		const port = await freePort();
		const client = track(await bridgeClient(port, TOKEN));

		expect(client.connected).toBe(false);
	});

	it("close() disconnects from the server", async () => {
		const { server, port } = await startServer();
		const client = await bridgeClient(port, TOKEN);
		expect(server.clientCount()).toBe(1);

		await client.close();

		expect(client.connected).toBe(false);
		await until(() => server.clientCount() === 0, {
			timeoutMs: 1_000,
			intervalMs: 5,
			what: "server sees the disconnect",
		});
		await client.close(); // idempotent
	});
});
