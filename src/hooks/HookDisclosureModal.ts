/**
 * HookDisclosureModal — ask-mode disclosure UI for HookRunner.
 *
 * Phase 4 wired `HookRunner` to receive an injected `askCallback` of shape
 * `(absolutePath: string) => Promise<AskDecision>`. This modal IS that
 * callback's UI realisation: it shows the user the hook path + size and a
 * brief capability disclosure (PRD F8 trust model), then resolves with the
 * three-way decision.
 *
 * Lifecycle:
 *   - Construct with `(app, hookInfo)`. `present()` calls `Modal.open()` and
 *     returns a Promise that resolves on the first user signal (button click
 *     or Esc).
 *   - Esc resolves to `"disable"` — defensive default per PRD F8.
 *   - The Promise resolves exactly once. Subsequent button clicks after a
 *     resolution are no-ops (the resolver is nulled after first fire).
 *   - Each instance owns its own Promise; constructing a fresh modal yields a
 *     fresh, independent resolution.
 *
 * Decision-name mapping note: the buttons are "Disable" / "Enable once" /
 * "Always enable", and the `AskDecision` values `"disable" | "enable-once" |
 * "enable-always"` come from `HookRunner` — no label-translation layer between
 * the modal and the runner. "Always enable" is kept in the settings until the
 * hook file changes (issue #266, owner decision 2027-01-02; it was "Enable",
 * remembered for the session only, PRD F8).
 *
 * [ref: PRD/F8; SDD HookDisclosureModal; phase-5 T5.3]
 */

import { type App, Modal } from "obsidian";

import type { AskDecision } from "./HookRunner";

export interface HookInfo {
	/** Vault-relative path to the hook file (e.g., `.tomo-hashi/hooks/before-create_moc.js`). */
	readonly vaultRelativePath: string;
	/** Hook file size in bytes. */
	readonly fileSizeBytes: number;
}

const DISCLOSURE_TEXT =
	"This hook will run with full plugin privileges: vault access, " +
	"Node filesystem and network, shell execution, and environment " +
	"variables. Only enable hooks from sources you trust.";

export class HookDisclosureModal extends Modal {
	private resolver: ((decision: AskDecision) => void) | null = null;
	private readonly escHandler: (evt: KeyboardEvent) => void;

	constructor(
		app: App,
		private readonly hookInfo: HookInfo,
	) {
		super(app);
		this.escHandler = (evt: KeyboardEvent) => {
			if (evt.key !== "Escape") return;
			this.resolveOnce("disable");
			this.close();
		};
	}

	/**
	 * Opens the modal and returns a Promise that resolves exactly once on the
	 * user's first decision (button click or Esc).
	 */
	present(): Promise<AskDecision> {
		const promise = new Promise<AskDecision>((resolve) => {
			this.resolver = resolve;
		});
		this.open();
		return promise;
	}

	override onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("hashi-hook-disclosure-modal");
		contentEl.addEventListener("keydown", this.escHandler);

		const filename = this.deriveFilename(this.hookInfo.vaultRelativePath);
		// Per-modal unique IDs for aria-labelledby / aria-describedby
		// targets. Was a static counter (review C2 / first round); the
		// counter survived plugin disable/enable via Obsidian's CJS
		// module cache and quietly accumulated across reloads. UUID v4
		// gives uniqueness without that survivorship hazard
		// (review round 2 / L27).
		const uid = crypto.randomUUID();
		const titleId = `hashi-hook-disclosure-title-${uid}`;
		const disclosureId = `hashi-hook-disclosure-text-${uid}`;

		// review round 2 / L26 (deferred): aria-labelledby is set on
		// contentEl rather than the dialog root (.modal). The cleaner
		// fix is to use this.titleEl.setText("…") so Obsidian wires
		// aria-labelledby on the modal root automatically — but that
		// relocates the title to Obsidian's modal-title bar, drops the
		// custom hashi-hook-disclosure-modal-title styling, and changes
		// the visible header layout. Defer to v0.2 with the broader
		// modal-styling pass.
		contentEl.setAttribute("aria-labelledby", titleId);

		contentEl.createEl("h2", {
			cls: "hashi-hook-disclosure-modal-title",
			text: `Enable hook: ${filename}?`,
			attr: { id: titleId },
		});

		const meta = contentEl.createDiv({ cls: "hashi-hook-disclosure-modal-meta" });
		meta.createDiv({
			cls: "hashi-hook-disclosure-modal-path",
			text: this.hookInfo.vaultRelativePath,
		});
		meta.createDiv({
			cls: "hashi-hook-disclosure-modal-size",
			text: `${this.hookInfo.fileSizeBytes} B`,
		});

		contentEl.createEl("p", {
			cls: "hashi-hook-disclosure-modal-disclosure",
			text: DISCLOSURE_TEXT,
			attr: { id: disclosureId },
		});

		const buttons = contentEl.createDiv({
			cls: "hashi-hook-disclosure-modal-buttons",
		});
		// Safe-default ordering (review C1): Disable is first AND primary AND
		// auto-focused so reflexive Enter/Space cancels rather than enabling
		// an untrusted hook for the whole session.
		// L1: aria-describedby links the disclosure text to each button so
		// SR users hear the warning before the action label.
		const disableBtn = this.createButton(buttons, "Disable", "disable", true);
		const enableOnceBtn = this.createButton(buttons, "Enable once", "enable-once", false);
		const enableBtn = this.createButton(buttons, "Always enable", "enable-always", false);
		for (const btn of [disableBtn, enableOnceBtn, enableBtn]) {
			btn.setAttribute("aria-describedby", disclosureId);
		}
		disableBtn.focus();
	}

	override onClose(): void {
		this.contentEl.removeEventListener("keydown", this.escHandler);
		this.contentEl.empty();
		// If the modal was closed by means other than a tracked signal (e.g.,
		// the user clicked the close-X chrome), default to disable so any
		// awaiting caller still gets a resolution.
		this.resolveOnce("disable");
	}

	private createButton(
		parent: HTMLElement,
		label: string,
		decision: AskDecision,
		isPrimary: boolean,
	): HTMLButtonElement {
		const btn = parent.createEl("button", { text: label });
		if (isPrimary) btn.addClass("mod-cta");
		btn.addEventListener("click", () => {
			this.resolveOnce(decision);
			this.close();
		});
		return btn;
	}

	private resolveOnce(decision: AskDecision): void {
		if (this.resolver === null) return;
		const resolve = this.resolver;
		this.resolver = null;
		resolve(decision);
	}

	private deriveFilename(vaultRelativePath: string): string {
		const idx = vaultRelativePath.lastIndexOf("/");
		return idx === -1
			? vaultRelativePath
			: vaultRelativePath.slice(idx + 1);
	}
}
