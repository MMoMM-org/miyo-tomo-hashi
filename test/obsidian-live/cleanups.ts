// Ported from MMoMM-org/obsidian-manabi test/live/cleanups.ts (MIT). Changes: none beyond the header.
/**
 * Undo stack of the live harness (spec 008, PRD F1 AC3).
 *
 * Why this file exists: a setup step registers its undo right after it changed
 * Obsidian or the vault, so a check or docs scene that fails half-way is still
 * undone. `runScenario` drains the stack in reverse order whatever happened and
 * reports every failure.
 */

export type Cleanup = () => Promise<void> | void;

export class CleanupStack {
	private readonly undo: Cleanup[] = [];

	/** Registers an undo; it runs before the ones registered earlier. */
	add(cleanup: Cleanup): void {
		this.undo.push(cleanup);
	}

	get size(): number {
		return this.undo.length;
	}

	/** Runs and removes every undo, newest first; one failing does not stop the rest. Returns the failures. */
	async drain(): Promise<string[]> {
		const failures: string[] = [];
		for (let cleanup = this.undo.pop(); cleanup !== undefined; cleanup = this.undo.pop()) {
			try {
				await cleanup();
			} catch (e) {
				failures.push(message(e));
			}
		}
		return failures;
	}
}

export interface ScenarioOutcome {
	/** The setup or capture error, null when the scenario reached its state and was captured. */
	error: string | null;
	/** Undo steps that failed: later scenarios may see their leftovers. */
	cleanupErrors: string[];
	/** What `capture` returned (the screenshots taken), also after a setup error. */
	files: string[];
}

/**
 * Runs `scenario`, then `capture` (also after a setup error, so the reviewer
 * sees what was left on screen), then always drains `cleanups`. Never throws.
 */
export async function runScenario(scenario: () => Promise<void>, capture: () => Promise<string[]>, cleanups: CleanupStack): Promise<ScenarioOutcome> {
	let error: string | null = null;
	let files: string[] = [];
	try {
		await scenario();
	} catch (e) {
		error = message(e);
	}
	try {
		files = await capture();
	} catch (e) {
		error ??= `capture failed: ${message(e)}`;
	}
	return { error, cleanupErrors: await cleanups.drain(), files };
}

function message(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}
