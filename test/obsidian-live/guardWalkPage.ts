/**
 * In-page snippets of the stale-write guard walks (spec 009 T6.2).
 *
 * Why this file exists: the walks (stale-write-guards.test.ts) act on a real Obsidian as the user
 * would and read back what Hashi did. State is read off the loaded plugin and the app where that is
 * the truth (the executor's run state, the vault, the metadata cache) — not off markup that may
 * change; only what the user decides by looking is read from the DOM (the Instruction Fixer's cards)
 * and only buttons are located there, to be clicked with real input by the suite. Each function
 * returns one self-contained expression for `Driver.eval`; every value is embedded with `lit()`
 * (page.ts — the only safe way, CodeQL js/bad-code-sanitization).
 *
 * Pure strings, so the Fixer snippets are unit-tested in jsdom against the markup the real render
 * layer produces (test/unit/obsidian-live/guardWalkPage.test.ts).
 */
import { lit, sync } from "./page";
import type { ActionPoint } from "./pageActions";
import { PLUGIN_ID } from "./vault";

/** `VIEW_TYPE_INSTRUCTION_FIXER` (src/ui/instruction-fixer/index.ts imports `obsidian`, so it is repeated here; unit-tested). */
export const FIXER_VIEW_TYPE = "miyo-instruction-fixer";

// ── The executor ──────────────────────────────────────────────────────

/** An action's outcome as the summary holds it. `reason` may quote an anchor: never print it for a real set. */
export interface RunOutcome {
	kind: string;
	reason: string | null;
	refusal: { field: string; path: string } | null;
}

export interface RunRecord {
	id: string;
	kind: string;
	fileId: string;
	outcome: RunOutcome | null;
}

/** The executor's run state (`plugin.executor.state.get()`), reduced to plain data. */
export interface RunSnapshot {
	/** "idle" | "preparing" | "previewing" | "running" | "summary" | "validation-failed", or "no-executor". */
	kind: string;
	records: RunRecord[];
	counts: Record<string, number> | null;
	logFilePath: string | null;
	/** validation-failed only: the message per refused set. */
	failures: string[];
}

export type StartResult = "started" | "busy" | "no-executor";

/** Starts Hashi's executor on one set, as its command does (the run is not awaited: it waits at the preview). */
export function startRunSnippet(setPath: string): string {
	return `(() => {
		const p = app.plugins.plugins[${lit(PLUGIN_ID)}];
		if (!p || !p.executor) return "no-executor";
		if (p.executor.busy) return "busy";
		void p.executor.execute({ kind: "single-file", sourcePath: ${lit(setPath)} });
		return "started";
	})()`;
}

export function runStateSnippet(): string {
	return `(() => {
		const p = app.plugins.plugins[${lit(PLUGIN_ID)}];
		if (!p || !p.executor) return { kind: "no-executor", records: [], counts: null, logFilePath: null, failures: [] };
		const s = p.executor.state.get();
		const outcome = (o) => (o ? { kind: o.kind, reason: typeof o.reason === "string" ? o.reason : null, refusal: o.refusal ? { field: o.refusal.field, path: o.refusal.path } : null } : null);
		return {
			kind: s.kind,
			records: Array.isArray(s.records) ? s.records.map((r) => ({ id: r.id, kind: r.kind, fileId: r.fileId, outcome: outcome(r.outcome) })) : [],
			counts: s.counts ? { ...s.counts } : null,
			logFilePath: typeof s.logFilePath === "string" ? s.logFilePath : null,
			failures: s.perFileFailures ? [...s.perFileFailures.values()] : [],
		};
	})()`;
}

/**
 * Returns a finished run to idle when its dialog is gone — recovery between checks only, never a
 * walked action. The summary dialog's Close button does this; a dialog closed any other way (the
 * harness's UI reset after a failed check) leaves the state at "summary", and the next run would
 * get no dialog. Answers what it found: "idle", "released", "dialog-open" or the state it left alone.
 */
export function releaseFinishedRunSnippet(): string {
	return `(() => {
		const p = app.plugins.plugins[${lit(PLUGIN_ID)}];
		if (!p || !p.executor) return "no-executor";
		const kind = p.executor.state.get().kind;
		if (kind === "idle") return "idle";
		if (kind !== "summary" && kind !== "validation-failed") return kind;
		if (document.querySelector(".modal-container .hashi-execution-modal")) return "dialog-open";
		p.executor.state.set({ kind: "idle" });
		return "released";
	})()`;
}

