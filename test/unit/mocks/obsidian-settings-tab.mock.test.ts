/**
 * Guards the declarative-settings surface of the Obsidian mock (spec 007,
 * T1.1 / SDD ADR-9): later phases build a tab and assert on
 * getSettingDefinitions() and the control-value plumbing without rendering.
 */
import { describe, it, expect, vi } from "vitest";
// Imports the mock module directly (like ../__mocks__/obsidian-shape.test.ts):
// tsc resolves "obsidian" to the real, abstract declarations.
import { App, Plugin, PluginSettingTab, Setting, addIcon } from "../../__mocks__/obsidian";

interface SettingsHolder {
	settings: Record<string, unknown>;
}

function makeTab(settings: Record<string, unknown>): PluginSettingTab {
	const app = new App();
	const plugin = new Plugin(app) as Plugin & SettingsHolder;
	plugin.settings = settings;
	return new PluginSettingTab(app, plugin);
}

describe("mock PluginSettingTab", () => {
	it("mock PluginSettingTab: getControlValue(key) reads plugin.settings[key]", () => {
		const tab = makeTab({ sessionName: "alpha" });
		expect(tab.getControlValue("sessionName")).toBe("alpha");
	});

	it("mock PluginSettingTab: setControlValue(key, value) writes plugin.settings[key]", async () => {
		const settings: Record<string, unknown> = { sessionName: "alpha" };
		const tab = makeTab(settings);
		await tab.setControlValue("sessionName", "beta");
		expect(settings["sessionName"]).toBe("beta");
		expect(tab.getControlValue("sessionName")).toBe("beta");
	});

	it("mock PluginSettingTab: update and refreshDomState are vi.fn spies", () => {
		const tab = makeTab({});
		expect(vi.isMockFunction(tab.update)).toBe(true);
		expect(vi.isMockFunction(tab.refreshDomState)).toBe(true);
		tab.update();
		tab.refreshDomState();
		expect(tab.update).toHaveBeenCalledTimes(1);
		expect(tab.refreshDomState).toHaveBeenCalledTimes(1);
	});

	it("mock PluginSettingTab: getSettingDefinitions defaults to an empty array", () => {
		expect(makeTab({}).getSettingDefinitions()).toEqual([]);
	});

	it("mock PluginSettingTab: icon is assignable", () => {
		const tab = makeTab({});
		tab.icon = "bridge";
		expect(tab.icon).toBe("bridge");
	});
});

describe("obsidian mock exports", () => {
	it("obsidian mock: addIcon is an exported vi.fn spy", () => {
		expect(vi.isMockFunction(addIcon)).toBe(true);
		addIcon("hashi", "<svg></svg>");
		expect(addIcon).toHaveBeenCalledWith("hashi", "<svg></svg>");
	});
});

describe("mock Setting", () => {
	it("mock Setting: setName/setDesc called twice leave only the last text", () => {
		const setting = new Setting(document.createElement("div"));
		setting.setName("first name").setName("second name");
		setting.setDesc("first desc").setDesc("second desc");

		const names = setting.settingEl.querySelectorAll(".setting-item-name");
		const descs = setting.settingEl.querySelectorAll(".setting-item-description");
		expect(names).toHaveLength(1);
		expect(descs).toHaveLength(1);
		expect(setting.nameEl.textContent).toBe("second name");
		expect(setting.descEl.textContent).toBe("second desc");
	});

	it("mock Setting: exposes nameEl, descEl, infoEl, controlEl", () => {
		const setting = new Setting(document.createElement("div"));
		for (const el of [setting.nameEl, setting.descEl, setting.infoEl, setting.controlEl]) {
			expect(el).toBeInstanceOf(HTMLElement);
			expect(setting.settingEl.contains(el)).toBe(true);
		}
		expect(setting.infoEl.contains(setting.nameEl)).toBe(true);
		expect(setting.infoEl.contains(setting.descEl)).toBe(true);
	});

	it("mock Setting: addButton appends its button to controlEl", () => {
		const setting = new Setting(document.createElement("div"));
		let created: HTMLButtonElement | null = null;
		setting.addButton((button) => {
			created = button.buttonEl;
		});
		expect(created).not.toBeNull();
		expect(setting.controlEl.querySelectorAll("button")).toHaveLength(1);
		expect(setting.controlEl.firstElementChild).toBe(created);
	});
});
