// @vitest-environment jsdom
/**
 * Frozen-clock shim of the docs screenshot run (spec 008 T4.3, SDD ADR-9, PRD F6 AC2): evaluated in
 * Obsidian's main window around the executor and run-log scenes so their timestamps and durations are
 * byte-stable. The snippet strings run in jsdom here: `Date.now`, `new Date()` and `performance.now`
 * are fixed while installed, dated constructors still work, and the restore snippet puts the
 * originals back (also after a second install).
 */
import { afterEach, describe, expect, it } from "vitest";
import { CLOCK_GLOBAL, freezeClockSnippet, restoreClockSnippet } from "../../obsidian-live/docShotsPlan";

const run = <T>(expr: string): T => (0, eval)(expr) as T;
const ISO = "2026-03-14T09:30:00.000Z";
const RealDate = Date;
const realPerformanceNow = performance.now;

afterEach(() => {
	run(restoreClockSnippet());
	globalThis.Date = RealDate;
	performance.now = realPerformanceNow;
});

describe("frozen clock snippets", () => {
	it("fixes Date.now, new Date() and performance.now while installed", async () => {
		expect(run<boolean>(freezeClockSnippet(ISO))).toBe(true);
		expect(Date.now()).toBe(RealDate.parse(ISO));
		expect(new Date().toISOString()).toBe(ISO);
		expect(new Date() instanceof RealDate).toBe(true);
		const p1 = performance.now();
		await new Promise((resolve) => setTimeout(resolve, 15));
		expect(performance.now()).toBe(p1);
		expect(Date.now()).toBe(RealDate.parse(ISO));
	});

	it("keeps dated constructors and the static helpers working", () => {
		run(freezeClockSnippet(ISO));
		expect(new Date(0).toISOString()).toBe("1970-01-01T00:00:00.000Z");
		expect(new Date("2026-01-02T03:04:05Z").getTime()).toBe(RealDate.UTC(2026, 0, 2, 3, 4, 5));
		expect(Date.UTC(2026, 2, 14)).toBe(RealDate.UTC(2026, 2, 14));
		expect(Date.parse(ISO)).toBe(RealDate.parse(ISO));
		expect(typeof (Date as unknown as () => string)()).toBe("string");
	});

	it("lets subclasses of Date construct instances of the subclass while frozen", () => {
		run(freezeClockSnippet(ISO));
		class Stamp extends Date {
			label(): string {
				return `at ${this.toISOString()}`;
			}
		}
		const now = new Stamp();
		expect(now).toBeInstanceOf(Stamp);
		expect(now.label()).toBe(`at ${ISO}`);
		const dated = new Stamp(0);
		expect(dated).toBeInstanceOf(Stamp);
		expect(dated.label()).toBe("at 1970-01-01T00:00:00.000Z");
	});

	it("restores the originals and reports whether a clock was frozen", () => {
		expect(run<boolean>(restoreClockSnippet())).toBe(false);
		run(freezeClockSnippet(ISO));
		expect(run<boolean>(restoreClockSnippet())).toBe(true);
		expect(globalThis.Date).toBe(RealDate);
		expect(performance.now).toBe(realPerformanceNow);
		expect(Date.now()).not.toBe(RealDate.parse(ISO));
		expect((globalThis as Record<string, unknown>)[CLOCK_GLOBAL]).toBeUndefined();
	});

	it("a second install re-freezes over the first and one restore still gets the originals back", () => {
		run(freezeClockSnippet(ISO));
		run(freezeClockSnippet("2026-03-14T10:00:00.000Z"));
		expect(new Date().toISOString()).toBe("2026-03-14T10:00:00.000Z");
		run(restoreClockSnippet());
		expect(globalThis.Date).toBe(RealDate);
		expect(performance.now).toBe(realPerformanceNow);
	});

	it("rejects an invalid instant before touching the clock", () => {
		expect(() => freezeClockSnippet("not a date")).toThrow(/ISO/);
	});
});
