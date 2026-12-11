// @vitest-environment node
/**
 * Per-check hooks of the live harness (spec 008 T2.3, checkHooks.ts; ADR-7,
 * PRD F3 AC4, F4 AC1): the console is marked before each check; after it the
 * new windows are attached, the in-page buffers drained BEFORE slicing, failure
 * evidence written BEFORE the UI is reset, and the check fails on new
 * unexpected error/exception/log-error entries — warnings are evidence only.
 */
import { describe, expect, it } from "vitest";
import {
	createCheckHooks,
	installCheckHooks,
	undoAfter,
	unexpectedEntries,
	useTheme,
	type CheckSession,
	type HookApi,
	type OnTestFinished,
	type ThemeSession,
} from "../../obsidian-live/checkHooks";
import type { ConsoleEntry, ConsoleKind } from "../../obsidian-live/consoleTap";
import type { EvidenceInput, EvidenceResult } from "../../obsidian-live/evidence";

const entry = (kind: ConsoleKind, text: string, window = "main"): ConsoleEntry => ({ window, kind, text, at: 0 });

/**
 * A session whose calls are logged in order. `inPage` entries sit in the in-page buffer and appear
 * only once `collect()` drained it; `duringReset` entries are raised while `resetUi()` closes
 * settings/modals and land in that buffer too (only a collect after the reset sees them).
 */
function fakeSession(options: { before?: ConsoleEntry[]; during?: ConsoleEntry[]; inPage?: ConsoleEntry[]; duringReset?: ConsoleEntry[]; resetFails?: boolean } = {}) {
	const order: string[] = [];
	const entries: ConsoleEntry[] = [...(options.before ?? [])];
	const inPageBuffer: ConsoleEntry[] = [...(options.inPage ?? [])];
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
				entries.push(...inPageBuffer.splice(0));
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
				inPageBuffer.push(...(options.duringReset ?? []));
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
		expect(order).toEqual(["mark", "syncWindows", "collect", "since", "resetUi", "collect", "since"]);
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
		expect(order).toEqual(["mark", "syncWindows", "collect", "since", "evidence", "resetUi", "collect", "since"]);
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
		expect(order).toContain("resetUi");
		expect(logs.join("\n")).toMatch(/evidence.*disk full/);
	});

	it("fails the check whose reset raised a console error (e.g. closing settings), naming it, with evidence", async () => {
		const { hooks, order, evidence } = fakeSession({ duringReset: [entry("error", "close settings boom", "settings")] });
		hooks.start();
		await expect(hooks.finish({ title: TITLE, failed: false })).rejects.toThrow(/while resetting the UI[\s\S]*settings error: close settings boom/);
		expect(order).toEqual(["mark", "syncWindows", "collect", "since", "resetUi", "collect", "since", "evidence"]);
		expect(evidence[0]?.title).toBe(TITLE);
		expect(evidence[0]?.console.map((e) => e.text)).toEqual(["close settings boom"]);
	});

	it("reports reset-time errors once, next to the check's own, without a second evidence folder", async () => {
		const { hooks, evidence } = fakeSession({ during: [entry("error", "check boom")], duringReset: [entry("exception", "reset boom")] });
		hooks.start();
		const failure = await hooks.finish({ title: TITLE, failed: false }).then(
			() => "",
			(err: unknown) => (err as Error).message,
		);
		expect(failure).toMatch(/during this check[\s\S]*check boom/);
		expect(failure).toMatch(/while resetting the UI[\s\S]*reset boom/);
		expect(failure.match(/check boom/g)).toHaveLength(1);
		expect(evidence).toHaveLength(1);
	});

	it("ignores warnings raised during the reset", async () => {
		const { hooks, evidence } = fakeSession({ duringReset: [entry("warn", "deprecated on close")] });
		hooks.start();
		await expect(hooks.finish({ title: TITLE, failed: false })).resolves.toBeUndefined();
		expect(evidence).toEqual([]);
	});

	it("fails the check when the UI cannot be reset (the next check would inherit it)", async () => {
		const { hooks } = fakeSession({ resetFails: true });
		hooks.start();
		await expect(hooks.finish({ title: TITLE, failed: false })).rejects.toThrow(/reset.*renderer gone/);
	});
});

