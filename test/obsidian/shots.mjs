/**
 * The documentation images, made in a real Obsidian: npm run live:shots, or only
 * some of them: npm run live:shots -- --only run-log (#263; they were the scenes of
 * test/obsidian-live/docScenes.ts).
 *
 * For all images:  outDir ("assets"; on macOS the images always go to
 *                  .obsidian-live/), vault (here test/obsidian/docs-vault, invented
 *                  content only), data (the plugin's data to start with)
 * For each shot:   name (the file, without .png), region ("settings", "dialog",
 *                  "window", { section: "Heading" } or { selector: ".css" }),
 *                  width (1100), height (800), theme ("light"), language ("en"),
 *                  scene (brings Obsidian into the state to show)
 * A scene gets:    settings() opens the plugin's settings, run("code") runs code in
 *                  Obsidian's page, waitFor("condition") waits until it is true.
 *                  Write "await" before each. run gives back the value of the code,
 *                  which must be plain data, as in JSON: "app" is an error. If
 *                  you do not need the value, end the code with "; true", or with
 *                  ".then(() => true)" if run is to wait for a promise.
 *
 * Each shot gets its own copy of the vault, so a scene may run the executor on it.
 * There is no Tomo container here: the Tomo item is disconnected, and the strip of
 * its states shows the others staged (the docs say so).
 */

const PLUGIN = "miyo-tomo-hashi";
const INBOX = "Inbox";
const RUNNING_SET = `${INBOX}/2026-03-14_0930_instructions.json`;
const FAILING_SET = `${INBOX}/2026-03-14_0945_instructions.json`;
const RUN_LOG = `${INBOX}/tomo-hashi-run-log_2026-03-14T0931.md`;
/** The clock of the executor and run-log images. */
const FROZEN_CLOCK = "2026-03-14T09:30:00.000Z";
/** Where the images of more than one element are put together, and its selector. */
const SHOT_ID = "hashi-shot";
const SHOT = { selector: `#${SHOT_ID}` };

/**
 * A value as a literal in code for the page. Beyond JSON.stringify it escapes <, >, /
 * and the line separators U+2028 and U+2029, so the literal stays a literal wherever
 * the code lands (CodeQL js/bad-code-sanitization); its value is the same.
 */
