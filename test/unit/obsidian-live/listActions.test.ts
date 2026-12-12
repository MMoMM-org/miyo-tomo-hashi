// @vitest-environment node
/**
 * Driver-level helpers of the settings-list checks (spec 008 T3.6,
 * listActions.ts; 007 9.1–9.18, 9.20): a check sets the list it starts from and
 * gets the previous one written back afterwards, waits for lists and saves by
 * value, finds and dismisses a picker by its placeholder, drags a lone entry in
 * place (no effect expected) and opens the Suggestions editor on a doc.
 */
import { describe, expect, it } from "vitest";
import type { OnTestFinished } from "../../obsidian-live/checkHooks";
import { LIST_COPY, SUGGESTIONS_EDITOR } from "../../obsidian-live/checks";
import type { ConsoleEntry } from "../../obsidian-live/consoleTap";
import type { SavedSetting } from "../../obsidian-live/driver";
import {
	clickCardButton,
	dismissPicker,
	dragInPlace,
	openSuggestionsEditor,
	untilEntries,
	untilListSaved,
	untilPicker,
	useList,
	type ListDriver,
	type ListSession,
} from "../../obsidian-live/listActions";
import type { ListState, ModalState } from "../../obsidian-live/page";
import type { ActionPoint } from "../../obsidian-live/pageActions";
import { fakeCdp, type FakeCdp } from "./fakeCdp";

/** Collects onTestFinished handlers; `run()` runs them last first, like vitest. */
function finished() {
	const handlers: (() => Promise<void>)[] = [];
	const onFinished: OnTestFinished = (fn) => void handlers.push(fn);
	return {
		onFinished,
		handlers,
		run: async () => {
			for (const fn of handlers.slice().reverse()) await fn();
		},
	};
}

const point = (y: number, mainDocument = true, via = "handle"): ActionPoint => ({ x: 50, y, rect: { x: 0, y: y - 10, width: 100, height: 20 }, mainDocument, via });

const listState = (entries: string[]): ListState => ({ entries, empty: entries.length === 0 ? "All tags are offered." : null, addLabel: "Add tag filter", via: "next-group", entriesVia: "setting-item", emptyVia: entries.length === 0 ? "no-controls" : null, rawItems: entries.length });

const picker = (placeholder: string, mainDocument = true, items: string[] = []): ModalState => ({
	kind: "prompt",
	title: "",
	text: "",
	items,
	selected: null,
	hints: [],
	buttons: [],
	input: { placeholder, value: "" },
	mainDocument,
});

interface FakeHashi {
	/** Hashi's settings in memory; `disk` follows after each save. */
	memory: Record<string, unknown>;
	disk: Record<string, unknown>;
	settingsOpen: boolean;
	lists: Record<string, string[]>;
	modals: ModalState[][];
	/** Answers per snippet substring; first match wins. */
	answers: [string, (expr: string) => unknown][];
	log: string[];
}

function fakeDriver(hashi: FakeHashi, opts: { settingsWindow?: FakeCdp } = {}) {
	const main = fakeCdp("main", {
		evaluate: (expr) => {
			for (const [needle, answer] of hashi.answers) if (expr.includes(needle)) return answer(expr);
			if (expr.includes(".update()")) {
				hashi.log.push("update tab");
				return "pluginTabs";
			}
			if (expr.includes("p.settings[")) {
				const key = /p\.settings\["([^"]+)"\] = (.*);\n/.exec(expr);
				if (key?.[1] === undefined || key[2] === undefined) return false;
				hashi.memory[key[1]] = JSON.parse(key[2]);
				hashi.disk[key[1]] = JSON.parse(key[2]);
				hashi.log.push(`set ${key[1]} ${JSON.stringify(JSON.parse(key[2]))}`);
				return true;
			}
			return undefined;
		},
	});
	let modalReads = 0;
	const d: ListDriver = {
		main,
		lookup: { settings: async () => opts.settingsWindow ?? null, release: () => undefined },
		eval: <T>(expr: string) => main.evaluate<T>(expr),
		until: async (probe, accept, what) => {
			for (let i = 0; i < 6; i++) {
				const v = await probe();
				if (accept(v)) return v;
			}
			throw new Error(`timed out: ${what}`);
		},
		list: async (intro: string) => (intro in hashi.lists ? listState(hashi.lists[intro] ?? []) : null),
		modals: async () => hashi.modals[Math.min(modalReads++, hashi.modals.length - 1)] ?? [],
		savedSetting: async (key: string): Promise<SavedSetting> => ({ disk: hashi.disk[key], memory: hashi.memory[key] }),
		settingsState: async () => ({ open: hashi.settingsOpen }) as never,
		closeSettings: async () => {
			hashi.settingsOpen = false;
			hashi.log.push("close settings");
		},
		command: async (id: string) => void hashi.log.push(`command ${id}`),
	};
	return { d, main };
}

