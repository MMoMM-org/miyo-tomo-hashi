/**
 * TextPromptModal — single-line text prompt used to add list entries
 * (tag-filter prefixes) from the declarative settings tab.
 *
 * Spec refs: docs/XDD/specs/007-declarative-settings/plan/phase-1.md T1.4;
 *   SDD ADR-6 (lists add via TextPromptModal: trimmed, non-empty, no duplicates);
 *   PRD F7 AC4.
 */

import "obsidian";
import { App } from "obsidian";
import { describe, expect, it, type Mock, vi } from "vitest";

import { TextPromptModal } from "../../../src/settings/TextPromptModal";

// --- factories --------------------------------------------------------------

interface Harness {
	modal: TextPromptModal;
	onSubmit: Mock<(value: string) => void>;
	input: () => HTMLInputElement;
	addButton: () => HTMLButtonElement;
	hint: () => HTMLElement | null;
}

function openPrompt(existing: string[] = []): Harness {
	const onSubmit = vi.fn<(value: string) => void>();
	const modal = new TextPromptModal(new App(), {
		title: "Add tag filter",
		placeholder: "e.g. project/",
		submitLabel: "Add",
		isDuplicate: (value) => existing.includes(value),
		onSubmit,
	});
	modal.open();
	return {
		modal,
		onSubmit,
		input: () => {
			const el = modal.contentEl.querySelector("input");
			if (el === null) throw new Error("input not rendered");
			return el;
		},
		addButton: () => {
			const el = modal.contentEl.querySelector("button");
			if (el === null) throw new Error("button not rendered");
			return el;
		},
		hint: () => modal.contentEl.querySelector<HTMLElement>(".hashi-text-prompt-hint"),
	};
}

function typeValue(input: HTMLInputElement, value: string): void {
	input.value = value;
	input.dispatchEvent(new Event("input"));
}

function pressKey(input: HTMLInputElement, key: string): void {
	input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
}

function visibleHintText(h: Harness): string {
	const hint = h.hint();
	if (hint === null || hint.hidden) return "";
	return hint.textContent ?? "";
}

// ---------------------------------------------------------------------------

describe("TextPromptModal", () => {
	it("renders title, placeholder and one text input on open", () => {
		const h = openPrompt();

		expect(h.modal.titleEl.textContent).toBe("Add tag filter");
		const inputs = h.modal.contentEl.querySelectorAll("input");
		expect(inputs).toHaveLength(1);
		expect(h.input().type).toBe("text");
		expect(h.input().placeholder).toBe("e.g. project/");
		expect(h.addButton().textContent).toBe("Add");
		expect(visibleHintText(h)).toBe("");
	});

	it("Enter submits the trimmed value and closes", () => {
		const h = openPrompt();
		typeValue(h.input(), "  project/  ");

		pressKey(h.input(), "Enter");

		expect(h.onSubmit).toHaveBeenCalledTimes(1);
		expect(h.onSubmit).toHaveBeenCalledWith("project/");
		expect(h.modal.close).toHaveBeenCalledTimes(1);
	});

	it("Add button submits the trimmed value and closes", () => {
		const h = openPrompt();
		typeValue(h.input(), "\tarea/ ");

		h.addButton().click();

		expect(h.onSubmit).toHaveBeenCalledTimes(1);
		expect(h.onSubmit).toHaveBeenCalledWith("area/");
		expect(h.modal.close).toHaveBeenCalledTimes(1);
	});

	it("empty or whitespace value shows a hint and does not submit", () => {
		const h = openPrompt();

		h.addButton().click();
		expect(visibleHintText(h)).toBe("Enter a value.");

		typeValue(h.input(), "   ");
		pressKey(h.input(), "Enter");

		expect(visibleHintText(h)).toBe("Enter a value.");
		expect(h.onSubmit).not.toHaveBeenCalled();
		expect(h.modal.close).not.toHaveBeenCalled();
	});

	it("duplicate value (isDuplicate true) shows a hint and does not submit", () => {
		const h = openPrompt(["project/"]);
		typeValue(h.input(), " project/ ");

		h.addButton().click();

		expect(visibleHintText(h)).toBe("Already in the list.");
		expect(h.onSubmit).not.toHaveBeenCalled();
		expect(h.modal.close).not.toHaveBeenCalled();
	});

	it("clears the hint once the user edits the value", () => {
		const h = openPrompt();
		h.addButton().click();
		expect(visibleHintText(h)).toBe("Enter a value.");

		typeValue(h.input(), "p");

		expect(visibleHintText(h)).toBe("");
	});

	it("closing without submitting calls onSubmit never", () => {
		const h = openPrompt();
		typeValue(h.input(), "project/");

		pressKey(h.input(), "Escape");
		h.modal.close();

		expect(h.onSubmit).not.toHaveBeenCalled();
	});

	it("Cancel button closes without submitting", () => {
		const h = openPrompt();
		typeValue(h.input(), "project/");
		const cancel = Array.from(h.modal.contentEl.querySelectorAll("button")).find(
			(b) => b.textContent === "Cancel",
		);
		if (cancel === undefined) throw new Error("Cancel button not rendered");

		cancel.click();

		expect(h.onSubmit).not.toHaveBeenCalled();
		expect(h.modal.close).toHaveBeenCalledTimes(1);
	});

	it("onClose removes listeners / empties content", () => {
		const h = openPrompt();
		const input = h.input();
		const button = h.addButton();
		typeValue(input, "project/");

		h.modal.close();

		expect(h.modal.contentEl.childElementCount).toBe(0);
		pressKey(input, "Enter");
		button.click();
		expect(h.onSubmit).not.toHaveBeenCalled();
	});
});
