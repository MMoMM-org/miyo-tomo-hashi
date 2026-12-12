/**
 * Host-side stand-ins of the live harness (spec 008, ADR-8, PRD F3 AC2 / F7 AC1).
 *
 * Why this file exists: several 007 rows need a condition that the owner's real
 * machine must not provide — a connected IDE-bridge client, or an occupied
 * port — and every seed needs a bridge port that never collides with the
 * owner's own Kado (23026) or Hashi bridge (23027). These helpers create those
 * conditions locally and are started/stopped per check.
 *
 * `bridgeClient` is a raw `node:net` HTTP upgrade (the DOM-typed global
 * `WebSocket` cannot send the `x-claude-code-ide-authorization` header) built
 * on Hashi's pure `src/ide-bridge/frame|handshake` modules — no `obsidian`
 * import, so jiti scripts can load it too (ADR-3).
 */
import { randomBytes } from "node:crypto";
import { createConnection, createServer, type Socket } from "node:net";

import { decodeFrames } from "../../src/ide-bridge/frame";
import { secWebSocketAccept } from "../../src/ide-bridge/handshake";

/** Kado's MCP port and Hashi's default bridge port — owned by the host. */
export const RESERVED_PORTS: readonly number[] = [23026, 23027];

const LOOPBACK = "127.0.0.1";
const MAX_ATTEMPTS = 5;
const HANDSHAKE_TIMEOUT_MS = 5_000;
const AUTH_HEADER = "x-claude-code-ide-authorization";

const OP_CLOSE = 0x8;
const OP_PONG = 0xa;
/** RFC 6455 §5.5: control frame payloads are at most 125 bytes. */
const MAX_CONTROL_PAYLOAD = 125;

/** Bind port 0 on loopback, read the assigned port, close. */
function probeEphemeralPort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const srv = createServer();
		srv.once("error", reject);
		srv.listen(0, LOOPBACK, () => {
			const addr = srv.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			srv.close(() => resolve(port));
		});
	});
}

/**
 * A loopback port that is free right now: ≥ 1024, never 23026/23027 nor one of
 * `exclude`. Retries up to 5 times. `probe` is injectable for tests only.
 */
export async function freePort(
	exclude: readonly number[] = [],
	probe: () => Promise<number> = probeEphemeralPort,
): Promise<number> {
	for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
		const port = await probe();
		if (port >= 1024 && !RESERVED_PORTS.includes(port) && !exclude.includes(port)) {
			return port;
		}
	}
	throw new Error(`freePort: no usable port after ${MAX_ATTEMPTS} attempts`);
}

/** Occupy `port` on loopback until `release()`; rejects (e.g. EADDRINUSE) if taken. */
export function holdPort(port: number): Promise<{ release(): Promise<void> }> {
	return new Promise((resolve, reject) => {
		const srv = createServer((socket) => socket.destroy());
		srv.once("error", reject);
		srv.listen(port, LOOPBACK, () => {
			srv.removeListener("error", reject);
			let released: Promise<void> | null = null;
			resolve({
				release: () => (released ??= new Promise<void>((r) => srv.close(() => r()))),
			});
		});
	});
}

/**
 * Whether `port` is taken on loopback right now (007 7.1/7.2 skip on a busy
 * 23027, ADR-8): binds it with `hold` and releases it at once. Only EADDRINUSE
 * means busy; any other bind failure is rethrown, so a broken probe fails the
 * check instead of skipping it. `hold` is injectable for tests only.
 */
export async function isPortBusy(port: number, hold: (port: number) => Promise<{ release(): Promise<void> }> = holdPort): Promise<boolean> {
	let held: { release(): Promise<void> };
	try {
		held = await hold(port);
	} catch (err) {
		if ((err as { code?: unknown }).code === "EADDRINUSE") return true;
		throw err;
	}
	await held.release();
	return false;
}

/**
 * A masked client→server control frame (RFC 6455 §5.3: clients MUST mask). FIN
 * set. The stand-in only sends PONG and CLOSE, whose payload §5.5 caps at 125
 * bytes, so there is no extended-length branch.
 */
