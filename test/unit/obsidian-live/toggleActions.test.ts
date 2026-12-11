// @vitest-environment node
/**
 * Toggle clicks of the live harness (toggleActions.ts; second host run 4.4,
 * 7.4, 7.9: clicks on "Debug logging" and "Enable" had no effect). Before a
 * click the toggle is scrolled into view and re-measured until two reads
 * agree, with a hit test; a click without effect is retried once, unless the
 * row (re-read before aiming and before clicking) already shows a late effect; when none
 * worked, the error names every try's point and hit test.
 */
import { describe, expect, it } from "vitest";
import type { ControlState, SettingRow } from "../../obsidian-live/page";
import { rowPartPointSnippet, type ActionPoint, type HitTest } from "../../obsidian-live/pageActions";
import { setToggle, TOGGLE_CLICKS, type ToggleDriver } from "../../obsidian-live/toggleActions";
import { fakeCdp, type FakeCdp } from "./fakeCdp";

const SCROLL = rowPartPointSnippet("Enable", { kind: "toggle" });
const MEASURE = rowPartPointSnippet("Enable", { kind: "toggle" }, { scroll: false, hitTest: true });

const hit = (over: Partial<HitTest> = {}): HitTest => ({ inViewport: true, hits: true, at: "input", viewport: "900x700", visibility: "visible", focused: true, ...over });

const at = (y: number, h: HitTest | undefined = hit()): ActionPoint => ({ x: 800, y, rect: { x: 780, y: y - 10, width: 40, height: 20 }, mainDocument: false, via: "checkbox-container", ...(h ? { hit: h } : {}) });

const row = (value: boolean): SettingRow => ({
	name: "Enable",
	desc: "",
	group: null,
	control: { kind: "toggle", value, disabled: false } as ControlState,
	buttons: [],
	error: null,
	invalid: false,
	token: null,
	mainDocument: false,
});

interface Page {
	/** Answers per snippet; `reads` are consumed in order, the last one repeats. */
	reads: Map<string, ActionPoint[]>;
	value: boolean;
	/** Whether a click flips the toggle. */
	clickWorks: (n: number) => boolean;
	/** A first click whose effect shows late: once its wait timed out ("timeout"), or during the next measuring read ("aim"). */
	late?: "timeout" | "aim";
}

function driverOn(page: Page): { d: ToggleDriver; settings: FakeCdp; main: FakeCdp } {
	let clicks = 0;
	let lateDue = false;
	const flipLate = () => {
		if (lateDue) {
			lateDue = false;
			page.value = !page.value;
		}
	};
	const settings = fakeCdp("settings", {
		send: (method, params) => {
			if (method === "Input.dispatchMouseEvent" && (params as { type: string }).type === "mouseReleased" && page.clickWorks(++clicks)) page.value = !page.value;
			return {};
		},
	});
	const main = fakeCdp("main", {
		evaluate: (e) => {
			if (e === MEASURE && page.late === "aim") flipLate();
			const queue = page.reads.get(e);
			if (queue === undefined) return null;
			return queue.length > 1 ? queue.shift() : queue[0];
		},
	});
	const d: ToggleDriver = {
		main,
		lookup: { settings: async () => settings, release: () => undefined },
		eval: <T>(expr: string) => main.evaluate<T>(expr),
		row: async () => row(page.value),
		until: async (probe, accept, what) => {
			for (let i = 0; i < 3; i++) {
				const v = await probe();
				if (accept(v)) return v;
			}
			if (page.late !== undefined && clicks === 1) {
				lateDue = true;
				if (page.late === "timeout") flipLate();
			}
			throw new Error(`Timed out after 5000 ms waiting for ${what}`);
		},
	};
	return { d, settings, main };
}

const presses = (cdp: FakeCdp) => (cdp.commands("Input.dispatchMouseEvent") as { type: string; y: number }[]).filter((e) => e.type === "mousePressed");

