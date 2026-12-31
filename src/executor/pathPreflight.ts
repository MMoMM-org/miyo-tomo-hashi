/**
 * pathPreflight — the contain and denyList steps of the path pipeline, run on
 * every path of a set before its first action.
 *
 * Why it exists: `paths.ts` documents schema → normalize → contain → denyList
 * → execute, but the action handlers take their paths as given. Tomo checks
 * paths before delivery, yet Hashi is the last gate and must not depend on
 * it: a faulty or manipulated set could otherwise edit `.obsidian/`, the
 * hooks folder, or reach outside the vault with `../`. One unsafe path
 * refuses the whole set, like a schema failure, so nothing of it runs.
 *
 * ACTION_PATH_FIELDS is typed over every ActionKind, so a new kind does not
 * compile until its path fields are listed; a schema-derived test catches a
 * new path field on an existing kind.
 */

import type { ActionKind } from "../schema/types.js";
import { denyListMatch, normalizeAndContain } from "../util/paths.js";

/** The fields of each action kind that name a file or folder in the vault. */
export const ACTION_PATH_FIELDS: Readonly<Record<ActionKind, readonly string[]>> = {
	create_moc: ["source", "destination"],
	move_note: ["source", "destination", "source_inbox_item"],
	move_asset: ["source", "destination"],
	// target_moc is a stem, but the handler uses it as the path when target_moc_path is null.
	link_to_moc: ["target_moc", "target_moc_path"],
	insert_under_marker: ["target_path"],
	replace_section: ["target_path"],
	replace_between_markers: ["target_path"],
	add_relationship: ["target_moc_path"],
	edit_note_text: ["path"],
	edit_frontmatter: ["path"],
	remove_up_link: ["path"],
	resolve_dead_link: ["path"],
	update_tracker: ["daily_note_path"],
	update_log_entry: ["daily_note_path"],
	update_log_link: ["daily_note_path"],
	delete_source: ["source_path"],
	skip: ["source_path"],
};

/**
 * Fields Hashi never hands to the vault (`skip` writes nothing;
 * `source_inbox_item` is never read). An empty string there is no path and
 * must not refuse an otherwise sound set; any other value is still checked.
 */
const EMPTY_ALLOWED: ReadonlySet<string> = new Set(["skip.source_path", "move_note.source_inbox_item"]);

const OUTSIDE = "is outside the vault";
const PROTECTED = "is in a protected folder (the Obsidian config folder, .git, .trash or the hooks folder)";

/**
 * Why `value` may not be used as a path, or null when it may. Null and absent
 * fields are not paths. `configDir` is the vault's own config folder
 * (`Vault#configDir`), which the user may have renamed from the default the
 * fixed deny list covers.
 */
function unsafeReason(value: unknown, hooksDir: string, configDir: string): string | null {
	if (value === null || value === undefined) return null;
	if (typeof value !== "string" || value === "") return OUTSIDE;
	const contained = normalizeAndContain(value);
	if (!contained.ok) return OUTSIDE;
	const path = contained.vaultRelativePath;
	const denied = denyListMatch(path, hooksDir) || (configDir !== "" && denyListMatch(path, configDir));
	return denied ? PROTECTED : null;
}

/**
 * The first path of `raw` (a schema-valid set) that an action may not use,
 * as a message for the run log and the notice; null when every path is safe.
 */
export function findUnsafeActionPath(raw: unknown, hooksDir: string, configDir = ""): string | null {
	const actions = (raw as { actions?: unknown } | null)?.actions;
	if (!Array.isArray(actions)) return null;

	for (let i = 0; i < actions.length; i++) {
		const action = actions[i] as Record<string, unknown> | null;
		if (action === null || typeof action !== "object") continue;
		const kind = action.action as ActionKind;
		const fields = ACTION_PATH_FIELDS[kind] ?? [];
		for (const field of fields) {
			if (!Object.prototype.hasOwnProperty.call(action, field)) continue;
			if (action[field] === "" && EMPTY_ALLOWED.has(`${kind}.${field}`)) continue;
			const reason = unsafeReason(action[field], hooksDir, configDir);
			if (reason !== null) {
				return `/actions/${i}: ${String(action.id)} ${kind}.${field} "${String(action[field])}" ${reason}. Hashi runs nothing from this set`;
			}
		}
	}
	return null;
}
