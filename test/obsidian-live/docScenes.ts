// Ported from MMoMM-org/obsidian-manabi test/live/docScenes.ts (MIT). Changes: Hashi's 12 scenes on the
// invented docs vault (docsVault.ts) replace Manabi's notes/forms/settings scenes; regions are in-page
// snippets that name the window holding them (settings window on 1.15); status-bar strips are composed
// in the page from clones of the real items; executor scenes hold the run at the `.cjs` gate hook.
/**
 * The docs screenshot scenes (spec 008 T4.3, SDD ADR-9, PRD F6 AC1/AC5).
 *
 * Why this file exists: each image in assets/ that the user docs link is the result of one scene that
 * brings a temporary Obsidian on the docs demo vault into the pictured state and names the region to
 * capture. Executor scenes run the real instruction sets: the progress state is held by the gate hook
 * (`window.__hashiDocGate`), every run is finished and the vault files restored by an undo step, so the
 * next scene starts from the same vault. The 橋 strip shows the executor indicator's three REAL states
 * (idle; running, held at the gate; error, captured inside its ~10 s window) side by side; the 友 strip
 * is STAGED for connected/reconnecting (CSS classes on clones — no Tomo container in the docs run) next
 * to the real disconnected state, and the docs caption says so (owner decision, ADR-9).
 *
 * Type-checked only (npm run build); it imports the driver, so unit tests never import it. Pure parts
 * live in docShotsPlan.ts.
 */
import type { Cleanup } from "./cleanups";
import {
	DOCS_FAILING_SET,
	DOCS_FROZEN_CLOCK,
	DOCS_INBOX,
	DOCS_INSTRUCTION_SET,
	DOCS_RUN_LOG,
	docGateReachedSnippet,
	docsVault,
	holdDocGateSnippet,
	releaseDocGateSnippet,
} from "./docsVault";
import { DOC_SHOT_NAMES, type DocShot, type Region } from "./docShotsPlan";
import type { Driver } from "./driver";
import { ESCAPE, clickAt, mouse, pressKey } from "./input";
import { lit, statusBarSnippet, sync, type ModalState, type StatusBarState } from "./page";
import { selectorPointSnippet, type ActionPoint } from "./pageActions";
import { PLUGIN_ID } from "./vault";
import { sleep } from "./wait";

/** What a scene gets: the current driver (replaced by a relaunch), the bridge port of the vault seed, undo registration. */
export interface DocContext {
	readonly d: Driver;
	readonly ports: { bridge: number };
	onCleanup(fn: Cleanup): void;
}

/** How long a whole executor run may take to finish in an undo step. */
const RUN_FINISH_MS = 45_000;
/** Pixels around a menu/strip region. */
const PAD = 8;

// ── Regions (in-page) ─────────────────────────────────────────────────

/** Union of the first shown match of each selector (one document), grown by `pad` within the viewport. */
export function unionRegion(describe: string, selectors: readonly string[], pad = 0): Region {
	return {
		describe,
		snippet: sync(`${UNION}
	const els = ${lit(selectors)}.map((sel) => __all(sel).find(__shown) || null);
	if (els.some((el) => el === null)) return null;
	const doc = els[0].ownerDocument;
	if (els.some((el) => el.ownerDocument !== doc)) return null;
	return __hashiUnion(els, ${lit(pad)});`),
	};
}

/** The Hashi settings groups under `headings` (adjacent), plus the headingless groups after the last one when `following`. */
export function settingsGroupsRegion(describe: string, headings: readonly string[], following = false): Region {
	return {
		describe,
		snippet: sync(`${UNION}
	const content = __hashi();
	if (!content) return null;
	const groups = [...content.querySelectorAll(".setting-group")];
	const headingOf = (g) => { const h = g.querySelector(".setting-item-heading"); return h ? __rowName(h) : null; };
	const picked = ${lit(headings)}.map((name) => groups.find((g) => headingOf(g) === name) || null);
	if (picked.some((g) => g === null)) return null;
	if (${lit(following)}) {
		for (let g = picked[picked.length - 1].nextElementSibling; g; g = g.nextElementSibling) {
			if (!g.classList.contains("setting-group")) continue;
			if (headingOf(g) !== null) break;
			picked.push(g);
		}
	}
	picked[0].scrollIntoView({ block: "start" });
	return __hashiUnion(picked, 0);`),
	};
}

