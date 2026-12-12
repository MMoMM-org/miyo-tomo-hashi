/**
 * settingValues — the pure value rules behind the declarative settings tab
 * (spec 007 T1.2). Every accept and reject path of today's SettingsTab
 * handlers is pinned here so the cut-over cannot loosen a guard silently.
 *
 * Spec: docs/XDD/specs/007-declarative-settings — PRD F4 AC1/AC4/AC5/AC6,
 * SDD "Application Data Models" + "Acceptance Criteria / Values".
 */

import { describe, it, expect } from "vitest";

import {
	applySettingValue,
	type EditableKey,
	validatePort,
	validateVaultPath,
} from "../../../src/settings/settingValues";
import { DEFAULT_SETTINGS, type PluginSettings } from "../../../src/types/index";

function freshSettings(): PluginSettings {
	return structuredClone(DEFAULT_SETTINGS);
}

describe("validateVaultPath", () => {
	it.each(["", "Inbox", "a/b"])("validateVaultPath accepts %j", (v) => {
		expect(validateVaultPath(v)).toBeUndefined();
	});

	it.each([
		["/abs", "absolute path"],
		["\\abs", "absolute path"],
		["C:/x", "Windows drive letter"],
		["../up", "traversal or empty segment"],
		["a/../b", "traversal or empty segment"],
		["a//b", "traversal or empty segment"],
	])("validateVaultPath rejects %j with reason", (v, reason) => {
		expect(validateVaultPath(v)).toBe(`Invalid path (${reason})`);
	});
});

describe("validatePort", () => {
	it.each([1024, 23027, 65535])("validatePort accepts %d", (n) => {
		expect(validatePort(n)).toBeUndefined();
	});

	it.each([0, 1023, 65536, 23026, 23027.5, Number.NaN])("validatePort rejects %d", (n) => {
		const message = validatePort(n);
		expect(typeof message).toBe("string");
		expect(message).not.toBe("");
	});

	it("validatePort names Kado when rejecting 23026", () => {
		expect(validatePort(23026)).toMatch(/Kado/);
	});

	it("validatePort names the allowed range when out of range", () => {
		expect(validatePort(1023)).toMatch(/1024.*65535/);
	});
});