function hashiWith(partial: Partial<FakeHashi> = {}): FakeHashi {
	return { memory: {}, disk: {}, settingsOpen: false, lists: {}, modals: [[]], answers: [], log: [], ...partial };
}

function session(d: ListDriver, raised: ConsoleEntry[] = []): ListSession {
	const entries: ConsoleEntry[] = [];
	return {
		console: {
			mark: () => entries.length,
			collect: async () => void entries.push(...raised.splice(0)),
			since: (m) => entries.slice(m),
		},
		driver: d,
	};
}

const TAGS = LIST_COPY.tags;

describe("useList", () => {
	it("closes open settings, sets the list and waits until it is saved; writes the previous list back after the check", async () => {
		const hashi = hashiWith({ memory: { [TAGS.key]: ["a/"] }, disk: { [TAGS.key]: ["a/"] }, settingsOpen: true });
		const { d } = fakeDriver(hashi);
		const f = finished();
		await useList(session(d), TAGS, ["x/", "y/"], f.onFinished);
		expect(hashi.log).toEqual(["close settings", 'set suggestionsTagFilters ["x/","y/"]', "update tab"]);
		expect(hashi.disk[TAGS.key]).toEqual(["x/", "y/"]);
		expect(f.handlers).toHaveLength(1);
		await f.run();
		expect(hashi.disk[TAGS.key]).toEqual(["a/"]);
		expect(hashi.memory[TAGS.key]).toEqual(["a/"]);
	});

	it("registers the restore BEFORE changing anything, so a failed set is undone too", async () => {
		const hashi = hashiWith({ memory: { [TAGS.key]: ["a/"] }, disk: { [TAGS.key]: ["a/"] } });
		hashi.answers.push(["p.settings[", () => false]);
		const { d } = fakeDriver(hashi);
		const f = finished();
		await expect(useList(session(d), TAGS, ["x/"], f.onFinished)).rejects.toThrow(/Hashi is not loaded/);
		expect(f.handlers).toHaveLength(1);
	});

	it("fails, naming the cause, when Hashi's settings tab cannot be found to show the seeded list", async () => {
		const hashi = hashiWith({ memory: { [TAGS.key]: [] }, disk: { [TAGS.key]: [] } });
		hashi.answers.push([".update()", () => null]);
		const { d } = fakeDriver(hashi);
		await expect(useList(session(d), TAGS, ["x/"], finished().onFinished)).rejects.toThrow(/Cannot find Hashi's settings tab to re-render "Tag filters"/);
	});

	it("re-renders the tab when the restore writes the previous list back", async () => {
		const hashi = hashiWith({ memory: { [TAGS.key]: ["a/"] }, disk: { [TAGS.key]: ["a/"] } });
		const { d } = fakeDriver(hashi);
		const f = finished();
		await useList(session(d), TAGS, ["x/"], f.onFinished);
		hashi.log.length = 0;
		await f.run();
		expect(hashi.log).toEqual(['set suggestionsTagFilters ["a/"]', "update tab"]);
	});

	it("skips the restore when the list is already back to the start value", async () => {
		const hashi = hashiWith({ memory: { [TAGS.key]: [] }, disk: { [TAGS.key]: [] } });
		const { d } = fakeDriver(hashi);
		const f = finished();
		await useList(session(d), TAGS, [], f.onFinished);
		hashi.log.length = 0;
		await f.run();
		expect(hashi.log).toEqual([]);
	});

	it("refuses a start value that is not a list", async () => {
		const hashi = hashiWith({ memory: { [TAGS.key]: "a/" } });
		const { d } = fakeDriver(hashi);
		await expect(useList(session(d), TAGS, [], finished().onFinished)).rejects.toThrow(/not a list/);
	});

	it("fails the check when restoring logs a console error", async () => {
		const hashi = hashiWith({ memory: { [TAGS.key]: ["a/"] }, disk: { [TAGS.key]: ["a/"] } });
		const { d } = fakeDriver(hashi);
		const f = finished();
		await useList(session(d, [{ window: "main", kind: "error", text: "save failed", at: 0 }]), TAGS, ["x/"], f.onFinished);
		await expect(f.run()).rejects.toThrow(/restoring "Tag filters"[\s\S]*save failed/);
	});
});

describe("untilListSaved / untilEntries", () => {
	it("waits until data.json AND memory hold the list in order", async () => {
		const hashi = hashiWith({ memory: { [TAGS.key]: ["b/", "a/"] }, disk: { [TAGS.key]: ["a/", "b/"] } });
		const { d } = fakeDriver(hashi);
		await expect(untilListSaved(d, TAGS, ["a/", "b/"])).rejects.toThrow(/suggestionsTagFilters to be saved as \["a\/","b\/"\]/);
		hashi.memory[TAGS.key] = ["a/", "b/"];
		await expect(untilListSaved(d, TAGS, ["a/", "b/"])).resolves.toEqual({ disk: ["a/", "b/"], memory: ["a/", "b/"] });
	});

	it("waits until the list shows exactly the entries", async () => {
		const hashi = hashiWith({ lists: { [TAGS.intro]: ["a/"] } });
		const { d } = fakeDriver(hashi);
		await expect(untilEntries(d, TAGS, ["a/"])).resolves.toMatchObject({ entries: ["a/"] });
		await expect(untilEntries(d, TAGS, [])).rejects.toThrow(/"Tag filters" to show \[\]/);
	});
});

describe("untilPicker / dismissPicker", () => {
	it("finds the prompt by its placeholder, not any prompt", async () => {
		const hashi = hashiWith({ modals: [[picker("Other")], [picker("Other"), picker("Choose a tag…", true, ["#a"])]] });
		const { d } = fakeDriver(hashi);
		expect((await untilPicker(d, "Choose a tag…")).items).toEqual(["#a"]);
	});

	it("presses Escape in the window showing the picker and waits until it is gone", async () => {
		const settings = fakeCdp("settings");
		const hashi = hashiWith({ modals: [[picker("Choose a location…", false)], [picker("Choose a location…", false)], []] });
		const { d, main } = fakeDriver(hashi, { settingsWindow: settings });
		await dismissPicker(d, "Choose a location…");
		expect((settings.commands("Input.dispatchKeyEvent") as { key?: string }[]).map((k) => k.key)).toEqual(["Escape", "Escape"]);
		expect(main.commands("Input.dispatchKeyEvent")).toEqual([]);
	});

	it("fails when the picker stays open", async () => {
		const hashi = hashiWith({ modals: [[picker("Choose a tag…")]] });
		const { d } = fakeDriver(hashi);
		await expect(dismissPicker(d, "Choose a tag…")).rejects.toThrow(/close after Escape/);
	});
});

describe("dragInPlace (007 9.11: a lone entry cannot move)", () => {
	const handleAnswer = (hashi: FakeHashi, onDrag: () => void = () => undefined) => {
		hashi.answers.push(['"kind":"handle"', () => point(100)]);
		hashi.answers.push(['"kind":"entry"', () => point(100, true, "entry")]);
		hashi.answers.push(["dragstart", () => (onDrag(), true)]);
	};

	it("tries every drag way and reports ok with all ways that ran when the list never changed", async () => {
		const hashi = hashiWith({ lists: { [TAGS.intro]: ["a/"] } });
		handleAnswer(hashi);
		const { d, main } = fakeDriver(hashi);
		const outcome = await dragInPlace(d, TAGS, "a/", 0);
		expect(outcome).toEqual({ ok: true, via: "mouse+mouse-slow+html5-events", attempts: 3, tried: [] });
		const moves = main.commands("Input.dispatchMouseEvent") as { type: string; y: number }[];
		expect(moves[0]).toMatchObject({ type: "mouseMoved", y: 100 });
		expect(moves.find((m) => m.type === "mouseReleased")?.y).toBe(120); // released half a row below the entry
	});

	it("reports not ok, naming the way and the new order, when a drag changed the list", async () => {
		const hashi = hashiWith({ lists: { [TAGS.intro]: ["a/"] } });
		handleAnswer(hashi, () => (hashi.lists[TAGS.intro] = []));
		const { d } = fakeDriver(hashi);
		const outcome = await dragInPlace(d, TAGS, "a/", 0);
		expect(outcome).toEqual({ ok: false, via: "html5-events", attempts: 3, tried: ["html5-events: list changed to []"] });
	});

	it("reports only the ways actually tried when an early way changed the list", async () => {
		const hashi = hashiWith({ lists: { [TAGS.intro]: ["a/"] } });
		hashi.answers.push(['"kind":"handle"', () => ((hashi.lists[TAGS.intro] = []), point(100))]);
		hashi.answers.push(['"kind":"entry"', () => point(100, true, "entry")]);
		const { d } = fakeDriver(hashi);
		const outcome = await dragInPlace(d, TAGS, "a/", 0);
		expect(outcome).toEqual({ ok: false, via: "mouse", attempts: 1, tried: ["mouse: list changed to []"] });
	});

	it("never throws for a way that fails; not ok when no way ran", async () => {
		const hashi = hashiWith({ lists: { [TAGS.intro]: ["a/"] } });
		hashi.answers.push(['"kind":"handle"', () => null]);
		hashi.answers.push(["dragstart", () => false]);
		const { d } = fakeDriver(hashi);
		const outcome = await dragInPlace(d, TAGS, "a/", 0);
		expect(outcome.ok).toBe(false);
		expect(outcome.via).toBeNull();
		expect(outcome.tried).toEqual([
			'mouse: no drag handle for "a/"',
			'mouse-slow: no drag handle for "a/"',
			'html5-events: entry "a/" vanished',
		]);
	});

	it("not ok when only the synthetic html5 events ran: no real input reached the list", async () => {
		const hashi = hashiWith({ lists: { [TAGS.intro]: ["a/"] } });
		hashi.answers.push(['"kind":"handle"', () => null]);
		hashi.answers.push(["dragstart", () => true]);
		const { d } = fakeDriver(hashi);
		const outcome = await dragInPlace(d, TAGS, "a/", 0);
		expect(outcome.ok).toBe(false);
		expect(outcome.via).toBe("html5-events");
		expect(outcome.tried).toEqual([
			'mouse: no drag handle for "a/"',
			'mouse-slow: no drag handle for "a/"',
			"no mouse drag ran: only synthetic html5-events reached the list",
		]);
	});

	it("ok when one mouse way ran, even though the other failed", async () => {
		const hashi = hashiWith({ lists: { [TAGS.intro]: ["a/"] } });
		let handleReads = 0;
		hashi.answers.push(['"kind":"handle"', () => (++handleReads === 1 ? null : point(100))]);
		hashi.answers.push(['"kind":"entry"', () => point(100, true, "entry")]);
		hashi.answers.push(["dragstart", () => true]);
		const { d } = fakeDriver(hashi);
		const outcome = await dragInPlace(d, TAGS, "a/", 0);
		expect(outcome).toEqual({ ok: true, via: "mouse-slow+html5-events", attempts: 3, tried: ['mouse: no drag handle for "a/"'] });
	});

	it("throws when the entry is not listed (a setup error, not a drag outcome)", async () => {
		const hashi = hashiWith({ lists: { [TAGS.intro]: ["a/"] } });
		const { d } = fakeDriver(hashi);
		await expect(dragInPlace(d, TAGS, "b/", 0)).rejects.toThrow(/"b\/": it is not listed/);
	});
});

describe("Suggestions editor (007 9.20)", () => {
	it("opens the doc's .md, runs Open Tomo editor, shows the Suggestions sub-tab, waits for the card and closes the editor after the check", async () => {
		const hashi = hashiWith();
		let cardReads = 0;
		let subtabReads = 0;
		hashi.answers.push(["getAbstractFileByPath", () => true]);
		// The editor opens on its first sub-tab (Daily); the card renders once "Suggestions" is clicked (host run 1: never shown).
		hashi.answers.push(["hashi-se-subtab", (expr) => (expr.includes(JSON.stringify(SUGGESTIONS_EDITOR.subtab)) ? (++subtabReads < 2 ? null : point(80, true, "subtab")) : null)]);
		hashi.answers.push(["hashi-se-card", () => (++cardReads < 2 ? null : point(200, true, "field:Location"))]);
		hashi.answers.push(["getLeavesOfType", (expr) => (hashi.log.push(expr.includes(SUGGESTIONS_EDITOR.viewType) ? "detach editor" : "detach other"), 1)]);
		const { d, main } = fakeDriver(hashi);
		const f = finished();
		await openSuggestionsEditor(session(d), "Inbox/run_suggestions.md", "S07", f.onFinished);
		expect(hashi.log).toEqual([`command ${SUGGESTIONS_EDITOR.command}`]);
		expect(subtabReads).toBe(2);
		expect(main.commands("Input.dispatchMouseEvent"), "one click on the sub-tab").toHaveLength(3);
		expect(cardReads).toBe(2);
		await f.run();
		expect(hashi.log).toEqual([`command ${SUGGESTIONS_EDITOR.command}`, "detach editor"]);
	});

	it("does not click the Suggestions sub-tab when it is already shown", async () => {
		const hashi = hashiWith();
		hashi.answers.push(["getAbstractFileByPath", () => true]);
		hashi.answers.push(["hashi-se-subtab", () => point(80, true, "subtab:active")]);
		hashi.answers.push(["hashi-se-card", () => point(200, true, "field:Location")]);
		const { d, main } = fakeDriver(hashi);
		await openSuggestionsEditor(session(d), "Inbox/run_suggestions.md", "S07", finished().onFinished);
		expect(main.commands("Input.dispatchMouseEvent")).toEqual([]);
	});

	it("throws when the doc is not in the vault", async () => {
		const hashi = hashiWith();
		hashi.answers.push(["getAbstractFileByPath", () => false]);
		const { d } = fakeDriver(hashi);
		await expect(openSuggestionsEditor(session(d), "Inbox/none.md", "S07", finished().onFinished)).rejects.toThrow(/Inbox\/none\.md/);
	});

	it("clicks a card button in the window that renders it", async () => {
		const settings = fakeCdp("settings");
		const hashi = hashiWith();
		hashi.answers.push(["hashi-se-card", () => point(200, false, "button")]);
		const { d, main } = fakeDriver(hashi, { settingsWindow: settings });
		await clickCardButton(d, "S07", "＋ tag");
		expect(settings.commands("Input.dispatchMouseEvent")).toHaveLength(3);
		expect(main.commands("Input.dispatchMouseEvent")).toEqual([]);
		hashi.answers.unshift(["hashi-se-card", () => null]);
		await expect(clickCardButton(d, "S07", "Location")).rejects.toThrow(/"Location" of card S07/);
	});
});
