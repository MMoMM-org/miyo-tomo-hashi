// Ported from MMoMM-org/obsidian-manabi test/live/harness.selftest.test.ts (MIT). Changes: Hashi's
// isolation checks (temp vault/profile, no Docker contact via its precondition, no stray writes), the
// console-capture proof, and the ADR-11 discovery probe; manabi's command/layout/vault-write checks dropped.
/**
 * Live harness self-test and discovery probe (spec 008 T2.4; PRD F1 AC1/AC4,
 * F3 AC4; SDD ADR-8, ADR-11). Host only — skips where Obsidian is not installed
 * (container, CI); the banner names the reason.
 *
 * Why this file exists: before any 007 check is trusted, one real launch must
 * prove the harness is isolated (Hashi loads from the temp vault holding only
 * the seed, the profile is a temp one, Hashi makes no Docker contact and nothing
 * is written outside the temp dirs and the run output) and that an in-page
 * console error is captured and attributed. The run-wide fingerprint of the
 * owner's files is the run-log reporter's (runLog.ts, isolationGate.ts). Its last
 * check logs — never asserts — which fallback path each host unknown took
 * (discovery.ts → run.log), the input of T5.2. No 007 row ids in the titles:
 * these are not checklist rows.
 *
 * The discovery check must stay LAST: it mutates settings (bridge off, typed
 * values, a regenerated token) that the checks before it rely on being seeded
 * (PRD Rule 2).
 */
import { readFile, realpath } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unexpectedEntries } from "./checkHooks";
import { REPO_ROOT } from "./config";
import { formatConsole } from "./evidence";
import { DISCOVERY_KEYS, discoveryBlock, runProbe, type DiscoveryResults } from "./discovery";
import { executorClockSnippet, hashiPreconditionSnippet, type ExecutorClockProbe, type HashiPrecondition } from "./discoveryProbes";
import { buildVault, type VaultFiles } from "./fixtures";
import { installCheckHooks, launch, liveConfig, type LiveSession } from "./harness";
import { filesWrittenSince, obsidianProfileDir, type WriteScanExcludes } from "./isolation";
import { HASHI_TAB_NAME, setSearchQuerySnippet, settingsOutlineSnippet, suggestionsSnippet, type NoticeItem, type OutlineItem, type SuggestionsState } from "./page";
import { navItemProbeSnippet, rowPartPointSnippet, type ActionPoint, type NavItemProbe } from "./pageActions";
import { freePort } from "./standins";
import { PLUGIN_ID } from "./vault";

/** Repo folders a check may write to or that other tools touch during a run (vitest cache, the owner's own Obsidian on the QA vault). */
const WRITE_SCAN_EXCLUDES: WriteScanExcludes = {
	names: [".git", "node_modules", "coverage"],
	paths: [".obsidian-cache", path.join("test", "obsidian-live", "output"), path.join("test", "Hashi", ".obsidian")],
};

const LOCATION_FOLDERS = ["Inbox", "Projects"];
const SEED_EXTRA: VaultFiles = { "Inbox/Welcome.md": "# Welcome\n", "Projects/Plan.md": "# Plan\n" };

/** Hashi's notice after a token regeneration (src/settings/rows.ts). */
const REGENERATED_NOTICE = "IDE bridge token regenerated";

const skipNote = liveConfig.available ? "" : ` — skipped: ${liveConfig.skipReason ?? "Obsidian unavailable"}`;

