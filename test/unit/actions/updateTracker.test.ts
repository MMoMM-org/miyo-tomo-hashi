/**
 * updateTracker handler tests.
 *
 * Covers 3 sub-modes (inline_field / callout_body / checkbox),
 * idempotency (field already at target value → skipped-already),
 * overwrite-on-differ (Tomo's intent wins; existing value rewritten),
 * `inline_field` matcher across 3 Dataview positions (line-anchored
 * with bullet/indent tolerance, inline-bracketed `[f:: v]`, inline-
 * parenthesized `(f:: v)`), multi-word field names, and
 * daily-note missing → failed.
 *
 * [ref: PRD/F4]
 */

import { describe, expect, it } from "vitest";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { changedUnderneath } from "./changedUnderneath.js";
import { updateTracker } from "../../../src/actions/updateTracker.js";
import type { UpdateTrackerAction } from "../../../src/schema/types.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const makeAction = (overrides?: Partial<UpdateTrackerAction>): UpdateTrackerAction => ({
	action: "update_tracker",
	id: "test-T3.4-tracker",
	daily_note_path: "daily/2026-04-28.md",
	date: "2026-04-28",
	field: "mood",
	value: "good",
	syntax: "inline_field",
	...overrides,
});

const makeCtx = (vault: FakeVaultFS) => ({
	vault,
	clock: { now: () => new Date("2026-04-28T10:00:00Z") },
});

const DAILY_PATH = "daily/2026-04-28.md";

// ---------------------------------------------------------------------------
// update_tracker — daily note missing
// ---------------------------------------------------------------------------

describe("updateTracker — daily note missing", () => {
	it("daily note does not exist → failed with deterministic reason", async () => {
		const vault = new FakeVaultFS();
		const action = makeAction();
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe(`Daily note missing: ${DAILY_PATH}`);
		}
	});
});

// ---------------------------------------------------------------------------
// update_tracker — inline_field sub-mode
// ---------------------------------------------------------------------------

describe("updateTracker — inline_field", () => {
	it("field absent from file → failed 'Tracker field not found'", async () => {
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, "# Daily note\n\nSome content\n");
		const action = makeAction({ syntax: "inline_field", field: "mood", value: "good" });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe("Tracker field not found: mood");
		}
		// No mutation
		expect(await vault.read(DAILY_PATH)).toBe("# Daily note\n\nSome content\n");
	});

	it("field already at target value → skipped-already; content unchanged", async () => {
		const content = "# Daily note\n\nmood:: good\n\nmore content\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "inline_field", field: "mood", value: "good" });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("skipped-already");
		// No mutation — idempotency guard
		expect(await vault.read(DAILY_PATH)).toBe(content);
	});

	it("field at different value → applied; existing value overwritten (Tomo's intent wins)", async () => {
		const content = "# Daily note\n\nmood:: bad\n\nmore content\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "inline_field", field: "mood", value: "good" });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(DAILY_PATH);
		expect(result).toBe("# Daily note\n\nmood:: good\n\nmore content\n");
	});

	it("bullet-prefixed line `- field:: value` → matched and overwritten in place; bullet preserved", async () => {
		const content = "# Daily note\n\n- Sport:: false\n\nmore content\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "inline_field", field: "Sport", value: true });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(DAILY_PATH);
		expect(result).toBe("# Daily note\n\n- Sport:: true\n\nmore content\n");
	});

	it("inline-bracketed form `[field:: value]` mid-prose → matched and rewritten; brackets preserved", async () => {
		const content = "# Daily\n\nHeute Workout. [Sport:: false] Mehr Text.\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "inline_field", field: "Sport", value: true });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(DAILY_PATH);
		expect(result).toBe("# Daily\n\nHeute Workout. [Sport:: true] Mehr Text.\n");
	});

	it("inline-parenthesized form `(field:: value)` mid-prose → matched and rewritten; parens preserved", async () => {
		const content = "# Daily\n\nBewegt heute (Sport:: false). Mehr.\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "inline_field", field: "Sport", value: true });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(DAILY_PATH);
		expect(result).toBe("# Daily\n\nBewegt heute (Sport:: true). Mehr.\n");
	});

	it("priority: line-anchored beats inline forms when both present", async () => {
		const content = "# Daily\n\nmood:: bad\n\n[mood:: bad] note.\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "inline_field", field: "mood", value: "good" });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(DAILY_PATH);
		// Only the line-anchored occurrence is rewritten
		expect(result).toBe("# Daily\n\nmood:: good\n\n[mood:: bad] note.\n");
	});

	it("multi-word field name `For Me` → matched verbatim and rewritten", async () => {
		const content = "# Daily\n\nFor Me:: alt-text-one\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "inline_field", field: "For Me", value: "morgen früh aufstehen" });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(DAILY_PATH);
		expect(result).toBe("# Daily\n\nFor Me:: morgen früh aufstehen\n");
	});

	it("field present with numeric value at target → skipped-already", async () => {
		const content = "# Daily\n\nscore:: 5\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "inline_field", field: "score", value: 5 });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(DAILY_PATH)).toBe(content);
	});

	it("field present with boolean value at target → skipped-already", async () => {
		const content = "# Daily\n\ndone:: true\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "inline_field", field: "done", value: true });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(DAILY_PATH)).toBe(content);
	});
});