/** Shared by the region snippets: union of element rects grown by `pad`, clamped to the element's viewport. */
const UNION = String.raw`const __hashiUnion = (els, pad) => {
		const win = __win(els[0]);
		const rs = els.map((el) => el.getBoundingClientRect());
		const left = Math.max(0, Math.floor(Math.min(...rs.map((r) => r.left)) - pad));
		const top = Math.max(0, Math.floor(Math.min(...rs.map((r) => r.top)) - pad));
		const right = Math.min(win.innerWidth, Math.ceil(Math.max(...rs.map((r) => r.right)) + pad));
		const bottom = Math.min(win.innerHeight, Math.ceil(Math.max(...rs.map((r) => r.bottom)) + pad));
		return { rect: { x: left, y: top, width: right - left, height: bottom - top }, mainDocument: els[0].ownerDocument === document };
	};`;

// ── Status-bar strips (in-page) ───────────────────────────────────────

const STRIP_ID = "hashi-doc-strip";
const STRIP_GLOBAL = "__hashiDocStrip";

/**
 * Clones the status-bar item `selector` into the strip's list with `caption`. `stage` swaps the clone's
 * state class (staged 友 states); without it the clone shows the item's real state. Returns its class list.
 */
function snapshotSnippet(selector: string, caption: string, stage?: { states: readonly string[]; set: string }): string {
	return `(() => {
		const el = document.querySelector(${lit(selector)});
		if (!el) return null;
		const clone = el.cloneNode(true);
		clone.removeAttribute("id");
		${stage === undefined ? "" : `for (const c of ${lit(stage.states)}) clone.classList.remove(c); clone.classList.add(${lit(stage.set)});`}
		(window.${STRIP_GLOBAL} = window.${STRIP_GLOBAL} || []).push({ clone, caption: ${lit(caption)} });
		return [...clone.classList];
	})()`;
}

/** Shows the collected clones side by side with their captions in one strip (a `.status-bar` styled box, top left). */
function showStripSnippet(): string {
	return `(() => {
		const items = window.${STRIP_GLOBAL} || [];
		document.getElementById(${lit(STRIP_ID)})?.remove();
		const strip = document.createElement("div");
		strip.id = ${lit(STRIP_ID)};
		strip.className = "status-bar";
		strip.setAttribute("style", "position: fixed; left: 40px; top: 40px; right: auto; bottom: auto; display: flex; gap: 28px; align-items: center; padding: 8px 16px; border: 1px solid var(--background-modifier-border); border-radius: 6px; z-index: 1000;");
		for (const { clone, caption } of items) {
			const cell = document.createElement("div");
			cell.setAttribute("style", "display: flex; gap: 8px; align-items: center;");
			const label = document.createElement("span");
			label.textContent = caption;
			cell.append(clone, label);
			strip.append(cell);
		}
		document.body.append(strip);
		return items.length;
	})()`;
}

function removeStripSnippet(): string {
	return `(() => { document.getElementById(${lit(STRIP_ID)})?.remove(); delete window.${STRIP_GLOBAL}; return true; })()`;
}

// ── Executor runs ─────────────────────────────────────────────────────

/** Starts the executor on one instruction set (Hashi's own executor, as the command does); false without it. */
function executeSetSnippet(sourcePath: string): string {
	return `(() => {
		const p = app.plugins.plugins[${lit(PLUGIN_ID)}];
		if (!p || !p.executor) return false;
		void p.executor.execute({ kind: "single-file", sourcePath: ${lit(sourcePath)} });
		return true;
	})()`;
}

type RunStep = "done" | "disclosure" | "closing" | "cancelling" | "running";

/**
 * One step towards "no run in flight": the gate released, a hook disclosure answered "Disable", a
 * preview cancelled, a summary closed (in-page clicks: undo only, never a pictured action).
 */
function finishRunStepSnippet(): string {
	return `(() => {
		${releaseDocGateSnippet()};
		const modals = [...document.querySelectorAll(".modal-container .modal")];
		const button = (m, text) => [...m.querySelectorAll("button")].find((b) => b.textContent.trim() === text) || null;
		const disclosure = modals.find((m) => m.querySelector(".hashi-hook-disclosure-modal-title"));
		if (disclosure) { button(disclosure, "Disable")?.click(); return "disclosure"; }
		const run = modals.find((m) => m.querySelector(".hashi-execution-modal"));
		if (!run) return "done";
		if (button(run, "Close")) { button(run, "Close").click(); return "closing"; }
		if (button(run, "Execute")) { button(run, "Cancel")?.click(); return "cancelling"; }
		return "running";
	})()`;
}

