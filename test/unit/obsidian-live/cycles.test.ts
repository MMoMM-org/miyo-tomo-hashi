// @vitest-environment node
/**
 * The open / switch tab / back / close cycle of the live checks (spec 008,
 * cycles.ts; 007 1.5 and 7.9): each cycle runs the per-cycle probe after
 * opening and after switching back, and fails naming the cycle whose console
 * collected an error.
 */
import { describe, expect, it } from "vitest";
import type { ConsoleEntry } from "../../obsidian-live/consoleTap";
import { openSwitchCloseCycles, otherSettingsTab, type CycleSession } from "../../obsidian-live/cycles";
import { HASHI_TAB_NAME, type NavItemState } from "../../obsidian-live/page";

function cycleSession(errorInCycle: number | null = null) {
	const calls: string[] = [];
	const entries: ConsoleEntry[] = [];
	let opened = 0;
	const s: CycleSession = {
		console: {
			mark: () => entries.length,
			collect: async () => void calls.push("collect"),
			since: (m) => entries.slice(m),
		},
		syncWindows: async () => void calls.push("sync"),
		driver: {
			openSettings: async () => {
				opened++;
				calls.push("open");
				if (opened === errorInCycle) entries.push({ window: "settings", kind: "error", text: "leaked listener", at: 0 });
				return {} as never;
			},
			switchTab: async (name: string) => void calls.push(`switch ${name}`),
			closeSettings: async () => void calls.push("close"),
		},
	};
	return { s, calls };
}

describe("openSwitchCloseCycles", () => {
	it("opens, probes, switches away and back, probes, closes and reads the console — per cycle", async () => {
		const { s, calls } = cycleSession();
		const probes: string[] = [];
		await openSwitchCloseCycles(s, { cycles: 2, other: "Appearance", probe: async (cycle, when) => void probes.push(`${cycle} ${when}`) });
		const one = ["open", "switch Appearance", `switch ${HASHI_TAB_NAME}`, "close", "sync", "collect"];
		expect(calls).toEqual([...one, ...one]);
		expect(probes).toEqual(["1 after opening", '1 after switching to "Appearance" and back', "2 after opening", '2 after switching to "Appearance" and back']);
	});

	it("fails naming the cycle and the console entry", async () => {
		const { s, calls } = cycleSession(2);
		await expect(openSwitchCloseCycles(s, { cycles: 3, other: "Appearance" })).rejects.toThrow(/cycle 2[\s\S]*settings error: leaked listener/);
		expect(calls.filter((c) => c === "open")).toHaveLength(2);
	});
});

const nav = (name: string): NavItemState => ({ name, active: false, iconClasses: [], hashiGlyph: false, iconColor: "", mainDocument: true });

describe("otherSettingsTab", () => {
	it("returns the first settings tab that is not Hashi's and closes the settings again", async () => {
		const calls: string[] = [];
		const d = {
			openSettings: async () => (calls.push("open"), {}) as never,
			closeSettings: async () => void calls.push("close"),
			eval: async <T,>() => [nav(HASHI_TAB_NAME), nav("Appearance")] as T,
		};
		expect(await otherSettingsTab(d)).toBe("Appearance");
		expect(calls).toEqual(["open", "close"]);
	});

	it("throws when Hashi's is the only tab", async () => {
		const d = {
			openSettings: async () => ({}) as never,
			closeSettings: async () => undefined,
			eval: async <T,>() => [nav(HASHI_TAB_NAME)] as T,
		};
		await expect(otherSettingsTab(d)).rejects.toThrow(/No other settings tab/);
	});
});
