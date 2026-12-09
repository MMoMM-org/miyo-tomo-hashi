/**
 * Setting value rules — the single place that decides whether a value the
 * settings tab hands over may land in `PluginSettings`.
 *
 * Why this file exists: the declarative settings API (Obsidian 1.13+) routes
 * every control change through one write path. Keeping the accept/reject
 * rules here — pure, Obsidian-free — lets that write path stay thin and lets
 * every rule be tested without a DOM. Rules mirror today's SettingsTab
 * handlers (path guard, enum allow-lists, trims, port range) one to one.
 *
 * Spec: docs/XDD/specs/007-declarative-settings — PRD F4 (AC1, AC4–AC6),
 * SDD "Application Data Models".
 */

import type { PluginSettings } from "../types/index";

/** The live settings object plus a way to persist it. */
export interface SettingsPersistence {
	readonly settings: PluginSettings;
	saveSettings(): Promise<void>;
}

/**
 * Keys the settings tab may write. Everything else in PluginSettings is
 * owned elsewhere (connection layer, chat view, one-shot flags); the two
 * list keys are written by the list editors directly, not through controls.
 */
export type EditableKey =
	| "containerComponent" | "ideBridgeEnabled" | "ideBridgePort"
	| "tomoInboxFolder" | "executionMode" | "runLogRetention"
	| "cleanupAfterFullApply" | "hooksDir" | "hooksPolicy" | "debugLogging"
	| "suggestionsTemplateFolder";

/** Returns a user-facing message to reject the value, `undefined` to accept. */
export type Validator<V> = (value: V) => string | undefined;

export type ApplyResult = { ok: true } | { ok: false; reason: string };

/**
 * Rejects paths that would escape the vault or reference an absolute
 * location. A simple UI-layer guard, not the executor's full containment
 * check. The empty string is valid (it means "not configured").
 */
export const validateVaultPath: Validator<string> = (v) => {
	if (v.startsWith("/") || v.startsWith("\\")) {
		return "Invalid path (absolute path)";
	}
	if (/^[A-Za-z]:/.test(v)) {
		return "Invalid path (Windows drive letter)";
	}
	// `seg === ""` catches `a//b`; `v !== ""` keeps the empty default valid.
	if (v.split(/[/\\]/).some((seg) => seg === ".." || (seg === "" && v !== ""))) {
		return "Invalid path (traversal or empty segment)";
	}
	return undefined;
};

const PORT_MIN = 1024;
const PORT_MAX = 65535;
const KADO_PORT = 23026;

/**
 * IDE bridge port: a whole number in [1024, 65535], never Kado's port.
 * The number control passes 0 for unparseable input, which the range rejects.
 */
export const validatePort: Validator<number> = (v) => {
	if (!Number.isInteger(v) || v < PORT_MIN || v > PORT_MAX) {
		return `Port must be a whole number from ${PORT_MIN} to ${PORT_MAX}.`;
	}
	if (v === KADO_PORT) {
		return `Port ${KADO_PORT} is reserved for Kado.`;
	}
	return undefined;
};

const trimmed = (v: string): string => v.trim();

type StringKey = "containerComponent" | "tomoInboxFolder" | "hooksDir" | "suggestionsTemplateFolder";
type EnumKey = "executionMode" | "runLogRetention" | "hooksPolicy";
type BooleanKey = "ideBridgeEnabled" | "cleanupAfterFullApply" | "debugLogging";

const STRING_RULES: Record<StringKey, { normalize?: (v: string) => string; validate?: Validator<string> }> = {
	containerComponent: { normalize: trimmed },
	suggestionsTemplateFolder: { normalize: trimmed },
	tomoInboxFolder: { validate: validateVaultPath },
	hooksDir: { validate: validateVaultPath },
};

const ENUM_ALLOWED: { [K in EnumKey]: readonly PluginSettings[K][] } = {
	executionMode: ["confirm", "auto-run", "silent"],
	runLogRetention: ["always", "only-after-failed"],
	hooksPolicy: ["enabled", "disabled", "ask"],
};

const BOOLEAN_KEYS: readonly BooleanKey[] = ["ideBridgeEnabled", "cleanupAfterFullApply", "debugLogging"];

function isStringKey(key: string): key is StringKey {
	return Object.prototype.hasOwnProperty.call(STRING_RULES, key);
}

function isEnumKey(key: string): key is EnumKey {
	return Object.prototype.hasOwnProperty.call(ENUM_ALLOWED, key);
}

function isBooleanKey(key: string): key is BooleanKey {
	return (BOOLEAN_KEYS as readonly string[]).includes(key);
}

function setEnum<K extends EnumKey>(settings: PluginSettings, key: K, value: string): ApplyResult {
	const allowed: readonly string[] = ENUM_ALLOWED[key];
	if (!allowed.includes(value)) {
		return { ok: false, reason: `Invalid ${key} value: "${value}"` };
	}
	settings[key] = value as PluginSettings[K];
	return { ok: true };
}

/**
 * Validate and write one control value into `settings`. Unknown or
 * non-editable keys, wrong value types, failed validators and enum values
 * outside the allow-list return `ok: false` and leave `settings` untouched.
 * Does not persist — the caller saves.
 */
export function applySettingValue(settings: PluginSettings, key: string, value: unknown): ApplyResult {
	if (isStringKey(key)) {
		if (typeof value !== "string") return wrongType(key, "text");
		const rule = STRING_RULES[key];
		const next = rule.normalize ? rule.normalize(value) : value;
		const reason = rule.validate?.(next);
		if (reason !== undefined) return { ok: false, reason };
		settings[key] = next;
		return { ok: true };
	}
	if (isEnumKey(key)) {
		if (typeof value !== "string") return wrongType(key, "text");
		return setEnum(settings, key, value);
	}
	if (isBooleanKey(key)) {
		if (typeof value !== "boolean") return wrongType(key, "true/false");
		settings[key] = value;
		return { ok: true };
	}
	if (key === "ideBridgePort") {
		if (typeof value !== "number") return wrongType(key, "number");
		const reason = validatePort(value);
		if (reason !== undefined) return { ok: false, reason };
		settings.ideBridgePort = value;
		return { ok: true };
	}
	return { ok: false, reason: `Setting "${key}" is not editable here` };
}

function wrongType(key: string, expected: string): ApplyResult {
	return { ok: false, reason: `Setting "${key}" expects ${expected}` };
}
