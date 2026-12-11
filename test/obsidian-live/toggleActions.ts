/**
 * Toggle clicks of the live harness (spec 008 T5.2; 007 4.4, 7.3–7.5, 7.9).
 *
 * Why this file exists: in the second host run, clicks on the "Debug logging"
 * and "Enable" toggles had no effect (4.4, 7.4, 7.9 — each while a check's
 * changes were being undone right after the settings reopened) while the same
 * click worked elsewhere in the same launch. The cause is not settled from the
 * evidence, so a toggle click here is made robust and self-explaining: the
 * toggle is scrolled into view, then re-measured without scrolling until two
 * reads agree (the layout settled, the point is not stale), with a hit test
 * (in the viewport? the element at the point? the document visible and
 * focused?). A click without effect is tried once more; when none worked, the
 * error names every click's point and hit test. Before that retry the row is
 * read again, before aiming and once more right before the click: a first
 * click that took effect late (after its wait, or while the retry was aiming)
 * already shows the value, and a second click would flip it back. Only a wait
 * that timed out counts as "no effect"; any other error (CDP, row()) is rethrown.
 * Third host run: the clicks did land; the row read the hidden checkbox's
 * `checked` (which Obsidian's ToggleComponent never syncs) as "on", so a toggle
 * rendered on and clicked off still read on — page.ts now reads `is-enabled`
 * only. With a settings key, a failure also names the saved value.
 * Kept out of driver.ts (over the size guideline); unit-tested in
 * test/unit/obsidian-live/toggleActions.test.ts.
 */
import { clientOf } from "./capture";
import type { Driver } from "./driver";
import { clickAt } from "./input";
import type { SettingRow } from "./page";
import { rowPartPointSnippet, type ActionPoint, type HitTest } from "./pageActions";
import { sleep } from "./wait";

/** Clicks per toggle change before giving up (a second click covers one lost to a re-render). */
export const TOGGLE_CLICKS = 2;
/** How long one click gets to show its effect (the two together keep the former 10 s wait). */
const EFFECT_MS = 5_000;
/** Measuring reads before clicking at the last one anyway (its hit test then explains a miss). */
const SETTLE_READS = 5;

/** What a toggle click needs of the driver (a `Driver` fits). */
export type ToggleDriver = Pick<Driver, "main" | "lookup" | "eval" | "row" | "until"> & Partial<Pick<Driver, "savedSetting">>;

export interface ToggleOptions {
	/** Pause before each measuring read (unit tests: 0). */
	settleMs?: number;
	/** The toggle's settings key: a failure then names its saved value next to the shown one (a stale toggle vs a lost click). */
	savedKey?: string;
}

const TOGGLE = { kind: "toggle" } as const;

const sameRect = (a: ActionPoint, b: ActionPoint): boolean =>
	a.rect.x === b.rect.x && a.rect.y === b.rect.y && a.rect.width === b.rect.width && a.rect.height === b.rect.height;

const clickable = (p: ActionPoint): boolean => p.hit?.inViewport !== false && p.hit?.hits !== false;

function describeHit(hit: HitTest | undefined): string {
	if (hit === undefined) return "no hit test";
	return `hits=${String(hit.hits)} at=${hit.at ?? "none"} inViewport=${hit.inViewport} viewport=${hit.viewport ?? "unknown"} visibility=${hit.visibility ?? "unknown"} focused=${String(hit.focused)}`;
}

/** " (saved <key>: disk=… memory=…)" for a failure message; empty without a key, or when the read fails. */
async function describeSaved(d: ToggleDriver, key: string | undefined): Promise<string> {
	if (key === undefined || d.savedSetting === undefined) return "";
	try {
		const v = await d.savedSetting(key);
		return ` (saved ${key}: disk=${JSON.stringify(v.disk)} memory=${JSON.stringify(v.memory)})`;
	} catch (err) {
		return ` (saved ${key}: unreadable, ${err instanceof Error ? err.message : String(err)})`;
	}
}

/** Scrolls row `name`'s toggle into view, then measures until two reads agree and the hit test is clean (else the last read). */
async function aim(d: ToggleDriver, name: string, settleMs: number): Promise<ActionPoint> {
	const missing = () => new Error(`Cannot find the toggle of row "${name}" to click`);
	if ((await d.eval<ActionPoint | null>(rowPartPointSnippet(name, TOGGLE))) === null) throw missing();
	let previous: ActionPoint | null = null;
	for (let read = 1; ; read++) {
		if (settleMs > 0) await sleep(settleMs);
		const point = await d.eval<ActionPoint | null>(rowPartPointSnippet(name, TOGGLE, { scroll: false, hitTest: true }));
		if (point === null) throw missing();
		const settled = previous !== null && sameRect(previous, point);
		if ((settled && clickable(point)) || read >= SETTLE_READS) return point;
		// Settled but not clickable (out of view, covered): scroll it into view again before the next read.
		if (settled) await d.eval(rowPartPointSnippet(name, TOGGLE));
		previous = point;
	}
}

/**
 * Sets row `name`'s toggle to `on` with real clicks (none when it already
 * shows `on`) and returns the row once it shows the new value; throws naming
 * each click's point and hit test when {@link TOGGLE_CLICKS} clicks had no effect.
 */
export async function setToggle(d: ToggleDriver, name: string, on: boolean, { settleMs = 80, savedKey }: ToggleOptions = {}): Promise<SettingRow> {
	const start = await d.row(name);
	if (start?.control.kind !== "toggle") throw new Error(`Row "${name}" has no toggle: ${JSON.stringify(start)}`);
	if (start.control.value === on) return start;
	const shows = (r: SettingRow | null): r is SettingRow => r !== null && r.control.value === on;
	const tries: string[] = [];
	for (let click = 1; click <= TOGGLE_CLICKS; click++) {
		if (click > 1) {
			const before = await d.row(name);
			if (shows(before)) return before;
		}
		const point = await aim(d, name, settleMs);
		if (click > 1) {
			const aimed = await d.row(name);
			if (shows(aimed)) return aimed;
		}
		await clickAt(await clientOf(d.main, d.lookup, point.mainDocument), point);
		tries.push(`click ${click} at ${Math.round(point.x)},${Math.round(point.y)}: ${describeHit(point.hit)}`);
		try {
			return (await d.until(() => d.row(name), shows, `the "${name}" toggle to be ${on ? "on" : "off"}`, EFFECT_MS)) as SettingRow;
		} catch (err) {
			// Only a timeout means "no effect within EFFECT_MS" (re-read, measure again, click once more); anything else is a real failure.
			if (!(err instanceof Error) || !err.message.startsWith("Timed out after")) throw err;
		}
	}
	const saved = await describeSaved(d, savedKey);
	throw new Error(`The "${name}" toggle is still ${on ? "off" : "on"} after ${TOGGLE_CLICKS} clicks${saved}: ${tries.join("; ")}`);
}