export interface ExecutorIndicator {
	classes: string[];
	/** aria-label = tooltip. */
	label: string;
}

/** The 橋 status-bar item with all its classes (statusBarSnippet only knows idle/running/error), null when absent. */
export function executorIndicatorSnippet(): string {
	return `(() => {
		const el = document.querySelector(".hashi-status-bar-bridge");
		return el ? { classes: [...el.classList], label: el.getAttribute("aria-label") || "" } : null;
	})()`;
}

// ── The vault, as a user changes it ───────────────────────────────────

/** Whether Obsidian has indexed every path of `paths` (a run resolves files through the vault index). */
export function indexedSnippet(paths: readonly string[]): string {
	return `${lit(paths)}.filter((p) => app.vault.getAbstractFileByPath(p) === null)`;
}

/** Replaces a note's content through `app.vault.modify`, as an edit in Obsidian does; false when there is no such file. */
export function modifyNoteSnippet(path: string, content: string): string {
	return `(async () => {
		const file = app.vault.getAbstractFileByPath(${lit(path)});
		if (!file) return false;
		await app.vault.modify(file, ${lit(content)});
		return true;
	})()`;
}

/** Renames a note through `app.fileManager.renameFile`, as a rename in the file explorer does. */
export function renameNoteSnippet(from: string, to: string): string {
	return `(async () => {
		const file = app.vault.getAbstractFileByPath(${lit(from)});
		if (!file) return false;
		await app.fileManager.renameFile(file, ${lit(to)});
		return true;
	})()`;
}

/**
 * A frontmatter property as the metadata cache has it right now (null: no file, no cache entry yet, no
 * such property). Obsidian rebuilds the cache asynchronously after a write, and `edit_frontmatter`
 * looks at it before it opens a write — a walk waits for the cache before it runs the set.
 */
export function frontmatterSnippet(path: string, property: string): string {
	return `(() => {
		const file = app.vault.getAbstractFileByPath(${lit(path)});
		const cache = file ? app.metadataCache.getFileCache(file) : null;
		const value = cache && cache.frontmatter ? cache.frontmatter[${lit(property)}] : undefined;
		return value === undefined ? null : value;
	})()`;
}

/** The notes whose metadata cache entry is still missing (a fresh vault is indexed in the background). */
export function uncachedSnippet(paths: readonly string[]): string {
	return `${lit(paths)}.filter((p) => { const f = app.vault.getAbstractFileByPath(p); return !f || !app.metadataCache.getFileCache(f); })`;
}

// ── The Instruction Fixer ─────────────────────────────────────────────

export interface FixerPane {
	/** "Current in note" or "Tomo proposes". */
	title: string;
	text: string;
	/** A placeholder ("Reading the note…", "(empty)", …) rather than note text. */
	placeholder: boolean;
}

export interface FixerCard {
	id: string;
	/** "I07 · add_relationship". */
	header: string;
	/** The section it is listed under: "Needs repair", "Applied", "Not attempted", "Dropped", … */
	section: string;
	badge: string;
	/** "needs your decision", "read-only", … or null. */
	tag: string | null;
	/** Muted, nothing to decide or repair (`hashi-if-card--readonly`). */
	readOnly: boolean;
	/** The refusal panel's panes, in order; [] without a panel. */
	panes: FixerPane[];
	/** The decision buttons of the refusal panel. */
	buttons: { label: string; disabled: boolean }[];
	/** What the card says after a decision ("The note changed again — review the new text."). */
	status: string | null;
	/** "You dropped this change. It will not be attempted again." on a dropped card. */
	dropped: string | null;
	/** "Skipped in every run: it depends on I08, which you dropped." */
	skipped: string | null;
}

export interface FixerState {
	open: boolean;
	/** The set the leaf shows. */
	docPath: string | null;
	cards: FixerCard[];
}

