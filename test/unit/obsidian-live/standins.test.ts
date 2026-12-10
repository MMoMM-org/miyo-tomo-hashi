// @vitest-environment node
/**
 * Stand-ins of the live harness (spec 008 T1.5): free-port policy, port holder
 * and the IDE-bridge stand-in client, the latter driven against Hashi's real
 * `WsServer` on a loopback ephemeral port.
 */
import { createServer, type Server } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { decodeFrames } from "../../../src/ide-bridge/frame";
import { WsServer } from "../../../src/ide-bridge/wsServer";
import {
	bridgeClient,
	encodeClientFrame,
	freePort,
	holdPort,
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