describe("setToggle", () => {
	it("scrolls the toggle into view, then clicks where two measuring reads agree", async () => {
		// The scrolling read sees the pre-scroll position (600); the layout settles at 350.
		const page: Page = { reads: new Map([[SCROLL, [at(600)]], [MEASURE, [at(420), at(350), at(350)]]]), value: true, clickWorks: () => true };
		const { d, settings } = driverOn(page);
		await expect(setToggle(d, "Enable", false, { settleMs: 0 })).resolves.toMatchObject({ control: { value: false } });
		expect(presses(settings).map((p) => p.y)).toEqual([350]);
	});

	it("does not click when the toggle already shows the value", async () => {
		const page: Page = { reads: new Map([[SCROLL, [at(350)]], [MEASURE, [at(350)]]]), value: false, clickWorks: () => true };
		const { d, settings } = driverOn(page);
		await setToggle(d, "Enable", false, { settleMs: 0 });
		expect(presses(settings)).toEqual([]);
	});

	it("clicks once more when the first click had no effect", async () => {
		const page: Page = { reads: new Map([[SCROLL, [at(350)]], [MEASURE, [at(350)]]]), value: true, clickWorks: (n) => n === 2 };
		const { d, settings } = driverOn(page);
		await expect(setToggle(d, "Enable", false, { settleMs: 0 })).resolves.toMatchObject({ control: { value: false } });
		expect(presses(settings)).toHaveLength(2);
	});

	it("does not click again when the first click took effect after its wait", async () => {
		// Click 1 shows no effect in time; its effect lands once the wait timed out. A second click would flip it back.
		const page: Page = { reads: new Map([[SCROLL, [at(350)]], [MEASURE, [at(350)]]]), value: true, clickWorks: (n) => n === 2, late: "timeout" };
		const { d, settings } = driverOn(page);
		await expect(setToggle(d, "Enable", false, { settleMs: 0 })).resolves.toMatchObject({ control: { value: false } });
		expect(presses(settings)).toHaveLength(1);
		expect(page.value).toBe(false);
	});

	it("does not click again when the first click took effect while the retry was aiming", async () => {
		const page: Page = { reads: new Map([[SCROLL, [at(350)]], [MEASURE, [at(350)]]]), value: true, clickWorks: (n) => n === 2, late: "aim" };
		const { d, settings } = driverOn(page);
		await expect(setToggle(d, "Enable", false, { settleMs: 0 })).resolves.toMatchObject({ control: { value: false } });
		expect(presses(settings)).toHaveLength(1);
		expect(page.value).toBe(false);
	});

	it(`stops after ${TOGGLE_CLICKS} clicks without effect and names each try's point and hit test`, async () => {
		const page: Page = { reads: new Map([[SCROLL, [at(350)]], [MEASURE, [at(350, hit({ hits: false, at: "div.modal-bg" }))]]]), value: true, clickWorks: () => false };
		const { d, settings } = driverOn(page);
		const failure = setToggle(d, "Enable", false, { settleMs: 0 });
		await expect(failure).rejects.toThrow(/The "Enable" toggle is still on after 2 clicks/);
		await expect(failure).rejects.toThrow(/click 1 at 800,350: hits=false at=div\.modal-bg inViewport=true viewport=900x700 visibility=visible focused=true/);
		expect(presses(settings)).toHaveLength(TOGGLE_CLICKS);
	});

	it("names the saved setting next to the shown value when the toggle's settings key is given", async () => {
		// A click that saved the value while the row still shows the old one (a stale toggle) is told apart from a lost click.
		const page: Page = { reads: new Map([[SCROLL, [at(350)]], [MEASURE, [at(350)]]]), value: true, clickWorks: () => false };
		const { d } = driverOn(page);
		d.savedSetting = async (key) => ({ disk: key === "ideBridgeEnabled" ? false : "?", memory: false });
		await expect(setToggle(d, "Enable", false, { settleMs: 0, savedKey: "ideBridgeEnabled" })).rejects.toThrow(
			/The "Enable" toggle is still on after 2 clicks \(saved ideBridgeEnabled: disk=false memory=false\)/,
		);
	});

	it("rethrows a wait error that is not a timeout instead of reporting a lost click", async () => {
		const page: Page = { reads: new Map([[SCROLL, [at(350)]], [MEASURE, [at(350)]]]), value: true, clickWorks: () => false };
		const { d, settings } = driverOn(page);
		d.until = async () => {
			throw new Error("CDP connection closed");
		};
		await expect(setToggle(d, "Enable", false, { settleMs: 0 })).rejects.toThrow(/CDP connection closed/);
		expect(presses(settings)).toHaveLength(1);
	});

	it("names the row when it has no toggle", async () => {
		const page: Page = { reads: new Map(), value: true, clickWorks: () => true };
		const { d } = driverOn(page);
		d.row = async () => ({ ...row(true), control: { kind: "text", value: "x", disabled: false } as ControlState });
		await expect(setToggle(d, "Enable", false, { settleMs: 0 })).rejects.toThrow(/Row "Enable" has no toggle/);
	});

	it("fails naming the toggle when it cannot be located", async () => {
		const page: Page = { reads: new Map(), value: true, clickWorks: () => true };
		const { d } = driverOn(page);
		await expect(setToggle(d, "Enable", false, { settleMs: 0 })).rejects.toThrow(/Cannot find the toggle of row "Enable"/);
	});
});
