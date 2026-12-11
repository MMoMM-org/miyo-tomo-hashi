/**
 * Discovery block of the live self-test (spec 008 T2.4, SDD ADR-11). New — not in manabi.
 *
 * Why this file exists: some Obsidian behaviour cannot be known in the container
 * (settings window vs modal, settings-search classes, the declarative control's
 * commit event, the list drag mechanism, the inline-error element, the executor's
 * time source, and the markup behind notices, suggest popups, list entries, the
 * clipboard and the settings sidebar entries). The helpers carry a fallback for
 * each and report the path taken as `via`; the self-test collects those into this block, printed once, so the first
 * host run turns them into facts (docs/ai/memory/tools.md, T5.2).
 *
 * The block is a set of console lines with a fixed prefix; the run-log reporter
 * (runLog.ts) recognises them and writes them verbatim into `run.log`. Pure: no
 * Obsidian, no I/O — a probe that failed or never ran reads "unknown".
 */

/** Prefix of every discovery line (the run-log reporter keys on it). */
export const DISCOVERY_PREFIX = "[obsidian-live] discovery ";

/** The probes, in the order the block lists them. */
export const DISCOVERY_KEYS = [
	"settings-window",
	"search-classes",
	"control-commit",
	"drag",
	"inline-error",
	"executor-time-source",
	"notices",
	"suggestions",
	"list-entries",
	"clipboard",
	"sidebar",
] as const;

export type DiscoveryKey = (typeof DISCOVERY_KEYS)[number];

export type ProbeValue = string | number | boolean | null | readonly string[];
export type ProbeFields = Readonly<Record<string, ProbeValue>>;
export type ProbeResult = { ok: true; value: ProbeFields } | { ok: false; error: string };
export type DiscoveryResults = Partial<Record<DiscoveryKey, ProbeResult>>;

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Runs one best-effort probe: its fields, or the error — never a rejection. A null answer is "not found". */
export async function runProbe(probe: () => Promise<ProbeFields | null> | ProbeFields | null): Promise<ProbeResult> {
	try {
		const value = await probe();
		return value === null ? { ok: false, error: "not found (null)" } : { ok: true, value };
	} catch (err) {
		return { ok: false, error: messageOf(err) };
	}
}

const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, " ").trim();

function formatValue(value: ProbeValue): string {
	if (Array.isArray(value)) return JSON.stringify(value.map((v) => oneLine(String(v))));
	if (typeof value === "string") return /[\s"]/.test(value) ? JSON.stringify(oneLine(value)) : value;
	return String(value);
}

function formatResult(result: ProbeResult | undefined): string {
	if (result === undefined) return "unknown: not probed";
	if (!result.ok) return `unknown: ${oneLine(result.error)}`;
	return Object.entries(result.value)
		.map(([key, value]) => `${key}=${formatValue(value)}`)
		.join(" ");
}

/** The run.log block: a begin marker, one line per probe in {@link DISCOVERY_KEYS} order, an end marker. */
export function discoveryBlock(results: DiscoveryResults): string {
	return [
		`${DISCOVERY_PREFIX}begin`,
		...DISCOVERY_KEYS.map((key) => `${DISCOVERY_PREFIX}${key}: ${formatResult(results[key])}`),
		`${DISCOVERY_PREFIX}end`,
	].join("\n");
}

export function isDiscoveryLine(line: string): boolean {
	return line.startsWith(DISCOVERY_PREFIX);
}