describe("expected console entries (007 7.5: a check that must raise one error)", () => {
	const portError = (e: ConsoleEntry) => e.text.includes("port 40123 in use");

	it("does not fail the check on entries it declared as expected; other errors still fail it", async () => {
		const { hooks, evidence } = fakeSession({ during: [entry("error", "port 40123 in use")] });
		hooks.start();
		hooks.expectConsole(portError);
		await expect(hooks.finish({ title: TITLE, failed: false })).resolves.toBeUndefined();
		expect(evidence).toEqual([]);

		const other = fakeSession({ during: [entry("error", "port 40123 in use"), entry("error", "boom")] });
		other.hooks.start();
		other.hooks.expectConsole(portError);
		const failure = await other.hooks.finish({ title: TITLE, failed: false }).then(
			() => "",
			(err: unknown) => (err as Error).message,
		);
		expect(failure).toMatch(/boom/);
		expect(failure).not.toMatch(/40123/);
	});

	it("also tolerates the expected entry when it arrives during the reset", async () => {
		const { hooks } = fakeSession({ duringReset: [entry("error", "port 40123 in use")] });
		hooks.start();
		hooks.expectConsole(portError);
		await expect(hooks.finish({ title: TITLE, failed: false })).resolves.toBeUndefined();
	});

	it("forgets the declaration at the next check's start", async () => {
		const { hooks } = fakeSession({ during: [entry("error", "port 40123 in use")] });
		hooks.start();
		hooks.expectConsole(portError);
		hooks.start();
		await expect(hooks.finish({ title: TITLE, failed: false })).rejects.toThrow(/40123/);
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
		expect(late.order).toEqual(["mark", "syncWindows", "collect", "since", "resetUi", "collect", "since"]);
	});
});

/** A session for the undo helpers: `raised` entries land in the in-page buffer while `undo` runs. */
function undoSession(options: { raised?: ConsoleEntry[]; theme?: string } = {}) {
	const order: string[] = [];
	const entries: ConsoleEntry[] = [entry("error", "before the mark")];
	const inPage: ConsoleEntry[] = [];
	const themes: string[] = [];
	let shown = options.theme ?? "light";
	const session: ThemeSession = {
		console: {
			mark: () => (order.push("mark"), entries.length),
			collect: async () => void (order.push("collect"), entries.push(...inPage.splice(0))),
			since: (mark) => (order.push("since"), entries.slice(mark)),
		},
		syncWindows: async () => void order.push("syncWindows"),
		driver: {
			eval: async <T>(): Promise<T> => [{ mainDocument: false, theme: "dark" }, { mainDocument: true, theme: shown }] as T,
			setTheme: async (theme) => {
				order.push(`setTheme ${theme}`);
				themes.push(theme);
				shown = theme;
				return "app.changeTheme";
			},
		},
	};
	const finished: Array<() => Promise<void>> = [];
	const onFinished: OnTestFinished = (fn) => void finished.push(fn);
	const raise = () => inPage.push(...(options.raised ?? []));
	return { session, order, themes, finished, onFinished, raise };
}

describe("undoAfter", () => {
	it("defers the undo to test end, then syncs windows and drains the console", async () => {
		const { session, order, finished, onFinished, raise } = undoSession();
		let undone = false;
		undoAfter(session, "re-enabling Hashi", async () => void ((undone = true), raise(), order.push("undo")), onFinished);
		expect(undone).toBe(false);
		expect(finished).toHaveLength(1);
		await finished[0]?.();
		expect(order).toEqual(["mark", "undo", "syncWindows", "collect", "since"]);
	});

	it("fails the check when the undo raised a console error, naming what it undid", async () => {
		const { session, finished, onFinished, raise } = undoSession({ raised: [entry("warn", "w"), entry("exception", "enable boom", "settings")] });
		undoAfter(session, "re-enabling Hashi", async () => void raise(), onFinished);
		const failure = await finished[0]?.().then(
			() => "",
			(err: unknown) => (err as Error).message,
		);
		expect(failure).toMatch(/while re-enabling Hashi[\s\S]*enable boom/);
		expect(failure).not.toMatch(/before the mark|\bw\b/);
	});

	it("passes when the undo raised only warnings", async () => {
		const { session, finished, onFinished, raise } = undoSession({ raised: [entry("warn", "deprecated")] });
		undoAfter(session, "x", async () => void raise(), onFinished);
		await expect(finished[0]?.()).resolves.toBeUndefined();
	});
});

describe("useTheme", () => {
	it("switches the theme and restores the main window's previous one after the check", async () => {
		const { session, themes, finished, onFinished } = undoSession({ theme: "dark" });
		await useTheme(session, "light", onFinished);
		expect(themes).toEqual(["light"]);
		await finished[0]?.();
		expect(themes).toEqual(["light", "dark"]);
	});

	it("registers the restore even when the theme already matches", async () => {
		const { session, themes, finished, onFinished } = undoSession({ theme: "light" });
		await useTheme(session, "light", onFinished);
		await finished[0]?.();
		expect(themes).toEqual(["light", "light"]);
	});

	it("throws before switching when the current theme cannot be restored", async () => {
		const { session, themes, finished, onFinished } = undoSession({ theme: "" });
		await expect(useTheme(session, "dark", onFinished)).rejects.toThrow(/no theme class.*cannot be restored/);
		expect(themes).toEqual([]);
		expect(finished).toEqual([]);
	});
});
