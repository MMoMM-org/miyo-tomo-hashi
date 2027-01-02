/**
 * settingsHookApprovals — "Always enable" kept in the plugin's settings (issue #266).
 */
import { describe, expect, it, vi } from "vitest";

import { settingsHookApprovals } from "../../../src/hooks/settingsHookApprovals";
import { DEFAULT_SETTINGS, type PluginSettings } from "../../../src/types/index";

function host(settings: PluginSettings = { ...DEFAULT_SETTINGS }) {
	return { settings, saveSettings: vi.fn(async () => undefined) };
}

describe("settingsHookApprovals", () => {
	it("keeps an approval in the settings and saves them", async () => {
		const h = host();
		await settingsHookApprovals(h).set("before-link_to_moc", { size: 682, mtimeMs: 1000 });

		expect(h.settings.hookApprovals).toEqual({ "before-link_to_moc": { size: 682, mtimeMs: 1000 } });
		expect(h.saveSettings).toHaveBeenCalledTimes(1);
		expect(settingsHookApprovals(h).get("before-link_to_moc")).toEqual({ size: 682, mtimeMs: 1000 });
	});

	it("never changes the defaults the settings started from", async () => {
		const h = host();
		await settingsHookApprovals(h).set("after-move_note", { size: 1, mtimeMs: 2 });

		expect(DEFAULT_SETTINGS.hookApprovals).toEqual({});
	});

	it("deletes an approval and saves, leaving the others", async () => {
		const h = host({
			...DEFAULT_SETTINGS,
			hookApprovals: { "before-link_to_moc": { size: 1, mtimeMs: 1 }, "after-move_note": { size: 2, mtimeMs: 2 } },
		});
		await settingsHookApprovals(h).delete("before-link_to_moc");

		expect(h.settings.hookApprovals).toEqual({ "after-move_note": { size: 2, mtimeMs: 2 } });
		expect(h.saveSettings).toHaveBeenCalledTimes(1);
	});

	it("has nothing for a hook never approved", () => {
		expect(settingsHookApprovals(host()).get("before-skip")).toBeUndefined();
	});
});