// ---------------------------------------------------------------------------
// update_tracker — callout_body sub-mode
// ---------------------------------------------------------------------------

describe("updateTracker — callout_body", () => {
	it("field in callout body already at target value → skipped-already; content unchanged", async () => {
		const content = [
			"> [!tracker] Daily Tracker",
			"> mood:: good",
			"> energy:: high",
			">",
		].join("\n") + "\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({
			syntax: "callout_body",
			field: "mood",
			value: "good",
			section: "Daily Tracker",
		});
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(DAILY_PATH)).toBe(content);
	});

	it("field in callout body at different value → applied; existing value overwritten", async () => {
		const content = [
			"> [!tracker] Daily Tracker",
			"> mood:: bad",
			"> energy:: high",
			">",
		].join("\n") + "\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({
			syntax: "callout_body",
			field: "mood",
			value: "good",
			section: "Daily Tracker",
		});
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("applied");
		const expected = [
			"> [!tracker] Daily Tracker",
			"> mood:: good",
			"> energy:: high",
			">",
		].join("\n") + "\n";
		expect(await vault.read(DAILY_PATH)).toBe(expected);
	});

	it("multi-word field name `For Me` in callout body → matched verbatim and rewritten", async () => {
		const content = [
			"> [!tracker] Daily Tracker",
			"> For Me:: alt",
			">",
		].join("\n") + "\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({
			syntax: "callout_body",
			field: "For Me",
			value: "Tee mit Yuki",
			section: "Daily Tracker",
		});
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("applied");
		const expected = [
			"> [!tracker] Daily Tracker",
			"> For Me:: Tee mit Yuki",
			">",
		].join("\n") + "\n";
		expect(await vault.read(DAILY_PATH)).toBe(expected);
	});

	it("field not found in callout body → failed 'Tracker field not found'", async () => {
		const content = [
			"> [!tracker] Daily Tracker",
			"> energy:: high",
			">",
		].join("\n") + "\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({
			syntax: "callout_body",
			field: "mood",
			value: "good",
			section: "Daily Tracker",
		});
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe("Tracker field not found: mood");
		}
		expect(await vault.read(DAILY_PATH)).toBe(content);
	});

	it("section not found → failed 'Section not found'", async () => {
		const content = "# Daily\n\nNo callout here.\n";
		const vault = new FakeVaultFS(); // no metadata → null
		await vault.create(DAILY_PATH, content);
		const action = makeAction({
			syntax: "callout_body",
			field: "mood",
			value: "good",
			section: "Missing Section",
		});
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe("Section not found: Missing Section");
		}
		expect(await vault.read(DAILY_PATH)).toBe(content);
	});
});

// ---------------------------------------------------------------------------
// update_tracker — checkbox sub-mode
// ---------------------------------------------------------------------------

