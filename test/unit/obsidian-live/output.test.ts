// @vitest-environment node
/**
 * Capture of Obsidian's stdout/stderr (spec 008 T2.3, output.ts): everything goes
 * to the launch log, the last lines feed launch errors, and output that arrives
 * after the log was ended (stdio may deliver data after 'exit'; Electron helpers
 * inherit the pipes) is dropped instead of crashing the worker.
 */
import { EventEmitter } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureOutput, type LogSink } from "../../obsidian-live/output";

/** A child's stdout/stderr: emits `data` chunks. */
class FakeSource extends EventEmitter {
	send(text: string | Buffer): void {
		this.emit("data", typeof text === "string" ? Buffer.from(text, "utf8") : text);
	}
}

/** A log stream that records writes and can emit its own 'error'. */
class FakeLog extends EventEmitter implements LogSink {
	writableEnded = false;
	readonly written: string[] = [];
	write(chunk: Buffer): boolean {
		if (this.writableEnded) throw new Error("write after end");
		this.written.push(chunk.toString("utf8"));
		return true;
	}
	end(cb: () => void): this {
		this.writableEnded = true;
		queueMicrotask(cb);
		return this;
	}
}

describe("captureOutput", () => {
	it("writes every chunk to the log and keeps the last lines as the tail", () => {
		const out = new FakeSource();
		const err = new FakeSource();
		const log = new FakeLog();
		const capture = captureOutput([out, err], log, { maxLines: 2 });
		expect(capture.tail()).toBe("(no output)");
		out.send("one\ntwo\n");
		err.send("\n  \nthree\n");
		expect(log.written.join("")).toBe("one\ntwo\n\n  \nthree\n");
		expect(capture.tail()).toBe("two\nthree");
	});

	it("carries partial lines and split multi-byte characters across chunks", () => {
		const out = new FakeSource();
		const capture = captureOutput([out], new FakeLog());
		const bytes = Buffer.from("Grüße\n", "utf8");
		out.send("Plugin: ");
		out.send(bytes.subarray(0, 3)); // ends inside "ü"
		out.send(bytes.subarray(3));
		out.send("no newline yet");
		expect(capture.tail()).toBe("Plugin: Grüße\nno newline yet");
	});

	it("keeps each source's partial line apart", () => {
		const out = new FakeSource();
		const err = new FakeSource();
		const capture = captureOutput([out, err], new FakeLog());
		out.send("out-");
		err.send("err line\n");
		out.send("line\n");
		expect(capture.tail()).toBe("err line\nout-line");
	});

	it("skips missing streams", () => {
		const out = new FakeSource();
		const capture = captureOutput([null, out, undefined], new FakeLog());
		out.send("x\n");
		expect(capture.tail()).toBe("x");
	});

	it("finish() stops listening before it ends the log: late data is dropped, nothing throws", async () => {
		const out = new FakeSource();
		const log = new FakeLog();
		const capture = captureOutput([out], log);
		out.send("before\n");
		await capture.finish();
		expect(log.writableEnded).toBe(true);
		expect(out.listenerCount("data")).toBe(0);
		expect(() => out.send("after exit\n")).not.toThrow();
		expect(log.written).toEqual(["before\n"]);
		await capture.finish(); // twice is fine
	});

	it("drops data when the log was ended by someone else", () => {
		const out = new FakeSource();
		const log = new FakeLog();
		const capture = captureOutput([out], log);
		log.writableEnded = true;
		expect(() => out.send("late\n")).not.toThrow();
		expect(log.written).toEqual([]);
		expect(capture.tail()).toBe("late");
	});

	it("turns a log stream error into a warning instead of an uncaught exception", () => {
		const log = new FakeLog();
		const warn = vi.fn<(message: string) => void>();
		captureOutput([], log, { warn });
		log.emit("error", new Error("disk full"));
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("disk full"));
	});

	describe("with a real file stream", () => {
		let dir: string;
		beforeEach(async () => {
			dir = await mkdtemp(path.join(tmpdir(), "hashi-live-output-"));
		});
		afterEach(async () => {
			await rm(dir, { recursive: true, force: true });
		});

		it("survives data after finish() (no write-after-end error)", async () => {
			const file = path.join(dir, "obsidian.log");
			const log = createWriteStream(file);
			const out = new FakeSource();
			const errors: unknown[] = [];
			log.on("error", (e) => errors.push(e));
			const capture = captureOutput([out], log);
			out.send("hello\n");
			await capture.finish();
			out.send("late helper output\n");
			await new Promise((resolve) => setImmediate(resolve));
			expect(errors).toEqual([]);
			expect(await readFile(file, "utf8")).toBe("hello\n");
		});
	});
});
