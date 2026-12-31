/**
 * fullApplyCleanup — opt-in removal of a finished instruction set (#146).
 *
 * ADR-018 §4 (amended 2026-10-11, Kokoro 76e0fba) makes cleanup after a full
 * apply OPTIONAL and default-off: applied docs stay in the inbox unless the
 * user enables `cleanupAfterFullApply`. When enabled, the executor calls this
 * once per instruction set whose every action is handled (applied, already
 * done, dropped, or withheld by a dropped dependency). The handled gate lives
 * in the executor; this module only performs the ordered cleanup:
 *
 *   1. read `tomo.sources[]` from the `.md` peer's frontmatter (ADR-018's
 *      source of truth) and, in the same write, flip `tomo.state=applied`
 *      by frontmatter MERGE;
 *   3. trash every `sources[].path`, then the `.md` peer, then the `.json`.
 *
 * Only sources inside the Tomo inbox folder are trashed. `sources[]` names the
 * upstream inbox docs a set came from; a path outside the inbox (a filed note,
 * e.g. the target of an amend set) is never an upstream doc, so it is skipped
 * with a warning rather than trusted (Tomo handoff 2026-12-21, Ask 2.1).
 *
 * Of those, a source named by a `delete_source` that is NOT applied stays
 * (spec 009 F4-AC6). A set can be fully handled while a deletion was refused,
 * dropped or withheld; that source is the user's to keep, so it is left with
 * a warning. The executor builds that set with `withheldDeletionSources`.
 * Every other source goes as before, including one no deletion names: real
 * sets list the suggestions doc in `sources[]` without a `delete_source` for
 * it, and keeping it while the instructions doc goes would make Tomo
 * synthesise the set again (see the next paragraph).
 *
 * The order is load-bearing: the instructions doc's `sources[]` is Tomo's only
 * record that the work is done. If the doc disappears while an approved
 * suggestions doc remains, Tomo synthesises the set again. So any trash
 * failure stops the cleanup and the doc is kept. A source that is already gone
 * is fine (warn + continue), because it can no longer trigger re-synthesis.
 *
 * Best-effort and never throws: everything that goes wrong lands in
 * `warnings`, which the run log records as paths only (Constitution L2).
 * `stopped` tells the two kinds of warning apart: the clean-up ended before
 * the set was removed, or it removed the set and only left a source behind.
 *
 * No import 'obsidian' at this layer — runs on the VaultFS port.
 */

import type { Action } from "../schema/types.js";
import type { VaultFS } from "../vault/VaultFS.js";
import type { Clock } from "./state.js";
import { derivePeerPath } from "./peerCheckboxSync.js";
import { denyListMatch, normalizeAndContain } from "../util/paths.js";

/** Sentinel thrown inside processFrontMatter to abort the write. */
const NO_SOURCES = new Error("no tomo.sources");

export interface CleanupReport {
	readonly fileId: string;
	/** Paths actually trashed, in trash order. */
	readonly trashed: readonly string[];
	readonly warnings: readonly string[];
	/**
	 * True when the clean-up ended before the set was removed: no instructions
	 * doc, no `tomo.sources`, a failed trash, or an unexpected error. A source
	 * that was left on purpose or was already gone only warns; the set is
	 * removed all the same, so that is not a stop.
	 */
	readonly stopped: boolean;
}

/**
 * Vault-relative paths of the `delete_source` actions that are not applied:
 * neither flagged `applied` in the set nor completed in this run. A path that
 * does not normalize into the vault names nothing.
 */
export function withheldDeletionSources(
	actions: readonly Action[],
	completedThisRun: readonly string[] | undefined,
): ReadonlySet<string> {
	const completed = new Set(completedThisRun ?? []);
	const paths = new Set<string>();
	for (const action of actions) {
		if (action.action !== "delete_source") continue;
		if (action.applied === true || completed.has(action.id)) continue;
		const safe = normalizeAndContain(action.source_path);
		if (safe.ok && safe.vaultRelativePath !== "") paths.add(safe.vaultRelativePath);
	}
	return paths;
}

/**
 * @param withheldSources normalized vault-relative paths the clean-up must
 *   keep; every other `tomo.sources` path is trashed (see `withheldDeletionSources`).
 */