describe("updateTracker — checkbox", () => {
	it("checkbox unchecked, value truthy → applied; checkbox now checked", async () => {
		const content = "# Daily\n\n- [ ] done\n\nmore content\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "checkbox", field: "done", value: true });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(DAILY_PATH);
		expect(result).toContain("- [x] done");
		expect(result).not.toContain("- [ ] done");
	});

	it("checkbox checked, value falsy → applied; checkbox now unchecked", async () => {
		const content = "# Daily\n\n- [x] done\n\nmore content\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "checkbox", field: "done", value: false });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("applied");
		const result = await vault.read(DAILY_PATH);
		expect(result).toContain("- [ ] done");
		expect(result).not.toContain("- [x] done");
	});

	it("checkbox already at target state (checked, value truthy) → skipped-already; content unchanged", async () => {
		const content = "# Daily\n\n- [x] done\n\nmore content\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "checkbox", field: "done", value: true });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(DAILY_PATH)).toBe(content);
	});

	it("checkbox already at target state (unchecked, value falsy) → skipped-already; content unchanged", async () => {
		const content = "# Daily\n\n- [ ] done\n\nmore content\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "checkbox", field: "done", value: false });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("skipped-already");
		expect(await vault.read(DAILY_PATH)).toBe(content);
	});

	it("checkbox field not found → failed 'Tracker field not found'", async () => {
		const content = "# Daily\n\nNo checkbox here.\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const action = makeAction({ syntax: "checkbox", field: "done", value: true });
		const ctx = makeCtx(vault);

		const outcome = await updateTracker(action, ctx);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind === "failed") {
			expect(outcome.reason).toBe("Tracker field not found: done");
		}
		expect(await vault.read(DAILY_PATH)).toBe(content);
	});
});

// ---------------------------------------------------------------------------
// race discipline — resolve on the content process() hands over (#183)
// ---------------------------------------------------------------------------

describe("updateTracker — resolves on the content process() hands over", () => {
	const inline = "# Daily\nmood:: bad\nbody\n";
	const callout = ["> [!tracker] Daily Tracker", "> mood:: bad", "> energy:: high", ">"].join("\n") + "\n";
	const calloutAction = makeAction({ syntax: "callout_body", section: "Daily Tracker" });
	const checkbox = "# Daily\n- [ ] mood\n";
	const checkboxAction = makeAction({ syntax: "checkbox", value: true });

	it("inline_field: rewrites the field line when lines were added above it", async () => {
		const vault = await changedUnderneath(DAILY_PATH, inline, (c) => `stamped\nby a plugin\n${c}`);

		const outcome = await updateTracker(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(DAILY_PATH)).toBe("stamped\nby a plugin\n# Daily\nmood:: good\nbody\n");
	});

	it("inline_field: fails without writing when the field is gone from the current content", async () => {
		const vault = await changedUnderneath(DAILY_PATH, inline, (c) => c.replace("mood:: bad\n", ""));

		const outcome = await updateTracker(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "failed", reason: "Tracker field not found: mood" });
		expect(await vault.read(DAILY_PATH)).toBe(inline);
	});

	it("callout_body: rewrites the field line when lines were added above it", async () => {
		const vault = await changedUnderneath(DAILY_PATH, callout, (c) => `stamped\n${c}`);

		const outcome = await updateTracker(calloutAction, makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.read(DAILY_PATH)).toBe(`stamped\n${callout.replace("> mood:: bad", "> mood:: good")}`);
	});

	it("callout_body: skips without writing when the current content already has the value", async () => {
		const vault = await changedUnderneath(DAILY_PATH, callout, (c) => c.replace("> mood:: bad", "> mood:: good"));

		const outcome = await updateTracker(calloutAction, makeCtx(vault));

		expect(outcome).toEqual({ kind: "skipped-already" });
		expect(await vault.read(DAILY_PATH)).toBe(callout);
	});

	it("checkbox: skips without writing when the current content is already checked", async () => {
		const vault = await changedUnderneath(DAILY_PATH, checkbox, (c) => c.replace("- [ ] mood", "- [x] mood"));

		const outcome = await updateTracker(checkboxAction, makeCtx(vault));

		expect(outcome).toEqual({ kind: "skipped-already" });
		expect(await vault.read(DAILY_PATH)).toBe(checkbox);
	});

	it("checkbox: fails without writing when the checkbox is gone from the current content", async () => {
		const vault = await changedUnderneath(DAILY_PATH, checkbox, (c) => c.replace("- [ ] mood\n", ""));

		const outcome = await updateTracker(checkboxAction, makeCtx(vault));

		expect(outcome).toEqual({ kind: "failed", reason: "Tracker field not found: mood" });
		expect(await vault.read(DAILY_PATH)).toBe(checkbox);
	});
});

// ---------------------------------------------------------------------------
// regression — only the matched line changes; CRLF notes (Tomo handoff 2026-12-27)
// ---------------------------------------------------------------------------

