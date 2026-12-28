/**
 * CRLF notes whose last line has no line break, across every path that
 * inserts or rewrites note text.
 *
 * Why this file exists: per-handler `\r` handling kept missing this one shape,
 * because the last line of such a note carries no `\r` (review of #234: a log
 * line already present was appended again, an insert at the end mixed line
 * endings). Every insert path is pinned here in one matrix: after a write the
 * note has no bare LF, and an entry already present as the last line is
 * `skipped-already`. Mixed-ending notes keep their duplicate detection too.
 */

import { describe, expect, it } from "vitest";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { linkToMoc } from "../../../src/actions/linkToMoc.js";
import { insertUnderMarker } from "../../../src/actions/insertUnderMarker.js";
import { replaceSection } from "../../../src/actions/replaceSection.js";
import { replaceBetweenMarkers } from "../../../src/actions/replaceBetweenMarkers.js";
import { updateLogEntry } from "../../../src/actions/updateLogEntry.js";
import { updateLogLink } from "../../../src/actions/updateLogLink.js";
import { addRelationship } from "../../../src/actions/addRelationship.js";
import { removeUpLink } from "../../../src/actions/removeUpLink.js";
import type { EditOutcome } from "../../../src/actions/processResolved.js";
import type { HandlerContext } from "../../../src/actions/types.js";
import type {
	InsertUnderMarkerAction,
	LinkToMocAction,
	UpdateLogEntryAction,
	UpdateLogLinkAction,
} from "../../../src/schema/types.js";

const PATH = "Notes/n.md";

type Run = (ctx: HandlerContext) => Promise<EditOutcome>;

async function apply(content: string, run: Run): Promise<{ outcome: EditOutcome; after: string }> {
	const vault = new FakeVaultFS();
	await vault.create(PATH, content);
	const outcome = await run({ vault, clock: { now: () => new Date("2026-12-27T10:00:00Z") } });
	return { outcome, after: await vault.read(PATH) };
}

/** True when every `\n` in `text` is preceded by `\r`. */
const noBareLf = (text: string): boolean => !/(^|[^\r])\n/.test(text);

const ENTRY = "- [[New]]";

const link = (anchor: LinkToMocAction["anchor"], placement: LinkToMocAction["placement"], newSection?: string): Run =>
	(ctx) =>
		linkToMoc(
			{
				action: "link_to_moc",
				id: "I01",
				target_moc: PATH,
				target_moc_path: PATH,
				line_to_add: ENTRY,
				anchor,
				placement,
				...(newSection === undefined ? {} : { new_section: newSection }),
			},
			ctx,
		);

const insert = (anchor: InsertUnderMarkerAction["anchor"], placement: InsertUnderMarkerAction["placement"]): Run =>
	(ctx) =>
		insertUnderMarker(
			{ action: "insert_under_marker", id: "I01", target_path: PATH, anchor, placement, content: ENTRY },
			ctx,
		);

const logEntry = (section: string, position: UpdateLogEntryAction["position"], time?: string): Run =>
	(ctx) =>
		updateLogEntry(
			{ action: "update_log_entry", id: "I01", daily_note_path: PATH, date: "2026-12-27", section, position, content: "Done", ...(time === undefined ? {} : { time }) },
			ctx,
		);

const logLink = (section: string, position: UpdateLogLinkAction["position"]): Run =>
	(ctx) =>
		updateLogLink(
			{ action: "update_log_link", id: "I01", daily_note_path: PATH, date: "2026-12-27", section, position, target_stem: "New" },
			ctx,
		);

const HEADING = { type: "heading", value: "Projects" } as const;
const CALLOUT = { type: "callout", value: "[!note] Projects" } as const;

