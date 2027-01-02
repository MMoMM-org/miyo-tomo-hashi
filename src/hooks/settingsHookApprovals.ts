/**
 * The "Always enable" approvals of the hook disclosure dialog, kept in the
 * plugin's settings (issue #266).
 *
 * Why this file exists: HookRunner knows only the HookApprovals interface; this
 * is where the approvals live in production, so that an approval survives a
 * restart. Every change replaces the `hookApprovals` object instead of changing
 * it, since the defaults object may be the one the settings started from.
 */

import type { PluginSettings } from "../types/index";
import type { HookApprovals, HookFingerprint, HookKey } from "./HookRunner";

export interface ApprovalsHost {
	readonly settings: PluginSettings;
	saveSettings(): Promise<void>;
}

export function settingsHookApprovals(host: ApprovalsHost): HookApprovals {
	return {
		get: (key: HookKey) => host.settings.hookApprovals[key],
		set: async (key: HookKey, fingerprint: HookFingerprint) => {
			host.settings.hookApprovals = { ...host.settings.hookApprovals, [key]: { ...fingerprint } };
			await host.saveSettings();
		},
		delete: async (key: HookKey) => {
			const { [key]: _removed, ...rest } = host.settings.hookApprovals;
			host.settings.hookApprovals = rest;
			await host.saveSettings();
		},
	};
}