/** Writes the docs vault's content files back and removes extra inbox files (run logs); returns what changed. */
function restoreVaultSnippet(files: Readonly<Record<string, string>>): string {
	return `(async () => {
		const adapter = app.vault.adapter;
		const files = ${lit(files)};
		let written = 0;
		for (const [path, content] of Object.entries(files)) {
			const now = (await adapter.exists(path)) ? await adapter.read(path) : null;
			if (now !== content) { await adapter.write(path, content); written++; }
		}
		const removed = [];
		const listing = (await adapter.exists(${lit(DOCS_INBOX)})) ? await adapter.list(${lit(DOCS_INBOX)}) : { files: [] };
		for (const path of listing.files) if (!(path in files)) { await adapter.remove(path); removed.push(path); }
		return { written, removed };
	})()`;
}

/** The vault content the executor scenes may change: every docs vault text file outside `.obsidian/` and the hooks. */
function restorableFiles(ports: { bridge: number }): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [path, content] of Object.entries(docsVault(ports))) {
		if (typeof content === "string" && !path.startsWith(".obsidian/") && !path.startsWith(".tomo-hashi/")) out[path] = content;
	}
	return out;
}

/** Ends any run (gate released, dialogs answered/closed) and restores the vault; safe to call twice. */
async function endRun(ctx: DocContext): Promise<void> {
	const deadline = Date.now() + RUN_FINISH_MS;
	let doneReads = 0;
	let last: RunStep = "running";
	while (doneReads < 2) {
		if (Date.now() > deadline) throw new Error(`the executor run did not finish within ${RUN_FINISH_MS} ms (last step: ${last})`);
		last = await ctx.d.eval<RunStep>(finishRunStepSnippet());
		doneReads = last === "done" ? doneReads + 1 : 0;
		await sleep(300);
	}
	await ctx.d.eval(restoreVaultSnippet(restorableFiles(ctx.ports)));
}

const executionDialog = (ms: readonly ModalState[], button: string) => ms.some((m) => m.buttons.includes(button) && m.buttons.includes("Cancel"));

/**
 * Starts a run on `set` (the gate held first when `hold`), registers its undo, and confirms the preview
 * (executionMode "confirm") with a real click on Execute.
 */
async function startRun(ctx: DocContext, set: string, hold: boolean): Promise<void> {
	const d = ctx.d;
	ctx.onCleanup(() => endRun(ctx));
	if (hold) await d.eval(holdDocGateSnippet());
	if (!(await d.eval<boolean>(executeSetSnippet(set)))) throw new Error(`Hashi's executor is not reachable (app.plugins.plugins["${PLUGIN_ID}"].executor)`);
	await d.until(() => d.modals(), (ms) => executionDialog(ms, "Execute"), `the execution preview of ${set}`);
	await d.clickModalButton("Execute");
}

async function untilGate(d: Driver): Promise<void> {
	await d.until(() => d.eval<boolean>(docGateReachedSnippet()), (reached) => reached, "the run to wait at the gate hook (before-link_to_moc)", 20_000);
}

async function untilExecutor(d: Driver, state: string): Promise<StatusBarState> {
	return d.until(() => d.eval<StatusBarState>(statusBarSnippet()), (s) => s.executor?.state === state, `the 橋 indicator in ${state}`);
}

const EXECUTION_MODAL = unionRegion("the execution modal", [".modal-container .modal:has(.hashi-execution-modal)"]);

// ── Mouse, menus ──────────────────────────────────────────────────────

async function pointOf(d: Driver, selector: string, what: string): Promise<ActionPoint> {
	return d.until(() => d.eval<ActionPoint | null>(selectorPointSnippet(selector)), (p) => p !== null, what) as Promise<ActionPoint>;
}

/** Right click through CDP (opens Obsidian's context menu like a real one). */
async function rightClick(d: Driver, at: ActionPoint): Promise<void> {
	await mouse(d.main, "mouseMoved", at);
	for (const type of ["mousePressed", "mouseReleased"] as const) {
		await d.main.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "right", buttons: type === "mousePressed" ? 2 : 0, clickCount: 1 });
	}
}

const menuTitlesSnippet = (): string => `[...document.querySelectorAll(".menu .menu-item-title")].map((t) => t.textContent.trim())`;

/** Closes an open Obsidian menu (Escape, then any leftover removed). */
async function closeMenus(d: Driver): Promise<void> {
	await pressKey(d.main, ESCAPE);
	await d.eval(`(() => { document.querySelectorAll(".menu").forEach((m) => m.remove()); return true; })()`);
}

