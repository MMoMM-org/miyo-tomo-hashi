// @vitest-environment node
/**
 * Per-check hooks of the live harness (spec 008 T2.3, checkHooks.ts; ADR-7,
 * PRD F3 AC4, F4 AC1): the console is marked before each check; after it the
 * new windows are attached, the in-page buffers drained BEFORE slicing, failure
 * evidence written BEFORE the UI is reset, and the check fails on new
 * unexpected error/exception/log-error entries — warnings are evidence only.
 */
import { describe, expect, it } from "vitest";
import { createCheckHooks, installCheckHooks, unexpectedEntries, type CheckSession, type HookApi } from "../../obsidian-live/checkHooks";
import type { ConsoleEntry, ConsoleKind } from "../../obsidian-live/consoleTap";
import type { EvidenceInput, EvidenceResult } from "../../obsidian-live/evidence";

const entry = (kind: ConsoleKind, text: string, window = "main"): ConsoleEntry => ({ window, kind, text, at: 0 });

/** A session whose calls are logged in order; `inPage` entries appear only once `collect()` ran. */
function fakeSession(options: { before?: ConsoleEntry[]; during?: ConsoleEntry[]; inPage?: ConsoleEntry[]; resetFails?: boolean } = {}) {
	const order: string[] = [];
	const entries: ConsoleEntry[] = [...(options.before ?? [])];
	const evidence: EvidenceInput[] = [];
	const session: CheckSession = {
		outputDir: "/out",
		console: {
			mark: () => {
				order.push("mark");
				entries.push(...(options.during ?? []));
				return (options.before ?? []).length;
			},
			collect: async () => {
				order.push("collect");
				entries.push(...(options.inPage ?? []));
			},
			since: (mark) => {
				order.push("since");
				return entries.slice(mark);
			},
		},
		driver: {
			evidenceShots: () => ({ main: async () => Buffer.from("png") }),
			diagnose: async () => ({ page: "state" }),
			resetUi: async () => {
				order.push("resetUi");
				if (options.resetFails) throw new Error("renderer gone");
				return { notices: 0, dialogs: 0, popups: 0 };
			},
		},
		syncWindows: async () => void order.push("syncWindows"),
	};
	const writeEvidence = async (input: EvidenceInput): Promise<EvidenceResult> => {
		order.push("evidence");
		evidence.push(input);
		return { dir: "/out/failures/7.4-x", relDir: "failures/7.4-x", errors: [] };
	};
	const logs: string[] = [];
	return { session, order, evidence, logs, hooks: createCheckHooks(session, { writeEvidence, log: (l) => logs.push(l) }) };
}

const TITLE = "[007 7.4] status shows 1 client";

describe("unexpectedEntries", () => {
	it("keeps error, exception and log-error; warnings are evidence only", () => {
		const all = [entry("error", "a"), entry("warn", "b"), entry("exception", "c"), entry("log-error", "d")];
		expect(unexpectedEntries(all).map((e) => e.text)).toEqual(["a", "c", "d"]);
	});
});

describe("createCheckHooks", () => {
	it("passes a clean check: syncs windows, drains before slicing, resets the UI, writes no evidence", async () => {
		const { hooks, order, evidence } = fakeSession({ during: [entry("warn", "deprecated")] });
		hooks.start();
		await hooks.finish({ title: TITLE, failed: false });
		expect(order).toEqual(["mark", "syncWindows", "collect", "since", "resetUi"]);
		expect(evidence).toEqual([]);
	});

	it("fails the check that caused a console error, listing the entry and its window, after evidence and reset", async () => {
		const { hooks, order, evidence } = fakeSession({ during: [entry("error", "Hashi boom", "settings")] });
		hooks.start();
		await expect(hooks.finish({ title: TITLE, failed: false })).rejects.toThrow(/settings error: Hashi boom/);
		expect(order.indexOf("evidence")).toBeLessThan(order.indexOf("resetUi"));
		expect(evidence[0]?.console.map((e) => e.text)).toEqual(["Hashi boom"]);
	});

	it("counts in-page-only entries (collect before since)", async () => {
		const { hooks } = fakeSession({ inPage: [entry("exception", "unhandled rejection")] });
		hooks.start();
		await expect(hooks.finish({ title: TITLE, failed: false })).rejects.toThrow(/unhandled rejection/);
	});

	it("ignores entries logged before the check's mark", async () => {
		const { hooks } = fakeSession({ before: [entry("error", "earlier check")] });
		hooks.start();
		await expect(hooks.finish({ title: TITLE, failed: false })).resolves.toBeUndefined();
	});

	it("captures evidence of a failed check (screenshots, console slice, state) BEFORE closing settings/modals", async () => {
		const { hooks, order, evidence } = fakeSession({ during: [entry("warn", "w")] });
		hooks.start();
		await hooks.finish({ title: TITLE, failed: true });
		expect(order).toEqual(["mark", "syncWindows", "collect", "since", "evidence", "resetUi"]);
		const input = evidence[0];
		expect(input?.title).toBe(TITLE);
		expect(input?.outputDir).toBe("/out");
		expect(Object.keys(input?.screenshots ?? {})).toEqual(["main"]);
		expect(input?.console.map((e) => e.kind)).toEqual(["warn"]);
		expect(await input?.state()).toEqual({ page: "state" });
	});

	it("still resets the UI and reports when writing evidence fails", async () => {
		const { session, order, logs } = fakeSession();
		const hooks = createCheckHooks(session, { writeEvidence: async () => Promise.reject(new Error("disk full")), log: (l) => logs.push(l) });
		hooks.start();
		await hooks.finish({ title: TITLE, failed: true });
		expect(order.at(-1)).toBe("resetUi");
		expect(logs.join("\n")).toMatch(/evidence.*disk full/);
	});

	it("fails the check when the UI cannot be reset (the next check would inherit it)", async () => {
		const { hooks } = fakeSession({ resetFails: true });
		hooks.start();
		await expect(hooks.finish({ title: TITLE, failed: false })).rejects.toThrow(/reset.*renderer gone/);
	});
});

describe("installCheckHooks", () => {
	it("wires beforeEach → mark and afterEach → finish with the test's title and state", async () => {
		const { session, order } = fakeSession({ during: [entry("error", "x")] });
		const registered: { before?: () => void; after?: Parameters<HookApi["afterEach"]>[0] } = {};
		const api: HookApi = {
			beforeEach: (fn) => void (registered.before = fn),
			afterEach: (fn) => void (registered.after = fn),
		};
		const evidence: string[] = [];
		installCheckHooks(session, api, { writeEvidence: async (i) => (evidence.push(i.title), { dir: "d", relDir: "d", errors: [] }), log: () => undefined });
		registered.before?.();
		await expect(registered.after?.({ task: { name: TITLE, result: { state: "fail" } } })).rejects.toThrow(/x/);
		expect(order[0]).toBe("mark");
		expect(evidence).toEqual([TITLE]);
	});

	it("accepts a getter, so the session can be launched in beforeAll after the hooks are registered", async () => {
		let session: CheckSession | undefined;
		const registered: { before?: () => void; after?: Parameters<HookApi["afterEach"]>[0] } = {};
		installCheckHooks(() => session as CheckSession, { beforeEach: (fn) => void (registered.before = fn), afterEach: (fn) => void (registered.after = fn) });
		const late = fakeSession();
		session = late.session;
		registered.before?.();
		await registered.after?.({ task: { name: TITLE, result: { state: "pass" } } });
		expect(late.order).toEqual(["mark", "syncWindows", "collect", "since", "resetUi"]);
	});
});