describe("applySettingValue", () => {
	it("applySettingValue writes accepted values into the settings object", () => {
		const s = freshSettings();
		expect(applySettingValue(s, "tomoInboxFolder", "Inbox")).toEqual({ ok: true });
		expect(applySettingValue(s, "hooksDir", "a/b")).toEqual({ ok: true });
		expect(applySettingValue(s, "ideBridgePort", 24000)).toEqual({ ok: true });
		expect(applySettingValue(s, "ideBridgeEnabled", true)).toEqual({ ok: true });
		expect(applySettingValue(s, "debugLogging", true)).toEqual({ ok: true });
		expect(applySettingValue(s, "cleanupAfterFullApply", true)).toEqual({ ok: true });
		expect(s.tomoInboxFolder).toBe("Inbox");
		expect(s.hooksDir).toBe("a/b");
		expect(s.ideBridgePort).toBe(24000);
		expect(s.ideBridgeEnabled).toBe(true);
		expect(s.debugLogging).toBe(true);
		expect(s.cleanupAfterFullApply).toBe(true);
	});

	it("applySettingValue accepts an empty inbox path", () => {
		const s = freshSettings();
		s.tomoInboxFolder = "Inbox";
		expect(applySettingValue(s, "tomoInboxFolder", "")).toEqual({ ok: true });
		expect(s.tomoInboxFolder).toBe("");
	});

	it("applySettingValue trims containerComponent and suggestionsTemplateFolder", () => {
		const s = freshSettings();
		expect(applySettingValue(s, "containerComponent", "  stories  ")).toEqual({ ok: true });
		expect(applySettingValue(s, "suggestionsTemplateFolder", "\tTemplates \n")).toEqual({ ok: true });
		expect(s.containerComponent).toBe("stories");
		expect(s.suggestionsTemplateFolder).toBe("Templates");
	});

	it.each([
		["executionMode", "confirm"],
		["executionMode", "auto-run"],
		["executionMode", "silent"],
		["runLogRetention", "always"],
		["runLogRetention", "only-after-failed"],
		["hooksPolicy", "enabled"],
		["hooksPolicy", "disabled"],
		["hooksPolicy", "ask"],
	] as const)("applySettingValue accepts each allowed enum value (%s = %s)", (key, value) => {
		const s = freshSettings();
		expect(applySettingValue(s, key, value)).toEqual({ ok: true });
		expect(s[key]).toBe(value);
	});

	it.each([
		["executionMode", "yolo"],
		["executionMode", "Confirm"],
		["runLogRetention", "never"],
		["hooksPolicy", ""],
	] as const)("applySettingValue rejects an out-of-range enum value without mutating (%s = %j)", (key, value) => {
		const s = freshSettings();
		const before = structuredClone(s);
		const result = applySettingValue(s, key, value);
		expect(result.ok).toBe(false);
		expect(s).toEqual(before);
	});

	it.each([
		"notASetting",
		"chosenInstanceName",
		"zoomLevel",
		"suggestionsLocationFolders",
		"suggestionsTagFilters",
		"ideBridgeAuthToken",
		"permanentDeleteWarningShown",
		"settings_version",
		"__proto__",
	])("applySettingValue rejects unknown / non-editable / list keys (%s)", (key) => {
		const s = freshSettings();
		const before = structuredClone(s);
		const result = applySettingValue(s, key, "x");
		expect(result.ok).toBe(false);
		expect(s).toEqual(before);
	});

	it.each([
		["containerComponent", 42],
		["tomoInboxFolder", null],
		["hooksDir", undefined],
		["suggestionsTemplateFolder", ["a"]],
		["executionMode", 1],
		["ideBridgePort", "23027"],
		["ideBridgeEnabled", "true"],
		["debugLogging", 1],
		["cleanupAfterFullApply", null],
	] as const)("applySettingValue rejects wrong value types (%s = %j)", (key, value) => {
		const s = freshSettings();
		const before = structuredClone(s);
		const result = applySettingValue(s, key, value);
		expect(result.ok).toBe(false);
		expect(s).toEqual(before);
	});

	it.each([
		["tomoInboxFolder", "/abs"],
		["tomoInboxFolder", "../up"],
		["hooksDir", "C:/x"],
		["hooksDir", "a//b"],
	] as const)("applySettingValue leaves the prior value on a rejected path (%s = %j)", (key, value) => {
		const s = freshSettings();
		s[key] = "prior/value";
		const result = applySettingValue(s, key, value);
		expect(result).toEqual({ ok: false, reason: validateVaultPath(value) });
		expect(s[key]).toBe("prior/value");
	});

	it.each([0, 1023, 65536, 23026, 23027.5, Number.NaN])(
		"applySettingValue leaves the prior value on a rejected port (%d)",
		(n) => {
			const s = freshSettings();
			s.ideBridgePort = 30000;
			const result = applySettingValue(s, "ideBridgePort", n);
			expect(result).toEqual({ ok: false, reason: validatePort(n) });
			expect(s.ideBridgePort).toBe(30000);
		},
	);
});

describe("EditableKey", () => {
	// Record<EditableKey, ...> makes tsc fail when a key is added or removed
	// without a sample here; the loop proves applySettingValue handles each one.
	const VALID_SAMPLES: Record<EditableKey, unknown> = {
		containerComponent: "tomo",
		ideBridgeEnabled: true,
		ideBridgePort: 40000,
		tomoInboxFolder: "Inbox",
		executionMode: "silent",
		runLogRetention: "only-after-failed",
		cleanupAfterFullApply: true,
		hooksDir: "hooks",
		hooksPolicy: "disabled",
		debugLogging: true,
		suggestionsTemplateFolder: "Templates",
	};

	it("has 11 editable keys", () => {
		expect(Object.keys(VALID_SAMPLES)).toHaveLength(11);
	});

	it.each(Object.entries(VALID_SAMPLES))("applySettingValue accepts a valid %s", (key, value) => {
		const settings = freshSettings();
		expect(applySettingValue(settings, key, value)).toEqual({ ok: true });
		expect((settings as unknown as Record<string, unknown>)[key]).toBe(value);
	});
});