describe("updateTracker — checkbox changes only the matched line", () => {
	it("setting 'Sport' leaves 'Sport extra' and indented look-alikes alone", async () => {
		const content = "# Daily\n- [ ] Sport\n- [ ] Sport extra\n  - [ ] Sport\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);

		const outcome = await updateTracker(makeAction({ syntax: "checkbox", field: "Sport", value: true }), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(DAILY_PATH)).toBe("# Daily\n- [x] Sport\n- [ ] Sport extra\n  - [ ] Sport\n");
	});

	it("unchecking 'Sport' leaves a checked 'Sport extra' alone", async () => {
		const content = "- [x] Sport\n- [x] Sport extra\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);

		const outcome = await updateTracker(makeAction({ syntax: "checkbox", field: "Sport", value: false }), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(DAILY_PATH)).toBe("- [ ] Sport\n- [x] Sport extra\n");
	});
});

describe("updateTracker — checkbox duplicates: a ticked line wins", () => {
	const run = async (content: string, value: boolean) => {
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);
		const outcome = await updateTracker(makeAction({ syntax: "checkbox", field: "Sport", value }), makeCtx(vault));
		return { outcome, after: await vault.read(DAILY_PATH) };
	};

	it("an unticked and a ticked line read as ticked → ticking is skipped-already", async () => {
		const content = "- [ ] Sport\n- [x] Sport\n";
		const { outcome, after } = await run(content, true);
		expect(outcome.kind).toBe("skipped-already");
		expect(after).toBe(content);
	});

	it("unticking clears every ticked duplicate and nothing else", async () => {
		const { outcome, after } = await run("- [x] Sport\n- [ ] Sport\n- [x] Sport\n- [x] Sport extra\n", false);
		expect(outcome.kind).toBe("applied");
		expect(after).toBe("- [ ] Sport\n- [ ] Sport\n- [ ] Sport\n- [x] Sport extra\n");
	});

	it("ticking changes only the first unticked duplicate", async () => {
		const { outcome, after } = await run("- [ ] Sport\n- [ ] Sport\n", true);
		expect(outcome.kind).toBe("applied");
		expect(after).toBe("- [x] Sport\n- [ ] Sport\n");
	});
});

describe("updateTracker — CRLF notes behave like LF notes and stay CRLF", () => {
	it("inline_field: a line-anchored field with a value is found and rewritten", async () => {
		const content = "# Daily\r\nmood:: ok\r\nend\r\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);

		const outcome = await updateTracker(makeAction({ value: "good" }), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(DAILY_PATH)).toBe("# Daily\r\nmood:: good\r\nend\r\n");
	});

	it("inline_field: a field already at the target value is skipped", async () => {
		const content = "mood:: good\r\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);

		expect((await updateTracker(makeAction({ value: "good" }), makeCtx(vault))).kind).toBe("skipped-already");
	});

	it("inline_field: an empty field is filled and keeps its CRLF", async () => {
		const content = "- mood::\r\nend\r\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);

		expect((await updateTracker(makeAction({ value: "good" }), makeCtx(vault))).kind).toBe("applied");
		expect(await vault.read(DAILY_PATH)).toBe("- mood:: good\r\nend\r\n");
	});

	it("checkbox: a CRLF line matches and keeps its CRLF", async () => {
		const content = "# Daily\r\n- [ ] Sport\r\n- [ ] Sport extra\r\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);

		const outcome = await updateTracker(makeAction({ syntax: "checkbox", field: "Sport", value: true }), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(DAILY_PATH)).toBe("# Daily\r\n- [x] Sport\r\n- [ ] Sport extra\r\n");
	});

	it("callout_body: a callout section is found in a CRLF note", async () => {
		const content = "# Daily\r\n> [!tracker] mood\r\n> mood:: ok\r\nafter\r\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);

		const outcome = await updateTracker(makeAction({ syntax: "callout_body", value: "good" }), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(DAILY_PATH)).toBe("# Daily\r\n> [!tracker] mood\r\n> mood:: good\r\nafter\r\n");
	});

	it("callout_body: the rewritten field line keeps its CRLF", async () => {
		const content = "## mood\r\n> mood:: ok\r\nafter\r\n";
		const vault = new FakeVaultFS();
		await vault.create(DAILY_PATH, content);

		const outcome = await updateTracker(makeAction({ syntax: "callout_body", value: "good" }), makeCtx(vault));

		expect(outcome.kind).toBe("applied");
		expect(await vault.read(DAILY_PATH)).toBe("## mood\r\n> mood:: good\r\nafter\r\n");
	});
});
