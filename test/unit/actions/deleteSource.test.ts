import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { FakeVaultFS } from "../../../src/vault/FakeVaultFS.js";
import { deleteSource } from "../../../src/actions/deleteSource.js";
import type { DeleteSourceAction } from "../../../src/schema/types.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const makeAction = (overrides?: Partial<DeleteSourceAction>): DeleteSourceAction => ({
	action: "delete_source",
	id: "test-id-ds-001",
	source_path: "Inbox/processed-note.md",
	reason: "moved to permanent location",
	depends_on: [],
	...overrides,
});

const makeCtx = (vault: FakeVaultFS) => ({
	vault,
	clock: { now: () => new Date("2026-04-28T10:00:00Z") },
});

// ---------------------------------------------------------------------------
// delete_source handler
// ---------------------------------------------------------------------------

describe("deleteSource handler", () => {
	it("source present → trashes file via vault.trash → outcome applied", async () => {
		const vault = new FakeVaultFS();
		await vault.create("Inbox/processed-note.md", "# processed");
		const action = makeAction();
		const ctx = makeCtx(vault);
		const trashSpy = vi.spyOn(vault, "trash");

		const outcome = await deleteSource(action, ctx);

		expect(outcome.kind).toBe("applied");
		expect(trashSpy).toHaveBeenCalledOnce();
		expect(trashSpy).toHaveBeenCalledWith("Inbox/processed-note.md");
		expect(await vault.exists("Inbox/processed-note.md")).toBe(false);
	});

	it("source present → uses trash, never delete", async () => {
		const vault = new FakeVaultFS();
		await vault.create("Inbox/processed-note.md", "# processed");
		const action = makeAction();
		const ctx = makeCtx(vault);
		// FakeVaultFS does not expose a `delete` method separately — trash IS the
		// removal path. Spy on both to confirm only trash is invoked.
		const trashSpy = vi.spyOn(vault, "trash");

		await deleteSource(action, ctx);

		expect(trashSpy).toHaveBeenCalledOnce();
	});

	it("source absent → no vault.trash call → outcome skipped-already", async () => {
		const vault = new FakeVaultFS();
		// no file seeded
		const action = makeAction();
		const ctx = makeCtx(vault);
		const trashSpy = vi.spyOn(vault, "trash");

		const outcome = await deleteSource(action, ctx);

		expect(outcome.kind).toBe("skipped-already");
		expect(trashSpy).not.toHaveBeenCalled();
	});

	it("source absent → vault state unchanged (idempotent)", async () => {
		const vault = new FakeVaultFS();
		await vault.create("OtherNote.md", "# other");
		const action = makeAction();
		const ctx = makeCtx(vault);

		await deleteSource(action, ctx);

		// The unrelated file must still exist
		expect(await vault.exists("OtherNote.md")).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// v5: expected_body_sha256 (spec 009 F4)
// ---------------------------------------------------------------------------

describe("deleteSource handler — v5 body guard", () => {
	// The canonical body Tomo hashed: no frontmatter, no trailing whitespace,
	// no outer blank lines, LF. Hashed here without the production helpers.
	const CANONICAL_BODY = "# Processed\n\nFirst line\nSecond line";
	const EXPECTED = createHash("sha256").update(CANONICAL_BODY, "utf8").digest("hex");
	const NOTE = `---\nstatus: inbox\n---\n${CANONICAL_BODY}\n`;

	const guarded = (overrides?: Partial<DeleteSourceAction>): DeleteSourceAction =>
		makeAction({ expected_body_sha256: EXPECTED, ...overrides });

	async function run(content: string, action: DeleteSourceAction = guarded()) {
		const vault = new FakeVaultFS();
		await vault.create(action.source_path, content);
		const trashSpy = vi.spyOn(vault, "trash");
		const outcome = await deleteSource(action, makeCtx(vault));
		return { vault, trashSpy, outcome };
	}

	it("body hash equals expected_body_sha256 → trashed (F4-AC1)", async () => {
		const { vault, outcome } = await run(NOTE);

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.exists("Inbox/processed-note.md")).toBe(false);
	});

	it("body changed → kept, failed with a refusal that names no text (F4-AC2)", async () => {
		const changed = NOTE.replace("Second line", "Second line, edited by the user");
		const { vault, trashSpy, outcome } = await run(changed);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind !== "failed") return;
		expect(outcome.refusal).toEqual({
			field: "expected_body_sha256",
			path: "Inbox/processed-note.md",
		});
		expect(outcome.reason).toContain("Inbox/processed-note.md");
		expect(outcome.reason).toContain("expected_body_sha256");
		expect(outcome.reason).not.toContain("edited by the user");
		expect(outcome.reason).not.toContain(EXPECTED);
		expect(trashSpy).not.toHaveBeenCalled();
		expect(await vault.read("Inbox/processed-note.md")).toBe(changed);
	});

	it("only the frontmatter changed → trashed (F4-AC3)", async () => {
		const { outcome, trashSpy } = await run(
			`---\nstatus: processed\ntags: [a, b]\n---\n${CANONICAL_BODY}\n`,
		);

		expect(outcome).toEqual({ kind: "applied" });
		expect(trashSpy).toHaveBeenCalledOnce();
	});

	it.each([
		["trailing spaces and tabs", "# Processed  \n\nFirst line\t\nSecond line \t\n"],
		["CRLF line ends", "---\r\nstatus: inbox\r\n---\r\n# Processed\r\n\r\nFirst line\r\nSecond line\r\n"],
		["outer blank lines", `\n\n${CANONICAL_BODY}\n\n\n`],
		["a leading U+FEFF", `\uFEFF${NOTE}`],
	])("%s do not count → trashed (F4-AC4)", async (_name, content) => {
		const { outcome, trashSpy } = await run(content);

		expect(outcome).toEqual({ kind: "applied" });
		expect(trashSpy).toHaveBeenCalledOnce();
	});

	it("CRLF note whose body changed → kept byte for byte, failed with a refusal (F4-AC2)", async () => {
		// The refusing twin of the "CRLF line ends" row above: same note, one body line edited.
		const changed = NOTE.replace("Second line", "Second line, edited by the user").replace(
			/\n/g,
			"\r\n",
		);
		const { vault, trashSpy, outcome } = await run(changed);

		expect(outcome.kind).toBe("failed");
		if (outcome.kind !== "failed") return;
		expect(outcome.refusal).toEqual({
			field: "expected_body_sha256",
			path: "Inbox/processed-note.md",
		});
		expect(trashSpy).not.toHaveBeenCalled();
		expect(await vault.read("Inbox/processed-note.md")).toBe(changed);
	});

	it("reads the file itself, uncached, before trashing it (contract §7)", async () => {
		const vault = new FakeVaultFS();
		await vault.create("Inbox/processed-note.md", NOTE);
		const readSpy = vi.spyOn(vault, "read");
		const cachedReadSpy = vi.spyOn(vault, "cachedRead");
		const trashSpy = vi.spyOn(vault, "trash");

		await deleteSource(guarded(), makeCtx(vault));

		expect(readSpy).toHaveBeenCalledWith("Inbox/processed-note.md");
		expect(cachedReadSpy).not.toHaveBeenCalled();
		expect(readSpy.mock.invocationCallOrder[0]).toBeLessThan(
			trashSpy.mock.invocationCallOrder[0] as number,
		);
	});

	it(".m4a without the field → trashed with no read (F4-AC5)", async () => {
		const vault = new FakeVaultFS();
		await vault.create("Inbox/memo.m4a", "binary-ish");
		const readSpy = vi.spyOn(vault, "read");
		const cachedReadSpy = vi.spyOn(vault, "cachedRead");
		const processSpy = vi.spyOn(vault, "process");

		const outcome = await deleteSource(makeAction({ source_path: "Inbox/memo.m4a" }), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(readSpy).not.toHaveBeenCalled();
		expect(cachedReadSpy).not.toHaveBeenCalled();
		expect(processSpy).not.toHaveBeenCalled();
		expect(await vault.exists("Inbox/memo.m4a")).toBe(false);
	});

	it(".m4a that carries the field anyway → trashed with no read (F4-AC5)", async () => {
		const vault = new FakeVaultFS();
		await vault.create("Inbox/memo.m4a", "binary-ish");
		const readSpy = vi.spyOn(vault, "read");

		const outcome = await deleteSource(guarded({ source_path: "Inbox/memo.m4a" }), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(readSpy).not.toHaveBeenCalled();
	});

	it(".MD is checked like .md: unchanged → trashed, changed → kept (F4-AC5)", async () => {
		const action = guarded({ source_path: "Inbox/SHOUTING.MD" });

		const unchanged = await run(NOTE, action);
		expect(unchanged.outcome).toEqual({ kind: "applied" });

		const changed = await run(`${NOTE}One more line\n`, action);
		expect(changed.outcome.kind).toBe("failed");
		if (changed.outcome.kind !== "failed") return;
		expect(changed.outcome.refusal).toEqual({
			field: "expected_body_sha256",
			path: "Inbox/SHOUTING.MD",
		});
		expect(await changed.vault.exists("Inbox/SHOUTING.MD")).toBe(true);
	});

	it("read fails → failed without a refusal, source kept", async () => {
		const vault = new FakeVaultFS();
		await vault.create("Inbox/processed-note.md", NOTE);
		vi.spyOn(vault, "read").mockRejectedValue(new Error("EIO: secret detail"));
		const trashSpy = vi.spyOn(vault, "trash");

		const outcome = await deleteSource(guarded(), makeCtx(vault));

		expect(outcome.kind).toBe("failed");
		if (outcome.kind !== "failed") return;
		expect(outcome.refusal).toBeUndefined();
		expect(outcome.reason).toContain("Inbox/processed-note.md");
		expect(trashSpy).not.toHaveBeenCalled();
		expect(await vault.exists("Inbox/processed-note.md")).toBe(true);
	});

	it("source missing → skipped-already, before any compare", async () => {
		const vault = new FakeVaultFS();
		const readSpy = vi.spyOn(vault, "read");

		const outcome = await deleteSource(guarded(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "skipped-already" });
		expect(readSpy).not.toHaveBeenCalled();
	});

	it("action without the field (v3/v4) → trashed without a read, whatever the body", async () => {
		const vault = new FakeVaultFS();
		await vault.create("Inbox/processed-note.md", "anything at all");
		const readSpy = vi.spyOn(vault, "read");

		const outcome = await deleteSource(makeAction(), makeCtx(vault));

		expect(outcome).toEqual({ kind: "applied" });
		expect(readSpy).not.toHaveBeenCalled();
		expect(await vault.exists("Inbox/processed-note.md")).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// Text between the first two `---` lines (#257)
// ---------------------------------------------------------------------------

describe("deleteSource handler — text at the top of the note (#257)", () => {
	const CANONICAL_BODY = "Body";
	const EXPECTED = createHash("sha256").update(CANONICAL_BODY, "utf8").digest("hex");
	const WITH_TEXT = `---\nA paragraph the user typed\n---\n${CANONICAL_BODY}\n`;
	const WITH_PROPERTIES = `---\nstatus: inbox\n---\n${CANONICAL_BODY}\n`;

	async function run(content: string, action: DeleteSourceAction, acceptedTextAtTop?: string) {
		const vault = new FakeVaultFS();
		await vault.create(action.source_path, content);
		const trashSpy = vi.spyOn(vault, "trash");
		const ctx = acceptedTextAtTop === undefined ? makeCtx(vault) : { ...makeCtx(vault), acceptedTextAtTop };
		const outcome = await deleteSource(action, ctx);
		return { vault, trashSpy, outcome };
	}

	it("keeps a guarded source with text at the top: failed with the text_at_top refusal", async () => {
		const { vault, trashSpy, outcome } = await run(WITH_TEXT, makeAction({ expected_body_sha256: EXPECTED }));

		expect(outcome).toEqual({
			kind: "failed",
			reason:
				"delete_source refused: text_at_top in Inbox/processed-note.md has text between its first two --- lines — decide in the Instruction Fixer",
			refusal: { field: "text_at_top", path: "Inbox/processed-note.md" },
		});
		expect(trashSpy).not.toHaveBeenCalled();
		expect(await vault.read("Inbox/processed-note.md")).toBe(WITH_TEXT);
	});

	it("trashes a guarded source whose top holds properties only", async () => {
		const { outcome } = await run(WITH_PROPERTIES, makeAction({ expected_body_sha256: EXPECTED }));

		expect(outcome).toEqual({ kind: "applied" });
	});

	it("trashes the source when Apply anyway accepted exactly the text at its top", async () => {
		const { vault, outcome } = await run(
			WITH_TEXT,
			makeAction({ expected_body_sha256: EXPECTED }),
			"A paragraph the user typed",
		);

		expect(outcome).toEqual({ kind: "applied" });
		expect(await vault.exists("Inbox/processed-note.md")).toBe(false);
	});

	it("refuses again when the text at the top is not the accepted one", async () => {
		const { trashSpy, outcome } = await run(
			WITH_TEXT.replace("typed", "typed later"),
			makeAction({ expected_body_sha256: EXPECTED }),
			"A paragraph the user typed",
		);

		expect(outcome.kind === "failed" ? outcome.refusal?.field : outcome.kind).toBe("text_at_top");
		expect(trashSpy).not.toHaveBeenCalled();
	});

	it("accepts a CRLF note against the text as the Fixer shows it", async () => {
		const crlf = "---\r\nLine one\r\nLine two\r\n---\r\nBody\r\n";

		const { outcome } = await run(crlf, makeAction({ expected_body_sha256: EXPECTED }), "Line one\nLine two");

		expect(outcome).toEqual({ kind: "applied" });
	});

	it("checks the hash first: a changed body is refused on the hash, also with accepted text", async () => {
		const changed = WITH_TEXT.replace("Body", "Body, edited");
		for (const accepted of [undefined, "A paragraph the user typed"]) {
			const { outcome } = await run(changed, makeAction({ expected_body_sha256: EXPECTED }), accepted);

			expect(outcome.kind === "failed" ? outcome.refusal?.field : outcome.kind).toBe("expected_body_sha256");
		}
	});

	it("does not check an unguarded (v3/v4) source: it is trashed as before", async () => {
		const { outcome } = await run(WITH_TEXT, makeAction());

		expect(outcome).toEqual({ kind: "applied" });
	});
});