// ── Scenes ────────────────────────────────────────────────────────────

async function settingsScene(ctx: DocContext, region: Region): Promise<Region> {
	await ctx.d.openSettings("hashi");
	return region;
}

async function tomoStrip(ctx: DocContext): Promise<Region> {
	const d = ctx.d;
	ctx.onCleanup(() => d.eval(removeStripSnippet()).then(() => undefined));
	await d.until(() => d.eval<StatusBarState>(statusBarSnippet()), (s) => s.tomo?.state === "is-disconnected", "the 友 item disconnected (no Tomo container in the docs run)");
	const states = ["is-connected", "is-reconnecting", "is-disconnected", "is-error"];
	await d.eval(snapshotSnippet(".hashi-status-bar", "Connected", { states, set: "is-connected" }));
	await d.eval(snapshotSnippet(".hashi-status-bar", "Reconnecting", { states, set: "is-reconnecting" }));
	await d.eval(snapshotSnippet(".hashi-status-bar", "Disconnected"));
	await d.eval(showStripSnippet());
	return unionRegion("the 友 strip", [`#${STRIP_ID}`]);
}

async function tomoPopover(ctx: DocContext): Promise<Region> {
	const d = ctx.d;
	ctx.onCleanup(() => closeMenus(d));
	await clickAt(d.main, await pointOf(d, ".hashi-status-bar", "the 友 status-bar item"));
	await d.until(() => d.eval<string[]>(menuTitlesSnippet()), (t) => t.includes("Open chat window"), "the 友 popover menu");
	return unionRegion("the 友 popover with its status-bar item", [".menu", ".hashi-status-bar"], PAD);
}

async function bridgeStrip(ctx: DocContext): Promise<Region> {
	const d = ctx.d;
	ctx.onCleanup(() => d.eval(removeStripSnippet()).then(() => undefined));
	await untilExecutor(d, "is-idle");
	await d.eval(snapshotSnippet(".hashi-status-bar-bridge", "Idle"));

	await startRun(ctx, DOCS_INSTRUCTION_SET, true);
	await untilGate(d);
	await untilExecutor(d, "is-running");
	await d.eval(snapshotSnippet(".hashi-status-bar-bridge", "Running"));
	await endRun(ctx);

	// The failing set passes the (released) gate and fails at execution: summary with 1 failure → is-error
	// for ~10 s, as long as the summary stays open (closing it returns to idle) — snapshot right away.
	await startRun(ctx, DOCS_FAILING_SET, false);
	await untilExecutor(d, "is-error");
	await d.eval(snapshotSnippet(".hashi-status-bar-bridge", "Error"));
	await endRun(ctx);

	await d.eval(showStripSnippet());
	return unionRegion("the 橋 strip", [`#${STRIP_ID}`]);
}

const PEER_NOTE = DOCS_INSTRUCTION_SET.replace(/\.json$/, ".md");

async function fileMenu(ctx: DocContext): Promise<Region> {
	const d = ctx.d;
	const collapsed = await d.eval<boolean>(`app.workspace.leftSplit.collapsed`);
	ctx.onCleanup(async () => {
		await closeMenus(d);
		if (collapsed) await d.eval(`(app.workspace.leftSplit.collapse(), true)`);
	});
	const revealed = await d.eval<boolean>(`(() => {
		const leaf = app.workspace.getLeavesOfType("file-explorer")[0];
		const file = app.vault.getAbstractFileByPath(${lit(PEER_NOTE)});
		if (!leaf || !file) return false;
		app.workspace.leftSplit.expand();
		app.workspace.revealLeaf(leaf);
		leaf.view.revealInFolder(file);
		return true;
	})()`);
	if (!revealed) throw new Error(`no file explorer, or ${PEER_NOTE} is not in the vault`);
	const title = `.nav-file-title[data-path=${JSON.stringify(PEER_NOTE)}]`;
	await rightClick(d, await pointOf(d, title, `${PEER_NOTE} in the file explorer`));
	await d.until(() => d.eval<string[]>(menuTitlesSnippet()), (t) => t.includes("Execute instructions…"), "the file menu with Execute instructions…");
	return unionRegion("the file menu with its file", [".menu", title], PAD);
}

