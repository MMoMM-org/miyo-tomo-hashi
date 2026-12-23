/**
 * Detail lines of the read-only advisory cards (spec-005 Phase 5, T5.5) —
 * `stale_moc` and `duplicate_stem`, the two checks that are never `fixable`.
 * Extracted from `tabs/GardenAuditTab.ts` to keep that file inside the repo's
 * ~300-500 LOC soft band (Constitution L2 — Code Quality); the card header
 * and its note link stay in the tab. Everything rendered here is inert text:
 * the header's note link is an advisory card's only interactive element.
 */

import type { FindingWire } from "../../types/garden-audit.js";
import { detailString, detailStringArray } from "./findingDetail.js";

/** Mirrors Tomo's `.md` rendering: "Last modified: <mtime>". */
export function renderStaleMocDetail(card: HTMLElement, finding: FindingWire): void {
	const mtime = detailString(finding.detail, "mtime");
	const detailRow = card.createDiv({ cls: "hashi-ga-card-row" });
	detailRow.createSpan({
		cls: "hashi-ga-card-detail",
		text: `Last modified: ${mtime ?? "(unknown)"}`,
	});
}

/**
 * Mirrors Tomo's `.md` rendering: "Notes sharing stem <stem>:" followed by
 * one line per FULL colliding path (paths — not stems — disambiguate the
 * collision). Plain text lines, not links.
 */
export function renderDuplicateStemDetail(card: HTMLElement, finding: FindingWire): void {
	const stem = finding.target.stem ?? finding.target.path;
	const dupes = detailStringArray(finding.detail, "dupes") ?? [];

	const detailRow = card.createDiv({ cls: "hashi-ga-card-row" });
	detailRow.createSpan({
		cls: "hashi-ga-card-detail",
		text: `Notes sharing stem "${stem}":`,
	});

	const list = card.createDiv({ cls: "hashi-ga-advisory-dupes" });
	if (dupes.length === 0) {
		list.createDiv({ cls: "hashi-ga-advisory-dupe", text: "(No colliding paths reported)" });
		return;
	}
	for (const path of dupes) {
		list.createDiv({ cls: "hashi-ga-advisory-dupe", text: path });
	}
}