describe.skipIf(!liveConfig.available)(`live harness self-test${skipNote}`, () => {
	let s: LiveSession;
	let seed: VaultFiles;
	let bridgePort: number;
	let startedAt: number;

	beforeAll(async () => {
		startedAt = Date.now();
		bridgePort = await freePort();
		seed = buildVault("standard", { bridge: bridgePort }, SEED_EXTRA, { suggestionsLocationFolders: LOCATION_FOLDERS });
		s = await launch({ label: "selftest", files: seed });
	});

	afterAll(async () => {
		await s?.close();
	});

	const hooks = installCheckHooks(() => s);

	const precondition = () => s.cdp.evaluate<HashiPrecondition>(hashiPreconditionSnippet());

	it("loads Hashi from the temp vault, which holds nothing but the seeded files", async () => {
		const tmp = await realpath(tmpdir());
		expect(s.vaultDir.startsWith(tmp + path.sep), `temp vault ${s.vaultDir} under ${tmp}`).toBe(true);

		const pre = await precondition();
		expect(pre.loaded).toBe(true);
		expect(path.resolve(pre.vaultPath ?? "")).toBe(s.vaultDir);
		expect(await s.cdp.evaluate<string>(`app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].manifest.dir`)).toBe(`.obsidian/plugins/${PLUGIN_ID}`);

		const notes = await s.cdp.evaluate<string[]>(`app.vault.getFiles().map((f) => f.path).sort()`);
		const seeded = Object.keys(seed)
			.filter((p) => !p.startsWith(".obsidian/"))
			.sort();
		expect(notes).toEqual(seeded);
	});

	it("runs on a temp profile listing only the temp vault, not the owner's profile", async () => {
		const tmp = await realpath(tmpdir());
		const ownerProfile = obsidianProfileDir(homedir(), process.platform);
		expect(s.profileDir.startsWith(tmp + path.sep), `temp profile ${s.profileDir} under ${tmp}`).toBe(true);
		expect(path.resolve(s.profileDir)).not.toBe(path.resolve(ownerProfile));

		const profile = JSON.parse(await readFile(path.join(s.profileDir, "obsidian.json"), "utf8")) as { vaults?: Record<string, { path?: string }> };
		const vaults = Object.values(profile.vaults ?? {}).map((v) => path.resolve(v.path ?? ""));
		expect(vaults).toEqual([s.vaultDir]);
	});

	// The Docker dial is Node `http` on a socket — invisible to CDP — so the precondition is asserted (SDD Gotchas).
	it("makes no Docker contact: no remembered instance and the Tomo connection still idle", async () => {
		const pre = await precondition();
		expect(pre.hasSettings).toBe(true);
		expect(pre.chosenInstanceName).toBeNull();
		expect(pre.connection).toBe("disconnected");
		expect(pre.connectionReason, "a reason means an attach was tried and failed").toBeNull();
		const data = await s.driver.pluginData<{ chosenInstanceName?: unknown; ideBridgePort?: unknown }>();
		expect(data?.chosenInstanceName ?? null).toBeNull();
		expect(data?.ideBridgePort).toBe(bridgePort);
	});

	it("writes nothing outside its temp dirs and the run output", async () => {
		const written = await filesWrittenSince(REPO_ROOT, startedAt, WRITE_SCAN_EXCLUDES);
		expect(written, "files in the repo modified during the run (an editor or another session writing here also shows up — rerun then)").toEqual([]);
	});

	it("captures an in-page console error and attributes it to its window", async () => {
		const marker = `[selftest] deliberate console error ${Date.now()}`;
		const mark = s.console.mark();
		await s.cdp.evaluate(`console.error(${JSON.stringify(marker)}), true`);
		await s.console.collect();
		const caught = unexpectedEntries(s.console.since(mark)).filter((e) => e.text.includes(marker));
		expect(caught.length, "the deliberate entry is captured as a failing kind").toBeGreaterThan(0);
		expect(caught.every((e) => e.window === "main")).toBe(true);
		expect(caught.map((e) => e.kind)).toContain("error");
		// Proven; re-mark so the per-check hook does not fail this check on the deliberate entry.
		hooks.start();
	});

	it("logs the discovery probe (ADR-11) to run.log", async () => {
		const d = s.driver;
		const results: DiscoveryResults = {};
		const probeMark = s.console.mark();

		results["settings-window"] = await runProbe(async () => {
			const state = await d.openSettings();
			return { mode: state.mode, via: state.via, mainDocument: state.mainDocument };
		});
		results["search-classes"] = await runProbe(async () => {
			const hits = await d.search("bridge");
			await d.eval(setSearchQuerySnippet(""));
			// Clearing re-renders the tab; the "bridge" results do not show the input the next probe types into.
			const input = rowPartPointSnippet("Container component", { kind: "input" });
			const restored = await d
				.until(() => d.eval<ActionPoint | null>(input), (p) => p !== null, "the Container component input after clearing the search", 5_000)
				.then(() => true)
				.catch(() => false);
			return { via: hits.via, hits: hits.hits.length, restored };
		});
		results["control-commit"] = await runProbe(async () => {
			const tried: string[] = [];
			// "none" first: a control that saves while typing would otherwise read as a Tab commit.
			for (const commit of ["none", "tab", "enter"] as const) {
				const event = commit === "none" ? "input" : commit;
				const value = `selftest-${event}`;
				await d.type("Container component", value, commit);
				const saved = await d
					.until(() => d.pluginData<{ containerComponent?: string }>(), (data) => data?.containerComponent === value, `containerComponent saved on ${event}`, 3_000)
					.then(() => true)
					.catch(() => false);
				if (saved) return { event, tried };
				tried.push(`${event}: not saved within 3 s`);
			}
			return { event: null, tried };
		});
		results["inline-error"] = await runProbe(async () => {
			// The seed runs the bridge, which locks Port ("Locked while the bridge is running."): stop it first, else the typing lands nowhere.
			const lockedWhileRunning = (await d.row("Port"))?.control.disabled ?? null;
			await d.setToggle("Enable", false);
			// setToggle returns once the toggle flipped; Port unlocks only after Hashi saved, awaited the bridge's
			// stop and re-rendered (SettingsTab.afterWrite). On a timeout, the last read says still locked or gone (null).
			const port = await d
				.untilRow("Port", (r) => !r.control.disabled, "Port to unlock after stopping the bridge", 5_000)
				.catch(() => d.row("Port"));
			const facts = { lockedWhileRunning, disabled: port?.control.disabled ?? null };
			if (port === null || port.control.disabled) return { via: null, invalid: false, ...facts, miss: "Port not unlocked within 5 s of turning Enable off" };
			await d.type("Port", "23026", "tab"); // Kado's port: rejected by validatePort
			const row = await d
				.untilRow("Port", (r) => r.error !== null || r.invalid, "an inline error on Port", 5_000)
				.catch(() => null);
			if (row === null) return { via: null, invalid: false, ...facts, miss: "no inline error within 5 s" };
			return { via: row.error?.via ?? null, invalid: row.invalid, ...facts };
		});
		results["suggestions"] = await runProbe(async () => {
			await d.type("Tomo inbox folder", "In", "none");
			const state = await d.until(() => d.eval<SuggestionsState | null>(suggestionsSnippet()), (v) => v !== null, "a folder suggest popup", 5_000);
			return state === null ? null : { via: state.via, items: state.items.length, mainDocument: state.mainDocument };
		});
		results["list-entries"] = await runProbe(async () => {
			const list = await d.list("Location folders");
			// 007 3.1/3.2: how 1.15 renders a headingless list's header (inferred: a nameless heading row holding the +).
			const outline = await d.eval<OutlineItem[]>(settingsOutlineSnippet());
			const listHeaders = outline.filter((i) => i.kind === "list-header").length;
			const emptyHeadings = outline.filter((i) => i.kind === "heading" && i.name === "").length;
			return list === null
				? null
				: { via: list.via, entriesVia: list.entriesVia, emptyVia: list.emptyVia, rawItems: list.rawItems, entries: list.entries.length, listHeaders, emptyHeadings };
		});
		results.drag = await runProbe(async () => {
			const outcome = await d.dragListEntry("Location folders", LOCATION_FOLDERS[1] ?? "", LOCATION_FOLDERS[0] ?? "");
			return { ok: outcome.ok, via: outcome.via, attempts: outcome.attempts, tried: outcome.tried };
		});
		results.notices = await runProbe(async () => {
			await d.clickButton("Auth token", "Regenerate");
			await d.untilModal("Regenerate token?");
			await d.clickModalButton("Confirm");
			// Raised after the async regeneration (rows.ts): wait for this notice — any older one would answer at once.
			const ours = (n: NoticeItem) => n.text.includes(REGENERATED_NOTICE);
			const state = await d.until(() => d.notices(), (n) => n.notices.some(ours), "the notice after regenerating the token", 5_000);
			return { via: state.via, count: state.notices.length, mainDocument: state.notices.find(ours)?.mainDocument ?? null };
		});
		results.sidebar = await runProbe(async () => {
			// 007 1.5/2.1/2.2/8.26: 1.15.0 matched sidebar entries by name that had no box (cause inferred).
			await d.openSettings();
			const general = await d.eval<NavItemProbe>(navItemProbeSnippet("General"));
			const hashi = await d.eval<NavItemProbe>(navItemProbeSnippet(HASHI_TAB_NAME));
			return { ...general, hashiMatches: hashi.matches, hashiSized: hashi.sized, hashiVia: hashi.via };
		});
		results.clipboard = await runProbe(async () => {
			const read = await d.readClipboard(); // only the way is logged — never the owner's clipboard text
			return { via: read.via, error: read.error ?? null };
		});
		results["executor-time-source"] = await runProbe(async () => {
			const probe = await s.cdp.evaluate<ExecutorClockProbe>(executorClockSnippet());
			return { source: probe.source, reason: probe.reason ?? null };
		});

		console.log(discoveryBlock(results));
		// Best-effort: a failed probe reads "unknown" in the block. Console errors the probes caused
		// (e.g. Hashi rejecting the Kado port) are logged as findings, then re-marked so they never fail the run.
		await s.console.collect();
		const raised = unexpectedEntries(s.console.since(probeMark));
		if (raised.length > 0) console.warn(`[obsidian-live] discovery probes raised ${raised.length} console entries:\n${formatConsole(raised)}`);
		hooks.start();
		expect(Object.keys(results).length).toBe(DISCOVERY_KEYS.length);
	}, 240_000);
});