describe("CRLF note, last line without a line break — writes keep CRLF", () => {
	const cases: ReadonlyArray<readonly [string, string, Run, string]> = [
		["link_to_moc inside a callout", "> [!note] Projects\r\n> - [[A]]", link(CALLOUT, "inside"), "> - [[New]]"],
		["link_to_moc after a heading", "# Projects\r\n- [[A]]", link(HEADING, "after"), ENTRY],
		["link_to_moc before a heading", "intro\r\n# Projects", link(HEADING, "before"), ENTRY],
		["link_to_moc new_section, heading exists", "intro\r\n## Topics\r\n- [[A]]", link(HEADING, "after", "topics"), "- [[A]]\r\n- [[New]]"],
		["link_to_moc new_section, heading on the last line", "intro\r\n## Topics", link(HEADING, "after", "Topics"), "## Topics\r\n- [[New]]"],
		["link_to_moc new_section, heading missing", "intro\r\n# Projects", link(HEADING, "after", "Topics"), "# Projects\r\n## Topics\r\n\r\n- [[New]]\r\n"],
		["insert_under_marker inside a heading", "# Projects\r\ntext", insert(HEADING, "inside"), ENTRY],
		["insert_under_marker after a heading", "# Projects\r\ntext", insert(HEADING, "after"), ENTRY],
		["insert_under_marker inside a callout", "> [!note] Projects\r\n> text", insert(CALLOUT, "inside"), "> - [[New]]"],
		["update_log_entry after_last_line, heading", "## Log\r\n- earlier", logEntry("Log", "after_last_line"), "- Done"],
		["update_log_entry before_first_line, heading", "## Log\r\n- earlier", logEntry("Log", "before_first_line"), "- Done"],
		["update_log_entry at_time, heading", "## Log\r\n- 09:00: earlier", logEntry("Log", "at_time", "10:00"), "- 10:00: Done"],
		["update_log_entry after_last_line, callout", "# Day\r\n> [!log] Log\r\n> earlier", logEntry("Log", "after_last_line"), "- Done"],
		["update_log_link after_last_line, heading", "## Log\r\n- earlier", logLink("Log", "after_last_line"), ENTRY],
		[
			"replace_section",
			"# Projects\r\nold",
			(ctx) => replaceSection({ action: "replace_section", id: "I01", target_path: PATH, anchor: HEADING, content: "new\nlines" }, ctx),
			"lines",
		],
		[
			"replace_between_markers",
			"<!-- s -->\r\nold\r\n<!-- e -->",
			(ctx) =>
				replaceBetweenMarkers(
					{ action: "replace_between_markers", id: "I01", target_path: PATH, start_marker: "<!-- s -->", end_marker: "<!-- e -->", content: "new\nlines" },
					ctx,
				),
			"lines",
		],
		[
			"add_relationship",
			"# M\r\nup:: [[Old]]",
			(ctx) => addRelationship({ action: "add_relationship", id: "I01", target_moc_path: PATH, marker: "up::", line: "up:: [[New]]" }, ctx),
			"up:: [[New]]",
		],
		[
			"remove_up_link",
			"# M\r\nup:: [[A]], [[X]]",
			(ctx) => removeUpLink({ action: "remove_up_link", id: "I01", path: PATH, link: "X" }, ctx),
			"up:: [[A]]",
		],
	];

	for (const [name, content, run, written] of cases) {
		it(name, async () => {
			const { outcome, after } = await apply(content, run);

			expect(outcome.kind).toBe("applied");
			expect(after).toContain(written);
			expect(noBareLf(after)).toBe(true);
		});
	}
});

describe("CRLF note, last line without a line break — an entry already there is skipped", () => {
	const cases: ReadonlyArray<readonly [string, string, Run]> = [
		["link_to_moc inside a callout", "> [!note] Projects\r\n> - [[New]]", link(CALLOUT, "inside")],
		["link_to_moc after a heading", "# Projects\r\n- [[New]]", link(HEADING, "after")],
		["link_to_moc new_section", "# Projects\r\n## Topics\r\n- [[New]]", link(HEADING, "after", "Topics")],
		["insert_under_marker inside a heading", "# Projects\r\n- [[New]]", insert(HEADING, "inside")],
		["update_log_entry, heading", "## Log\r\n- Done", logEntry("Log", "after_last_line")],
		["update_log_link, heading", "## Log\r\n- [[New]]", logLink("Log", "after_last_line")],
	];

	for (const [name, content, run] of cases) {
		it(name, async () => {
			const { outcome, after } = await apply(content, run);

			expect(outcome.kind).toBe("skipped-already");
			expect(after).toBe(content);
		});
	}
});

describe("mixed line endings — an entry already there is skipped", () => {
	const cases: ReadonlyArray<readonly [string, string, Run]> = [
		["update_log_entry, last line LF-terminated", "## Log\r\n- a\n- Done\n", logEntry("Log", "after_last_line")],
		["update_log_entry, last line unterminated", "## Log\n- a\r\n- Done", logEntry("Log", "after_last_line")],
		["link_to_moc after a heading", "# Projects\r\n- [[A]]\n- [[New]]", link(HEADING, "after")],
		["link_to_moc new_section", "# Projects\n## Topics\r\n- [[A]]\n- [[New]]", link(HEADING, "after", "Topics")],
		["insert_under_marker inside a heading", "# Projects\n- a\r\n- [[New]]", insert(HEADING, "inside")],
	];

	for (const [name, content, run] of cases) {
		it(name, async () => {
			const { outcome, after } = await apply(content, run);

			expect(outcome.kind).toBe("skipped-already");
			expect(after).toBe(content);
		});
	}
});