const code = (value) =>
	JSON.stringify(value).replace(/[<>/\u2028\u2029]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, "0")}`);

// ── Settings ─────────────────────────────────────────────────────────

/**
 * Puts the groups under these headings of Hashi's settings page into one element, so
 * that an image can show more than one group. With `following` also the groups without
 * a heading after the last one: the lists of the Suggestions editor.
 */
const joinGroups = (headings, following = false) => `(() => {
	const page = app.setting.activeTab.containerEl;
	const groups = [...page.querySelectorAll(".setting-group")];
	const headingOf = (group) => group.querySelector(".setting-item-heading .setting-item-name")?.textContent.trim() ?? null;
	const picked = ${code(headings)}.map((heading) => {
		const group = groups.find((each) => headingOf(each) === heading);
		if (!group) throw new Error("There is no group " + heading);
		return group;
	});
	if (${code(following)}) {
		for (let next = picked.at(-1).nextElementSibling; next?.matches(".setting-group") && headingOf(next) === null; next = next.nextElementSibling) {
			picked.push(next);
		}
	}
	const around = document.createElement("div");
	around.id = ${code(SHOT_ID)};
	around.style.padding = "12px 0";
	picked[0].before(around);
	around.append(...picked);
	return true;
})()`;

const settingsGroups = (headings, following) => async ({ settings, run }) => {
	await settings();
	await run(joinGroups(headings, following));
};

// ── Status bar ───────────────────────────────────────────────────────

const TOMO_ITEM = ".hashi-status-bar";
const EXECUTOR_ITEM = ".hashi-status-bar-bridge";
const TOMO_STATES = ["is-connected", "is-reconnecting", "is-disconnected", "is-error"];
/**
 * Fails the shot when no font here draws 橋 and 友, the letters of the status-bar items:
 * the image would show a box with the letter's number instead, and the failed shot
 * keeps the committed image. Such a letter is as wide as the font is high; the box is
 * narrower.
 */
const NEEDS_CJK_FONT = `(() => {
	const item = document.querySelector(".status-bar-item");
	const context = document.createElement("canvas").getContext("2d");
	context.font = "100px " + getComputedStyle(item ?? document.body).fontFamily;
	const narrowest = Math.min(...["橋", "友"].map((letter) => context.measureText(letter).width));
	if (narrowest < 90) {
		throw new Error("No font here draws 橋 and 友, so the image would show boxes. The committed image stays. Make it where a CJK font is installed.");
	}
	return true;
})()`;

const stateIs = (selector, state) => `document.querySelector(${code(selector)})?.classList.contains(${code(state)})`;

/**
 * Keeps a copy of a status-bar item with a caption for the strip. `staged` puts the
 * copy into another state than the item has: the Tomo states need a container.
 */
const keep = (selector, caption, staged) => `(() => {
	const item = document.querySelector(${code(selector)});
	if (!item) throw new Error("There is no " + ${code(selector)});
	const copy = item.cloneNode(true);
	copy.removeAttribute("id");
	if (${code(staged ?? null)}) {
		copy.classList.remove(...${code(TOMO_STATES)});
		copy.classList.add(${code(staged ?? "")});
	}
	(window.__hashiStrip ??= []).push({ copy, caption: ${code(caption)} });
	return true;
})()`;

/** Shows the kept copies side by side with their captions, in the look of the status bar. */
const SHOW_STRIP = `(() => {
	const strip = document.createElement("div");
	strip.id = ${code(SHOT_ID)};
	strip.setAttribute("style", "position: fixed; left: 40px; top: 40px; display: flex; gap: 28px; align-items: center; padding: 8px 16px; border: 1px solid var(--background-modifier-border); border-radius: 6px; z-index: 1000;");
	const look = getComputedStyle(document.querySelector(".status-bar"));
	for (const property of ["background-color", "color", "font-family", "font-size", "font-weight", "line-height"]) {
		strip.style.setProperty(property, look.getPropertyValue(property));
	}
	for (const { copy, caption } of window.__hashiStrip ?? []) {
		const cell = document.createElement("div");
		cell.setAttribute("style", "display: flex; gap: 8px; align-items: center;");
		cell.append(copy, caption);
		strip.append(cell);
	}
	document.body.append(strip);
	return true;
})()`;

/**
 * Marks the box around these elements, grown by `pad`, with an element of its own:
 * the region of an image that shows more than one thing, such as a menu and what it
 * belongs to. It is empty and lies under everything, so only what is there shows.
 */
const markAround = (selectors, pad = 8) => `(() => {
	const boxes = ${code(selectors)}.map((selector) => {
		const found = [...document.querySelectorAll(selector)].filter((each) => each.checkVisibility());
		if (found.length !== 1) throw new Error(found.length + " visible elements match " + selector);
		return found[0].getBoundingClientRect();
	});
	const left = Math.max(0, Math.min(...boxes.map((box) => box.left)) - ${pad});
	const top = Math.max(0, Math.min(...boxes.map((box) => box.top)) - ${pad});
	const right = Math.min(innerWidth, Math.max(...boxes.map((box) => box.right)) + ${pad});
	const bottom = Math.min(innerHeight, Math.max(...boxes.map((box) => box.bottom)) + ${pad});
	const mark = document.createElement("div");
	mark.id = ${code(SHOT_ID)};
	mark.setAttribute("style", "position: fixed; z-index: -1; pointer-events: none; outline: 1px solid transparent;");
	Object.assign(mark.style, { left: left + "px", top: top + "px", width: right - left + "px", height: bottom - top + "px" });
	document.body.append(mark);
	return true;
})()`;

// ── Executor ─────────────────────────────────────────────────────────

/**
 * The clock of the page stands still at FROZEN_CLOCK: Date.now(), new Date() and
 * Date() give that time, a Date with a given time works as before.
 */
const FREEZE_CLOCK = `(() => {
	const RealDate = Date;
	const frozen = RealDate.parse(${code(FROZEN_CLOCK)});
	function FrozenDate(...args) {
		if (!new.target) return new RealDate(frozen).toString();
		return Reflect.construct(RealDate, args.length === 0 ? [frozen] : args, new.target);
	}
	FrozenDate.prototype = RealDate.prototype;
	FrozenDate.now = () => frozen;
	FrozenDate.parse = RealDate.parse;
	FrozenDate.UTC = RealDate.UTC;
	window.Date = FrozenDate;
	performance.now = () => 0;
	return true;
})()`;

/** The hook .tomo-hashi/hooks/before-link_to_moc.cjs of the vault waits while the gate is held. */
const HOLD_GATE = "window.__hashiDocGate = { held: true, reached: false }; true";
const GATE_REACHED = "window.__hashiDocGate?.reached === true";

const modalWith = (selector) => `[...document.querySelectorAll(".modal-container .modal")].find((each) => each.querySelector(${code(selector)}))`;
const EXECUTION_MODAL = modalWith(".hashi-execution-modal");
const buttonIn = (modal, text) => `[...(${modal})?.querySelectorAll("button") ?? []].find((each) => each.textContent.trim() === ${code(text)})`;

/** Starts Hashi's executor on an instruction set, as its command does, and confirms the preview. */
async function startRun({ run, waitFor }, set) {
	await run(`(() => {
		const executor = app.plugins.plugins[${code(PLUGIN)}]?.executor;
		if (!executor) throw new Error("Hashi's executor is not there");
		void executor.execute({ kind: "single-file", sourcePath: ${code(set)} });
		return true;
	})()`);
	await waitFor(buttonIn(EXECUTION_MODAL, "Execute"));
	await run(`${buttonIn(EXECUTION_MODAL, "Execute")}.click(); true`);
}

/** The execution dialog, under the name the region looks for. */
const MARK_EXECUTION_MODAL = `(${EXECUTION_MODAL}).id = ${code(SHOT_ID)}; true`;

// ── The list ─────────────────────────────────────────────────────────

export default {
	vault: "test/obsidian/docs-vault",
	data: {
		settings_version: 3,
		tomoInboxFolder: INBOX,
		executionMode: "confirm",
		runLogRetention: "always",
		hooksPolicy: "enabled",
		suggestionsTemplateFolder: "Templates",
		suggestionsLocationFolders: ["Notes", "Maps"],
		suggestionsTagFilters: ["birds/"],
		// Fixed, so that the image does not change; the bridge is never started here.
		ideBridgePort: 23030,
		ideBridgeAuthToken: "hashi_5eed0008-0000-4000-8000-0b5d1a4e0001",
		chosenInstanceName: null,
	},
	shots: [
		{ name: "settings-tab-chat-context", region: SHOT, scene: settingsGroups(["Tomo chat", "Tomo context"]) },
		{ name: "settings-tab-instruction-executor", region: { section: "Instruction executor" }, scene: async ({ settings }) => {
			await settings();
		} },
		{ name: "settings-suggestion-editor", region: SHOT, scene: settingsGroups(["Suggestions editor"], true) },
		{
			name: "settings-connection",
			region: { section: "Tomo chat" },
			scene: async ({ settings, waitFor }) => {
				await settings();
				// Disconnected, with a Connect button: there is no Tomo container here.
				await waitFor(`(() => {
					const row = [...app.setting.activeTab.containerEl.querySelectorAll(".setting-item")]
						.find((each) => each.querySelector(".setting-item-name")?.textContent.trim() === "Connection");
					return row?.querySelector(".setting-item-description")?.textContent.includes("Disconnected")
						&& [...row.querySelectorAll("button")].some((each) => each.textContent.trim() === "Connect");
				})()`);
			},
		},
		{
			name: "status-bar-tomo",
			region: SHOT,
			scene: async ({ run, waitFor }) => {
				await run(NEEDS_CJK_FONT);
				await waitFor(stateIs(TOMO_ITEM, "is-disconnected"));
				await run(keep(TOMO_ITEM, "Connected", "is-connected"));
				await run(keep(TOMO_ITEM, "Reconnecting", "is-reconnecting"));
				await run(keep(TOMO_ITEM, "Disconnected"));
				await run(SHOW_STRIP);
			},
		},
		{
			name: "status-bar-tomo-popover",
			region: SHOT,
			scene: async ({ run, waitFor }) => {
				await run(NEEDS_CJK_FONT);
				// The menu opens where the mouse is, so the click needs a place.
				await run(`(() => {
					const item = document.querySelector(${code(TOMO_ITEM)});
					const { left, top, width, height } = item.getBoundingClientRect();
					item.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: left + width / 2, clientY: top + height / 2 }));
					return true;
				})()`);
				await waitFor(`[...document.querySelectorAll(".menu .menu-item-title")].some((each) => each.textContent === "Open chat window")`);
				await run(markAround([".menu", TOMO_ITEM]));
			},
		},
		{
			name: "status-bar-bridge",
			region: SHOT,
			scene: async (tools) => {
				const { run, waitFor } = tools;
				await run(NEEDS_CJK_FONT);
				await waitFor(stateIs(EXECUTOR_ITEM, "is-idle"));
				await run(keep(EXECUTOR_ITEM, "Idle"));
				// Running: held at the gate hook.
				await run(HOLD_GATE);
				await startRun(tools, RUNNING_SET);
				await waitFor(GATE_REACHED);
				await waitFor(stateIs(EXECUTOR_ITEM, "is-running"));
				await run(keep(EXECUTOR_ITEM, "Running"));
				await run("window.__hashiDocGate.held = false; true");
				await waitFor(buttonIn(EXECUTION_MODAL, "Close"));
				await run(`${buttonIn(EXECUTION_MODAL, "Close")}.click(); true`);
				// Error: the set links to a MOC the vault does not have. The item shows it for
				// about 10 seconds while the summary is open.
				await waitFor(`!(${EXECUTION_MODAL})`);
				await startRun(tools, FAILING_SET);
				await waitFor(stateIs(EXECUTOR_ITEM, "is-error"));
				await run(keep(EXECUTOR_ITEM, "Error"));
				await run(`${buttonIn(EXECUTION_MODAL, "Close")}.click(); true`);
				await waitFor(`!(${EXECUTION_MODAL})`);
				await run(SHOW_STRIP);
			},
		},
		{
			name: "file-menu-execute",
			region: SHOT,
			scene: async ({ run, waitFor }) => {
				const note = RUNNING_SET.replace(/\.json$/, ".md");
				// A CSS selector, so the path goes in as it is: it has no quotes.
				const title = `.nav-file-title[data-path="${note}"]`;
				await run(`(() => {
					const leaf = app.workspace.getLeavesOfType("file-explorer")[0];
					app.workspace.leftSplit.expand();
					app.workspace.revealLeaf(leaf);
					leaf.view.revealInFolder(app.vault.getAbstractFileByPath(${code(note)}));
					return true;
				})()`);
				await waitFor(`document.querySelector(${code(title)})?.checkVisibility()`);
				await run(`(() => {
					const title = document.querySelector(${code(title)});
					const { left, top, width, height } = title.getBoundingClientRect();
					const at = { clientX: left + width / 2, clientY: top + height / 2 };
					title.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, ...at }));
					return true;
				})()`);
				await waitFor(`[...document.querySelectorAll(".menu .menu-item-title")].some((each) => each.textContent === "Execute instructions…")`);
				await run(markAround([".menu", title]));
			},
		},
		{
			name: "executor-progress",
			region: SHOT,
			scene: async (tools) => {
				const { run, waitFor } = tools;
				await run(FREEZE_CLOCK);
				await run(HOLD_GATE);
				await startRun(tools, RUNNING_SET);
				await waitFor(GATE_REACHED);
				await waitFor(`${buttonIn(EXECUTION_MODAL, "Cancel")} && !${buttonIn(EXECUTION_MODAL, "Execute")}`);
				await run(MARK_EXECUTION_MODAL);
			},
		},
		{
			name: "executor-summary",
			region: SHOT,
			scene: async (tools) => {
				const { run, waitFor } = tools;
				await run(FREEZE_CLOCK);
				await startRun(tools, RUNNING_SET);
				await waitFor(`${buttonIn(EXECUTION_MODAL, "Close")} && (${EXECUTION_MODAL}).textContent.includes("run-log")`);
				await run(MARK_EXECUTION_MODAL);
			},
		},
		{
			name: "run-log",
			// The whole log: it is longer than the window of 800 pixels.
			height: 1100,
			region: SHOT,
			scene: async ({ run, waitFor }) => {
				await run(FREEZE_CLOCK);
				// As text, the way RunLogWriter writes them: as dates they would be in the
				// format of the system's language.
				await run(`for (const name of ["started", "ended"]) app.metadataTypeManager.setType(name, "text"); true`);
				await run(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(${code(RUN_LOG)}), { active: true, state: { mode: "preview" } }).then(() => true)`);
				await waitFor(`(() => {
					const text = document.querySelector(".workspace-leaf.mod-active .markdown-reading-view")?.textContent ?? "";
					return text.includes("Hashi run log") && text.includes("link_to_moc");
				})()`);
				// Below a note the reading view keeps free space that grows with the window.
				await run(`(() => {
					const view = document.querySelector(".workspace-leaf.mod-active .markdown-preview-view");
					for (const each of [view, ...view.querySelectorAll(".markdown-preview-sizer")]) {
						each.style.setProperty("padding-bottom", "16px", "important");
						each.style.setProperty("min-height", "0", "important");
					}
					document.activeElement?.blur();
					// The pointer rests where the window started, here on a property, which would
					// be drawn as under the mouse. This takes it.
					const layer = document.createElement("div");
					layer.setAttribute("style", "position: fixed; inset: 0; z-index: 10000;");
					document.body.append(layer);
					return new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(() => drawn(true))));
				})()`);
				await run(markAround([".workspace-leaf.mod-active .markdown-preview-sizer"], 24));
			},
		},
		{
			name: "hook-disclosure",
			// It opens over the execution dialog.
			region: SHOT,
			scene: async (tools) => {
				const { run, waitFor } = tools;
				// The dialog asks only with the policy "ask". Hashi reads the policy when it
				// loads (#266), so it is loaded again.
				await run(`(async () => {
					const plugin = app.plugins.plugins[${code(PLUGIN)}];
					plugin.settings.hooksPolicy = "ask";
					await plugin.saveSettings();
					await app.plugins.disablePlugin(${code(PLUGIN)});
					await app.plugins.enablePlugin(${code(PLUGIN)});
					return true;
				})()`);
				await waitFor(`app.plugins.plugins[${code(PLUGIN)}]?.executor && app.plugins.plugins[${code(PLUGIN)}].settings.hooksPolicy === "ask"`);
				await startRun(tools, RUNNING_SET);
				const disclosure = modalWith(".hashi-hook-disclosure-modal-title");
				await waitFor(`/^Enable hook: /.test((${disclosure})?.querySelector(".hashi-hook-disclosure-modal-title").textContent ?? "")`);
				await run(`(${disclosure}).id = ${code(SHOT_ID)}; true`);
			},
		},
	],
};