export function encodeClientFrame(opcode: number, payload: Buffer = Buffer.alloc(0)): Buffer {
	const len = payload.length;
	if (len > MAX_CONTROL_PAYLOAD) {
		throw new Error(`encodeClientFrame: control payload ${len} > ${MAX_CONTROL_PAYLOAD} bytes`);
	}
	const header = Buffer.from([0x80 | opcode, 0x80 | len]);
	const maskKey = randomBytes(4);
	const masked = Buffer.alloc(len);
	for (let i = 0; i < len; i++) {
		masked[i] = (payload[i] as number) ^ (maskKey[i % 4] as number);
	}
	return Buffer.concat([header, maskKey, masked]);
}

export interface BridgeClient {
	/** True after a valid 101 upgrade, until the socket closes. */
	readonly connected: boolean;
	/** PINGs answered with a PONG so far (diagnostics, keepalive checks). */
	readonly pingsAnswered: number;
	/** Send CLOSE and wait for the socket to close. Idempotent. */
	close(): Promise<void>;
}

/**
 * Connect to Hashi's IDE bridge on loopback `port` with `token` in the auth
 * header, like Claude Code does. Never rejects: a refused connection, a 401 or
 * a bad accept value resolve with `connected: false`. Answers every PING.
 */
export function bridgeClient(port: number, token: string): Promise<BridgeClient> {
	const key = randomBytes(16).toString("base64");
	const socket: Socket = createConnection({ host: LOOPBACK, port });
	let connected = false;
	let pingsAnswered = 0;
	let closed = false;
	const closedPromise = new Promise<void>((r) => socket.once("close", () => r()));

	const client: BridgeClient = {
		get connected() {
			return connected;
		},
		get pingsAnswered() {
			return pingsAnswered;
		},
		async close() {
			if (!closed && connected) {
				try {
					socket.write(encodeClientFrame(OP_CLOSE));
				} catch {
					/* socket already torn down */
				}
			}
			connected = false;
			socket.end();
			socket.destroy();
			await closedPromise;
		},
	};

	return new Promise((resolve) => {
		let settled = false;
		const settle = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(client);
		};
		const timer = setTimeout(() => {
			socket.destroy();
			settle();
		}, HANDSHAKE_TIMEOUT_MS);

		let head = Buffer.alloc(0);
		let frameBuf: Buffer = Buffer.alloc(0);
		let upgraded = false;

		socket.on("connect", () => {
			socket.write(
				[
					"GET / HTTP/1.1",
					`Host: ${LOOPBACK}:${port}`,
					"Upgrade: websocket",
					"Connection: Upgrade",
					`Sec-WebSocket-Key: ${key}`,
					"Sec-WebSocket-Version: 13",
					`${AUTH_HEADER}: ${token}`,
				].join("\r\n") + "\r\n\r\n",
			);
		});

		socket.on("data", (chunk: Buffer) => {
			if (!upgraded) {
				head = Buffer.concat([head, chunk]);
				const end = head.indexOf("\r\n\r\n");
				if (end === -1) return;
				const lines = head.subarray(0, end).toString("latin1").split("\r\n");
				const accept = lines
					.find((l) => l.toLowerCase().startsWith("sec-websocket-accept:"))
					?.slice("sec-websocket-accept:".length)
					.trim();
				if (!/^HTTP\/1\.1 101\b/.test(lines[0] ?? "") || accept !== secWebSocketAccept(key)) {
					socket.destroy();
					settle();
					return;
				}
				upgraded = true;
				connected = true;
				frameBuf = head.subarray(end + 4);
				settle();
			} else {
				frameBuf = Buffer.concat([frameBuf, chunk]);
			}

			const { frames, rest } = decodeFrames(frameBuf);
			frameBuf = rest;
			for (const frame of frames) {
				if (frame.kind === "ping") {
					socket.write(encodeClientFrame(OP_PONG, frame.payload));
					pingsAnswered++;
				} else if (frame.kind === "close") {
					connected = false;
					socket.end(encodeClientFrame(OP_CLOSE));
				}
			}
		});

		socket.on("error", () => {
			/* surfaced as connected=false via 'close' */
		});
		socket.on("close", () => {
			closed = true;
			connected = false;
			settle();
		});
	});
}