export async function cleanupFullyAppliedSet(
	vault: VaultFS,
	jsonPath: string,
	clock: Clock,
	hooksDir: string,
	inboxFolder: string,
	withheldSources: ReadonlySet<string>,
	/** The vault's config folder (`Vault#configDir`); "" leaves only the fixed deny list. */
	configDir = "",
): Promise<CleanupReport> {
	const mdPath = derivePeerPath(jsonPath);
	const trashed: string[] = [];
	const warnings: string[] = [];
	const stoppedReport = (): CleanupReport => ({ fileId: jsonPath, trashed, warnings, stopped: true });

	try {
		if (!(await vault.exists(mdPath))) {
			warnings.push(`no cleanup: instructions doc missing: ${mdPath}`);
			return stoppedReport();
		}

		// Sources are read inside processFrontMatter, which parses the file
		// itself, NOT via readFrontMatter: the peer-checkbox ticks rewrite this
		// .md just before cleanup, so the metadataCache is often mid-rebuild and
		// reads as "no frontmatter". Throwing NO_SOURCES aborts without a write.
		const read: { sources: string[] | null } = { sources: null };
		try {
			await vault.processFrontMatter(mdPath, (fm) => {
				read.sources = readSourcePaths(fm);
				if (read.sources === null) throw NO_SOURCES;
				const tomo = fm["tomo"] as Record<string, unknown>;
				fm["tomo"] = { ...tomo, state: "applied", updated_at: clock.now().toISOString() };
			});
		} catch (err) {
			if (err !== NO_SOURCES) throw err;
		}
		const sources = read.sources;
		if (sources === null) {
			warnings.push(`no cleanup: no tomo.sources on ${mdPath}`);
			return stoppedReport();
		}

		const seen = new Set<string>([mdPath, jsonPath]);
		for (const raw of sources) {
			const safe = normalizeAndContain(raw);
			const denied =
				safe.ok &&
				(denyListMatch(safe.vaultRelativePath, hooksDir) ||
					(configDir !== "" && denyListMatch(safe.vaultRelativePath, configDir)));
			if (!safe.ok || safe.vaultRelativePath === "" || denied) {
				warnings.push(`unsafe source path skipped: ${raw}`);
				continue;
			}
			const path = safe.vaultRelativePath;
			if (!isInsideFolder(path, inboxFolder)) {
				warnings.push(`source outside the inbox skipped: ${path}`);
				continue;
			}
			if (seen.has(path)) continue;
			seen.add(path);

			if (withheldSources.has(path)) {
				warnings.push(`source kept: deletion not applied: ${path}`);
				continue;
			}
			if (!(await vault.exists(path))) {
				warnings.push(`source already gone: ${path}`);
				continue;
			}
			if (!(await tryTrash(vault, path, trashed, warnings))) return stoppedReport();
		}

		// Doc last: .md (carries the tomo block) before the .json, so a failed
		// .md trash never leaves Tomo's record without its executable twin.
		if (!(await tryTrash(vault, mdPath, trashed, warnings))) return stoppedReport();
		if (!(await tryTrash(vault, jsonPath, trashed, warnings))) return stoppedReport();
	} catch (err) {
		warnings.push(`cleanup aborted: ${errorMessage(err)}`);
		return stoppedReport();
	}
	return { fileId: jsonPath, trashed, warnings, stopped: false };
}

async function tryTrash(
	vault: VaultFS,
	path: string,
	trashed: string[],
	warnings: string[],
): Promise<boolean> {
	try {
		await vault.trash(path);
		trashed.push(path);
		return true;
	} catch (err) {
		warnings.push(`trash failed: ${path}: ${errorMessage(err)} — instructions doc kept`);
		return false;
	}
}

/** `tomo.sources[].path` strings, or null when the block has no sources array. */
function readSourcePaths(fm: Record<string, unknown> | undefined): string[] | null {
	const tomo = fm?.["tomo"];
	if (!isRecord(tomo) || !Array.isArray(tomo["sources"])) return null;
	const paths: string[] = [];
	for (const entry of tomo["sources"] as unknown[]) {
		if (isRecord(entry) && typeof entry["path"] === "string") paths.push(entry["path"]);
	}
	return paths;
}

/** True when `path` lies inside `folder`; the vault root ("") contains every path. */
function isInsideFolder(path: string, folder: string): boolean {
	const root = folder.replace(/^\/+|\/+$/g, "");
	return root === "" || path.startsWith(`${root}/`);
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}
