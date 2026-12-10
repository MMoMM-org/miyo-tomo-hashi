/**
 * Capture of Obsidian's stdout/stderr for one live launch (spec 008 T2.3).
 *
 * Why this file exists: harness.ts writes Obsidian's output into the run's log
 * file (never the terminal) and quotes its last lines in launch errors. Pipes
 * may still deliver data after the child's 'exit' (Electron helper processes
 * inherit them), and a write to an ended WriteStream emits an 'error' that,
 * without a listener, crashes the vitest worker. This module owns that edge:
 * `finish()` stops listening before it ends the log, late writes are dropped,
 * and a log stream error becomes a warning. Pure enough to unit-test with fakes.
 */
import { StringDecoder } from "node:string_decoder";

/** A child's stdout or stderr. */
export interface OutputSource {
	on(event: "data", cb: (chunk: Buffer) => void): unknown;
	removeListener(event: "data", cb: (chunk: Buffer) => void): unknown;
}

/** The launch log (a `fs.WriteStream`). */
export interface LogSink {
	readonly writableEnded: boolean;
	write(chunk: Buffer): unknown;
	end(cb: () => void): unknown;
	on(event: "error", cb: (error: Error) => void): unknown;
}

export interface OutputCapture {
	/** The last complete lines plus any unfinished line, for launch errors. */
	tail(): string;
	/** Stops listening, then ends the log; resolves once the log is flushed. Safe to call twice. */
	finish(): Promise<void>;
}

export interface CaptureOptions {
	maxLines?: number;
	warn?: (message: string) => void;
}

export function captureOutput(sources: ReadonlyArray<OutputSource | null | undefined>, log: LogSink, options: CaptureOptions = {}): OutputCapture {
	const maxLines = options.maxLines ?? 40;
	const warn = options.warn ?? ((message: string) => console.warn(message));
	log.on("error", (error) => warn(`[obsidian-live] Obsidian log could not be written: ${error.message}`));

	const lines: string[] = [];
	const pending = new Map<OutputSource, string>();
	const detach: Array<() => void> = [];

	for (const source of sources) {
		if (!source) continue;
		const decoder = new StringDecoder("utf8");
		pending.set(source, "");
		const onData = (chunk: Buffer): void => {
			if (!log.writableEnded) log.write(chunk);
			const parts = ((pending.get(source) ?? "") + decoder.write(chunk)).split("\n");
			pending.set(source, parts.pop() ?? "");
			lines.push(...parts.filter((line) => line.trim() !== ""));
			lines.splice(0, Math.max(0, lines.length - maxLines));
		};
		source.on("data", onData);
		detach.push(() => source.removeListener("data", onData));
	}

	let finished: Promise<void> | null = null;
	return {
		tail() {
			const all = [...lines, ...[...pending.values()].filter((line) => line.trim() !== "")].slice(-maxLines);
			return all.length === 0 ? "(no output)" : all.join("\n");
		},
		finish() {
			finished ??= new Promise<void>((resolve) => {
				for (const off of detach.splice(0)) off();
				if (log.writableEnded) resolve();
				else log.end(resolve);
			});
			return finished;
		},
	};
}
