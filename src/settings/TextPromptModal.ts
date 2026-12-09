/**
 * TextPromptModal — single-line text prompt for adding entries to a settings
 * list that has no picker (tag-filter prefixes).
 *
 * The declarative settings `list` group delegates "add item" here so a typed
 * entry obeys the same rules the list enforces: the value is trimmed, an empty
 * or duplicate value is refused with an inline hint, and only a valid value
 * reaches `onSubmit`. Cancel, Escape and the close button submit nothing.
 *
 * Modal does not extend Component, so `registerDomEvent` is unavailable;
 * listeners are bound to an AbortController and released in `onClose`.
 *
 * [ref: SDD/Architecture Decisions ADR-6; PRD/F7 AC4; plan phase-1 T1.4]
 */

import { type App, Modal } from "obsidian";

export interface TextPromptOptions {
	title: string;
	placeholder: string;
	submitLabel: string;
	/** Receives the trimmed value; true refuses it as already listed. */
	isDuplicate: (value: string) => boolean;
	/** Called once with the trimmed, validated value. */
	onSubmit: (value: string) => void;
}

const HINT_EMPTY = "Enter a value.";
const HINT_DUPLICATE = "Already in the list.";

export class TextPromptModal extends Modal {
	private readonly options: TextPromptOptions;
	private listeners: AbortController | null = null;

	constructor(app: App, options: TextPromptOptions) {
		super(app);
		this.options = options;
	}

	override onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		this.titleEl.setText(this.options.title);

		const listeners = new AbortController();
		this.listeners = listeners;
		const { signal } = listeners;

		const input = contentEl.createEl("input", {
			cls: ["hashi-text-prompt-input"],
			attr: { type: "text", placeholder: this.options.placeholder },
		});
		const hint = contentEl.createEl("p", {
			cls: ["hashi-text-prompt-hint", "mod-warning"],
		});
		hint.hidden = true;

		const buttonRow = contentEl.createDiv({ cls: ["hashi-text-prompt-buttons"] });
		const submitButton = buttonRow.createEl("button", {
			text: this.options.submitLabel,
			cls: ["mod-cta"],
		});
		const cancelButton = buttonRow.createEl("button", { text: "Cancel" });

		const showHint = (text: string): void => {
			hint.setText(text);
			hint.hidden = false;
		};

		const submit = (): void => {
			const value = input.value.trim();
			if (value === "") {
				showHint(HINT_EMPTY);
				return;
			}
			if (this.options.isDuplicate(value)) {
				showHint(HINT_DUPLICATE);
				return;
			}
			this.options.onSubmit(value);
			this.close();
		};

		input.addEventListener(
			"input",
			() => {
				hint.hidden = true;
			},
			{ signal },
		);
		input.addEventListener(
			"keydown",
			(event: KeyboardEvent) => {
				if (event.key !== "Enter" || event.isComposing) return;
				event.preventDefault();
				submit();
			},
			{ signal },
		);
		submitButton.addEventListener("click", submit, { signal });
		cancelButton.addEventListener(
			"click",
			() => {
				this.close();
			},
			{ signal },
		);

		input.focus();
	}

	override onClose(): void {
		this.listeners?.abort();
		this.listeners = null;
		this.contentEl.empty();
	}
}