/** The Fixer leaf's root, or null: shared by the two Fixer snippets. */
const FIXER_ROOT = `
	const __fixerLeaf = __app && __app.workspace && typeof __app.workspace.getLeavesOfType === "function" ? __app.workspace.getLeavesOfType(${lit(FIXER_VIEW_TYPE)})[0] || null : null;
	const __fixerView = __fixerLeaf ? __fixerLeaf.view : null;
	const __fixerRoot = __fixerView && __fixerView.containerEl && __fixerView.containerEl.isConnected ? __fixerView.containerEl : null;
	const __fixerCard = (id) => (__fixerRoot ? [...__fixerRoot.querySelectorAll(".hashi-if-card")].find((c) => c.getAttribute("data-action-id") === id) || null : null);
`;

/** The Instruction Fixer leaf as the user sees it: one entry per card. */
export function fixerStateSnippet(): string {
	return sync(`${FIXER_ROOT}
	if (!__fixerRoot) return { open: false, docPath: null, cards: [] };
	const state = typeof __fixerView.getState === "function" ? __fixerView.getState() : null;
	const text = (root, sel) => { const el = root.querySelector(sel); return el ? __text(el) : null; };
	const cards = [...__fixerRoot.querySelectorAll(".hashi-if-card")].map((card) => {
		const group = card.closest(".hashi-if-group");
		return {
			id: card.getAttribute("data-action-id") || "",
			header: text(card, ".hashi-if-card-id") || "",
			section: group ? text(group, ".hashi-if-group-label") || "" : "",
			badge: text(card, ".hashi-if-badge") || "",
			tag: text(card, ".hashi-if-card-tag"),
			readOnly: card.classList.contains("hashi-if-card--readonly"),
			panes: [...card.querySelectorAll(".hashi-if-refusal-pane")].map((pane) => {
				const body = pane.querySelector(".hashi-if-refusal-text");
				return {
					title: text(pane, ".hashi-if-refusal-pane-title") || "",
					text: body ? body.textContent || "" : "",
					placeholder: !!body && body.classList.contains("hashi-if-refusal-text--placeholder"),
				};
			}),
			buttons: [...card.querySelectorAll(".hashi-if-refusal-buttons button")].map((b) => ({ label: __text(b), disabled: b.disabled === true })),
			status: text(card, ".hashi-if-refusal-status"),
			dropped: text(card, ".hashi-if-refusal-dropped"),
			skipped: text(card, ".hashi-if-refusal-skipped"),
		};
	});
	return { open: true, docPath: state && typeof state.docPath === "string" ? state.docPath : null, cards };`);
}

/** Where to click a decision button, and whether a click there reaches it. */
export interface FixerButtonPoint extends ActionPoint {
	disabled: boolean;
	/** The element at the point is the button (or inside it); null where the document cannot hit-test. */
	hits: boolean | null;
}

/** Decision button `label` ("Apply anyway", "Drop") of card `actionId`, scrolled into view; null when absent. */
export function fixerButtonPointSnippet(actionId: string, label: string): string {
	return sync(`${FIXER_ROOT}
	const card = __fixerCard(${lit(actionId)});
	const button = card ? [...card.querySelectorAll(".hashi-if-refusal-buttons button")].find((b) => __text(b) === ${lit(label)}) || null : null;
	if (!button) return null;
	if (typeof button.scrollIntoView === "function") button.scrollIntoView({ block: "center", inline: "nearest" });
	const r = button.getBoundingClientRect();
	if (!(r.width > 0 && r.height > 0)) return null;
	const x = r.left + r.width / 2, y = r.top + r.height / 2;
	const doc = button.ownerDocument;
	const at = typeof doc.elementFromPoint === "function" ? doc.elementFromPoint(x, y) : undefined;
	return {
		x, y,
		rect: { x: r.left, y: r.top, width: r.width, height: r.height },
		mainDocument: doc === document,
		via: "fixer-button",
		disabled: button.disabled === true,
		hits: at === undefined ? null : !!at && (at === button || button.contains(at)),
	};`);
}

/**
 * Opens the Fixer on `docPath` the way Hashi's opener does (reuse the leaf, else a vertical split) —
 * for a check that must not depend on the one before it having left the leaf open.
 */
export function openFixerSnippet(docPath: string): string {
	return `(async () => {
		const existing = app.workspace.getLeavesOfType(${lit(FIXER_VIEW_TYPE)});
		const leaf = existing[0] || app.workspace.getLeaf("split", "vertical");
		await leaf.setViewState({ type: ${lit(FIXER_VIEW_TYPE)}, active: true, state: { docPath: ${lit(docPath)} } });
		await app.workspace.revealLeaf(leaf);
		return true;
	})()`;
}
