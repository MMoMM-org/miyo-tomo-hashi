/**
 * Defensive readers for a garden-audit finding's `detail` block. `detail` is a
 * generic `Record<string, unknown>` (per-check, opaque — see
 * src/types/garden-audit.ts's file header on why it stays a generic Record
 * rather than a per-check union), so every card reads it through these guards:
 * a missing or mistyped field degrades the card display rather than crashing
 * it. Extracted from `tabs/GardenAuditTab.ts` so the fixable cards, the
 * candidate chips and the advisory details share one set of readers.
 */

export function detailString(detail: Record<string, unknown>, key: string): string | undefined {
	const value = detail[key];
	return typeof value === "string" ? value : undefined;
}

export function detailNumber(detail: Record<string, unknown>, key: string): number | undefined {
	const value = detail[key];
	return typeof value === "number" ? value : undefined;
}

/**
 * Guarded string-array read (for `duplicate_stem`'s `dupes`) — a missing key,
 * a non-array value, or non-string entries within the array all degrade
 * rather than crash: non-array returns `undefined` (caller falls back to an
 * empty list), non-string entries are silently skipped.
 */
export function detailStringArray(detail: Record<string, unknown>, key: string): string[] | undefined {
	const raw = detail[key];
	if (!Array.isArray(raw)) return undefined;
	return raw.filter((entry): entry is string => typeof entry === "string");
}

/**
 * One normalized {stem, score} shape for both candidate chip rows: the LLM row
 * (`decision.candidates`, already this shape) and the scan row
 * (`detail.candidate_mocs`, keyed `target_moc` on the wire).
 */
export interface ChipCandidate {
	readonly stem: string;
	readonly score: number;
}

/**
 * Reads `detail.candidate_mocs` defensively: a missing field, a non-array
 * value, or a malformed entry (wrong key name / wrong field type) is skipped
 * rather than crashing the card — `detail` is opaque, per-check data Hashi
 * doesn't control the shape of.
 */
export function readScanCandidates(detail: Record<string, unknown>): ChipCandidate[] {
	const raw = detail["candidate_mocs"];
	if (!Array.isArray(raw)) return [];

	const candidates: ChipCandidate[] = [];
	for (const entry of raw) {
		if (typeof entry !== "object" || entry === null) continue;
		const targetMoc = (entry as Record<string, unknown>)["target_moc"];
		const score = (entry as Record<string, unknown>)["score"];
		if (typeof targetMoc === "string" && typeof score === "number") {
			candidates.push({ stem: targetMoc, score });
		}
	}
	return candidates;
}
