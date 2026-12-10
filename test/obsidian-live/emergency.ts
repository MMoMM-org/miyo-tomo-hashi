// Ported from MMoMM-org/obsidian-manabi test/live/emergency.ts (MIT). Changes: `removeTempDirSync` helper
// (manabi inlined it in harness.ts).
/**
 * Last-resort cleanup of the live harness (spec 008, PRD F1 AC3).
 *
 * Why this file exists: when the test worker exits or gets SIGINT/SIGTERM
 * (Ctrl-C) while an Obsidian launch is open, that Obsidian must not be orphaned
 * and its temp profile and vault must not be left behind. The handler kills the
 * process, synchronously removes the launch's own temp dirs, then re-raises the
 * signal. Listeners exist only while at least one launch is registered, so they
 * do not pile up across tests; the process is injected, so unit tests never
 * install real signal handlers.
 */
import { rmSync } from "node:fs";

const SIGNALS = ["SIGINT", "SIGTERM"] as const;

/** The parts of `process` used here. */
export interface ProcessLike {
	pid: number;
	on(event: string, listener: (...args: unknown[]) => void): unknown;
	off(event: string, listener: (...args: unknown[]) => void): unknown;
	kill(pid: number, signal?: string): unknown;
}

export interface EmergencyEntry {
	/** Kills the Obsidian process (synchronously, e.g. SIGKILL). */
	kill(): void;
	/** Directories this launch owns: only these are removed. */
	dirs: string[];
}

export interface EmergencyCleanup {
	/** Registers a launch; the returned function unregisters it (call it from close()). */
	register(entry: EmergencyEntry): () => void;
	/** Number of installed listeners (exit + signals); 0 when nothing is registered. */
	listenerCount(): number;
}

/** Synchronous recursive delete for exit handlers (no async work runs after `exit`); a missing dir is fine. */
export function removeTempDirSync(dir: string): void {
	rmSync(dir, { recursive: true, force: true });
}

export function createEmergencyCleanup(proc: ProcessLike, removeDirSync: (dir: string) => void): EmergencyCleanup {
	const entries = new Set<EmergencyEntry>();
	let installed = false;

	const cleanAll = () => {
		for (const entry of entries) {
			try {
				entry.kill();
			} catch {
				// already gone
			}
			for (const dir of entry.dirs) {
				try {
					removeDirSync(dir);
				} catch {
					// best effort while the process is going down
				}
			}
		}
		entries.clear();
	};

	const onExit = () => {
		cleanAll();
		uninstall();
	};
	const onSignal = (signal: unknown) => {
		cleanAll();
		uninstall();
		proc.kill(proc.pid, String(signal));
	};

	function install(): void {
		if (installed) return;
		installed = true;
		proc.on("exit", onExit);
		for (const signal of SIGNALS) proc.on(signal, onSignal);
	}

	function uninstall(): void {
		if (!installed) return;
		installed = false;
		proc.off("exit", onExit);
		for (const signal of SIGNALS) proc.off(signal, onSignal);
	}

	return {
		register(entry) {
			entries.add(entry);
			install();
			return () => {
				entries.delete(entry);
				if (entries.size === 0) uninstall();
			};
		},
		listenerCount: () => (installed ? 1 + SIGNALS.length : 0),
	};
}