async function executorProgress(ctx: DocContext): Promise<Region> {
	await startRun(ctx, DOCS_INSTRUCTION_SET, true);
	await untilGate(ctx.d);
	await ctx.d.until(() => ctx.d.modals(), (ms) => executionDialog(ms, "Cancel") && !executionDialog(ms, "Execute"), "the progress view");
	return EXECUTION_MODAL;
}

async function executorSummary(ctx: DocContext): Promise<Region> {
	await startRun(ctx, DOCS_INSTRUCTION_SET, false);
	await ctx.d.until(() => ctx.d.modals(), (ms) => ms.some((m) => m.buttons.includes("Close") && m.text.includes("run-log")), "the summary view with its run log", 30_000);
	return EXECUTION_MODAL;
}

async function runLog(ctx: DocContext): Promise<Region> {
	const d = ctx.d;
	const opened = await d.eval<boolean>(`(async () => {
		const file = app.vault.getAbstractFileByPath(${lit(DOCS_RUN_LOG)});
		if (!file) return false;
		await app.workspace.getLeaf(false).openFile(file, { active: true, state: { mode: "preview" } });
		return true;
	})()`);
	if (!opened) throw new Error(`${DOCS_RUN_LOG} is not in the vault`);
	await d.until(
		() => d.eval<string>(`(document.querySelector(".workspace-leaf.mod-active .markdown-reading-view") || {}).textContent || ""`),
		(text) => text.includes("Hashi run log") && text.includes("link_to_moc"),
		"the run log in reading view",
	);
	return unionRegion("the run log view", [".workspace-leaf.mod-active .view-content"]);
}

async function hookDisclosure(ctx: DocContext): Promise<Region> {
	await startRun(ctx, DOCS_INSTRUCTION_SET, false);
	await ctx.d.untilModal(/^Enable hook: /);
	return unionRegion("the hook disclosure dialog", [".modal-container .modal:has(.hashi-hook-disclosure-modal-title)"]);
}

/** Reset between shots: leftovers of a scene that did not get to register its undo. */
export async function resetDocWindow(d: Driver): Promise<void> {
	await d.eval(removeStripSnippet());
	await d.eval(releaseDocGateSnippet());
	await d.eval(`(() => { document.querySelectorAll(".menu").forEach((m) => m.remove()); return true; })()`);
	await d.resetUi();
}

/** Moves the pointer off every control (no hover highlight in a shot). */
export async function mouseAway(d: Driver): Promise<void> {
	await mouse(d.main, "mouseMoved", { x: 1, y: 1 });
}

/** The 12 docs shots, in DOC_SHOT_NAMES order (hook-disclosure last: its "ask" policy needs a relaunch). */
export const DOC_SHOTS: readonly DocShot<DocContext>[] = [
	{ name: "settings-tab-chat-context", scene: (c) => settingsScene(c, settingsGroupsRegion("the Tomo chat and Tomo context groups", ["Tomo chat", "Tomo context"])) },
	{ name: "settings-tab-instruction-executor", scene: (c) => settingsScene(c, settingsGroupsRegion("the Instruction executor group", ["Instruction executor"])) },
	{ name: "settings-suggestion-editor", scene: (c) => settingsScene(c, settingsGroupsRegion("the Suggestions editor group and its lists", ["Suggestions editor"], true)) },
	{ name: "settings-connection", scene: (c) => settingsScene(c, settingsGroupsRegion("the Tomo chat group", ["Tomo chat"])) },
	{ name: "status-bar-tomo", scene: tomoStrip },
	{ name: "status-bar-tomo-popover", scene: tomoPopover, hideStatusBar: false },
	{ name: "status-bar-bridge", scene: bridgeStrip },
	{ name: "file-menu-execute", scene: fileMenu },
	{ name: "executor-progress", scene: executorProgress, frozenClock: DOCS_FROZEN_CLOCK },
	{ name: "executor-summary", scene: executorSummary, frozenClock: DOCS_FROZEN_CLOCK },
	{ name: "run-log", scene: runLog, frozenClock: DOCS_FROZEN_CLOCK },
	{ name: "hook-disclosure", scene: hookDisclosure, settings: { hooksPolicy: "ask" } },
];

/** Throws when the registry drifted from DOC_SHOT_NAMES (the unit-tested list). */
export function assertDocShotRegistry(): void {
	const names = DOC_SHOTS.map((s) => s.name).join(",");
	if (names !== DOC_SHOT_NAMES.join(",")) throw new Error(`docScenes DOC_SHOTS (${names}) differ from DOC_SHOT_NAMES (${DOC_SHOT_NAMES.join(",")})`);
}
