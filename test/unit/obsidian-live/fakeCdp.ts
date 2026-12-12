/**
 * Fake CDP target for the live harness unit tests (spec 008 T2.2).
 *
 * Why this file exists: the driver, input and capture code talk to one or two
 * CDP targets (main window, settings window); the tests need to see which
 * command went to which target and to answer evaluations by snippet. A fake
 * of the `CdpClient` contract (types.ts) — never the real transport.
 */
import type { CdpClient, Rect } from "../../obsidian-live/types";

export interface SentCommand {
	method: string;
	params?: object;
}

export interface FakeCdp extends CdpClient {
	readonly label: string;
	readonly sent: SentCommand[];
	readonly evaluated: string[];
	readonly shots: (Rect | undefined)[];
	closed: boolean;
	/** The commands of one method, in order. */
	commands(method: string): object[];
}

export interface FakeCdpOptions {
	/** Answers `evaluate`; throw to simulate an evaluation failure. */
	evaluate?: (expr: string) => unknown;
	/** Answers `send` (default: `{}`). */
	send?: (method: string, params?: object) => unknown;
	screenshot?: (clip?: Rect) => Buffer;
}

export function fakeCdp(label: string, options: FakeCdpOptions = {}): FakeCdp {
	const sent: SentCommand[] = [];
	const evaluated: string[] = [];
	const shots: (Rect | undefined)[] = [];
	const fake: FakeCdp = {
		label,
		sent,
		evaluated,
		shots,
		closed: false,
		commands: (method) => sent.filter((c) => c.method === method).map((c) => c.params ?? {}),
		async send(method, params) {
			sent.push(params === undefined ? { method } : { method, params });
			return options.send ? options.send(method, params) : {};
		},
		async evaluate<T>(expr: string): Promise<T> {
			evaluated.push(expr);
			return (options.evaluate ? options.evaluate(expr) : undefined) as T;
		},
		on: () => () => undefined,
		async screenshot(clip?: Rect) {
			shots.push(clip);
			return options.screenshot ? options.screenshot(clip) : Buffer.from(label);
		},
		close() {
			fake.closed = true;
		},
	};
	return fake;
}
