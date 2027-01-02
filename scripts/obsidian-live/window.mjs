// An Obsidian of our own for "open" and "shots": its vault, its start, its windows and
// its end.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import {
	copyFileSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from "node:fs";
import { cp } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { EXIT_FAILED, LiveError } from "./base.mjs";
import { caught, cleanUp, onSignalDo, report, SIGNALS, stopIfCaught, unblockOutput } from "./processes.mjs";
import { notInstalled, obsidianAppName } from "./repo.mjs";
import {
	createFolder,
	pluginIsLoaded,
	preparePage,
	seconds,
	temporaryFiles,
	waitForPage,
	withLastOutput,
} from "./start.mjs";

// "obsidian-e2e start" takes no launch arguments and offers no debugging port on
// macOS. The capture functions of the package do.

/** The parts of obsidian-e2e that start an Obsidian and talk to it. */
async function importPackage(root) {
	try {
		return { ...(await import("obsidian-e2e/runner")), ...(await import("obsidian-e2e/capture")) };
	} catch (error) {
		if (error.code === "ERR_MODULE_NOT_FOUND" && error.message.startsWith("Cannot find package 'obsidian-e2e'")) {
			throw notInstalled(root, "obsidian-e2e");
		}
		throw new LiveError(
			EXIT_FAILED,
			`Cannot load the package obsidian-e2e: ${error.message}\nObsidian was not started. Run "npm install" and then the command again.`,
		);
	}
}

/**
 * Makes sure that the plugin supports the Obsidian that will run. That is the
 * newest version Obsidian has downloaded, if it is newer than the installed app.
 * A new profile lacks that download, so it is returned, to be put there: this is
 * what "obsidian-e2e start" does, and the capture functions do not.
 */
async function findAppPackage(e2e, { obsidian, platform, plugin }) {
	const { appVersion, newestCachedAsar } = await e2e.resolveObsidianAppVersion({
		obsidianApp: obsidianAppName(obsidian, platform),
		platform,
	});
	if (!appVersion) {
		throw new LiveError(
			EXIT_FAILED,
			`Cannot tell the version of ${obsidian}. Obsidian was not started.\nInstall Obsidian in its usual place, or unset OBSIDIAN_APP.`,
		);
	}
	if (e2e.compareObsidianVersions(appVersion, plugin.minAppVersion) < 0) {
		throw new LiveError(
			EXIT_FAILED,
			`Obsidian ${appVersion} is too old: "${plugin.id}" needs ${plugin.minAppVersion} or later (minAppVersion). Obsidian was not started.\nUpdate Obsidian and run the command again.`,
		);
	}
	return newestCachedAsar;
}

/**
 * Lays down a vault with the built plugin in `folder`: a copy of the vault
 * `source`, or an empty one. What stays behind: the settings (.obsidian), since
 * the start must not depend on them; .git, whose file or folder ties the copy to
 * the repo; .trash; and every link, since a change through one would reach the
 * original. `settings` are the files to write into .obsidian, by their path there.
 */
async function createVault(folder, { source, root, plugin, settings = {} }) {
	const vault = join(folder, "vault", source ? basename(source) : "Empty vault");
	for (const name of ["main.js", "manifest.json"]) {
		if (existsSync(join(root, "build", name))) continue;
		throw new LiveError(
			EXIT_FAILED,
			`The build did not make build/${name}. Obsidian was not started.\nCheck that esbuild.config.mjs writes it to build/, and run the command again.`,
		);
	}
	const links = [];
	if (source) {
		try {
			const from = realpathSync(source);
			await cp(from, vault, {
				recursive: true,
				filter: (path) => {
					stopIfCaught();
					if ([".obsidian", ".git", ".trash"].includes(basename(path))) return false;
					const entry = lstatSync(path);
					if (entry.isSymbolicLink()) links.push(relative(from, path));
					return entry.isFile() || entry.isDirectory();
				},
			});
		} catch (error) {
			stopIfCaught();
			throw new LiveError(
				EXIT_FAILED,
				`Cannot copy ${relative(root, source)}: ${error.message}. Obsidian was not started.\nCheck that you can read everything in it and that the disk is not full. "open --empty" needs no vault.`,
			);
		}
	}
	try {
		const pluginDir = join(vault, ".obsidian/plugins", plugin.id);
		mkdirSync(pluginDir, { recursive: true });
		for (const name of ["main.js", "manifest.json", "styles.css"]) {
			const file = join(root, "build", name);
			if (existsSync(file)) copyFileSync(file, join(pluginDir, name));
		}
		for (const [name, content] of Object.entries({ "community-plugins.json": [plugin.id], ...settings })) {
			writeFileSync(join(vault, ".obsidian", name), JSON.stringify(content));
		}
	} catch (error) {
		throw new LiveError(EXIT_FAILED, `Cannot put the plugin into the throw-away vault: ${error.message}. Obsidian was not started.\nCheck that the files in build/ can be read and that the disk is not full, and run the command again.`);
	}
	if (links.length > 0) report(`Links are not copied into the throw-away vault: ${links.join(", ")}.`);
	return vault;
}

/**
 * Starts Obsidian with a profile in `folder` and returns at once:
 *   evaluate  asks the main window; the answer is text, also that of a failed
 *             question. Like all that follows it throws once it is over
 *   ask       runs code in the main window, or in the given one, and gives its
 *             value, or throws
 *   list      the open windows, as the debugging port lists them
 *   connect   connects to one of them, for obsidian-e2e; the caller closes that
 *   askIn     asks one of them, like evaluate
 *   resize    gives one of them this content size
 *   capture   takes a picture of a part of one of them and gives its size in pixels
 *   folder    the folder of this run, deleted at its end
 *   inShot    whether the start is over and a shot is made, for the messages
 *   over      AbortSignal: Obsidian or this run has ended, or the window is closed.
 *             Its reason is the exit code, 0 for a closed window
 *   ended     Obsidian's process is gone
 *   isReady   whether its page was ready once
 *   said      what obsidian-e2e says about the end
 *   hidden    whether its window is on a private display that nobody sees
 *   lacksPlugin  whether the plugin did not load in time
 */
async function startWindow(e2e, { folder, log, vault, env, platform, obsidian, appPackage, language, scale, limits }) {
	const options = {
		vaultPath: vault,
		root: dirname(log),
		// Obsidian takes a free port on 127.0.0.1 and logs which.
		cdpPort: 0,
		scale,
		obsidianApp: obsidian,
		platform,
		env: { ...env, LANGUAGE: language, ...temporaryFiles(folder) },
		extraArgs: [
			// macOS ignores LANGUAGE.
			...(platform === "darwin" ? ["-AppleLanguages", `(${language})`] : []),
			// Without it a window that is covered by another one is not painted, and gives no picture.
			...(scale ? ["--disable-backgrounding-occluded-windows"] : []),
		],
	};
	const profile = await e2e.prepareCaptureProfile(options);
	await e2e.reconcileSandboxAppAsar(profile.userDataPath, appPackage);
	const command = e2e.captureLaunchCommand(options, profile);
	// Without a wish the screen's own scale is right, not the one for images.
	const args = command.args.filter((arg) => scale || !arg.startsWith("--force-device-scale-factor="));

	const over = new AbortController();
	const said = [];
	let nextStep = 'Run the command again. If it ends the same way, try "npm run live:test": it starts Obsidian in another way.';
	stopIfCaught();
	onSignalDo(() => over.abort());
	const listeners = SIGNALS.map((signal) => [signal, process.listeners(signal)]);
	const ended = e2e
		.runCaptureInstance(
			{
				...command,
				// Only a shell in between can send the output to a file.
				file: "/bin/sh",
				args: ["-c", 'log=$1; shift; exec "$@" >"$log" 2>&1', "sh", log, command.file, ...args],
			},
			(line) => said.push(line),
		)
		.catch((error) => {
			said.push(error.message);
			if (error.message.includes("OBSIDIAN_E2E_ALLOW_GUI")) {
				nextStep = "There is no --allow-gui here: only the variable works.";
			}
			return EXIT_FAILED;
		})
		.then((code) => {
			unblockOutput(); // It can have ended before watchWindow() came to it.
			over.abort(code);
		});
	// obsidian-e2e now listens to the signals, to pass them on to Obsidian and its
	// helpers at the same time. The clean-up does that better.
	for (const [signal, known] of listeners) {
		for (const listener of process.listeners(signal)) {
			if (!known.includes(listener)) process.off(signal, listener);
		}
	}

	const stopIfOver = () => {
		stopIfCaught();
		if (!over.signal.aborted) return;
		const code = over.signal.reason;
		let reason = `Obsidian did not start, or ended before it was ready (exit code ${code}).`;
		if (code === 0) reason = `Obsidian was closed ${handle.inShot ? "while the shot was made" : "before the plugin was ready"}.`;
		else if (handle.inShot) reason = `Obsidian ended while the shot was made (exit code ${code}).`;
		const next = code === 0 || handle.inShot ? "Run the command again." : nextStep;
		throw new LiveError(EXIT_FAILED, [reason, ...said, next].join("\n"));
	};
	let port = null;
	const findPort = () => {
		const text = port === null && existsSync(log) ? readFileSync(log, "utf8") : "";
		port ??= /^DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//m.exec(text)?.[1] ?? null;
		if (port === null) throw new Error("no debugging port yet");
		return Number(port);
	};

	// Whether Obsidian still has a window: on macOS it runs on without one.
	let hadWindow = false;
	const listWindows = async () => {
		const list = await fetch(`http://127.0.0.1:${findPort()}/json`, { signal: AbortSignal.timeout(limits.askMs) });
		return (await list.json()).filter(({ type }) => type === "page");
	};
	let isRefused = false;
	const countWindows = async () => {
		try {
			const { length } = await listWindows();
			isRefused = false;
			return length;
		} catch (error) {
			isRefused = error.cause?.code === "ECONNREFUSED";
			return null; // No answer says nothing about the window.
		}
	};
	const watchWindow = async () => {
		let closedSince = null;
		// Obsidian gives up its port when it quits, but can hang after that.
		let refusedSince = null;
		while (!over.signal.aborted) {
			const windows = await countWindows();
			// obsidian-e2e starts Obsidian with it. Obsidian itself writes to its log.
			unblockOutput();
			if (windows > 0) hadWindow = true;
			closedSince = hadWindow && windows === 0 ? (closedSince ?? Date.now()) : null;
			if (closedSince !== null && Date.now() - closedSince >= limits.closedMs) over.abort(0);
			refusedSince = hadWindow && isRefused ? (refusedSince ?? Date.now()) : null;
			if (refusedSince !== null && Date.now() - refusedSince >= limits.refusedMs) over.abort(0);
			await sleep(200, null, { signal: over.signal }).catch(() => {});
		}
	};
	watchWindow();

	const withLimit = (ms) => AbortSignal.any([over.signal, AbortSignal.timeout(ms)]);
	let client = null;
	let isReady = false;
	const toAnswer = (error) => {
		if (error instanceof LiveError) throw error;
		return error.message;
	};
	/** For a step that failed: says which, unless the run is over, which says that itself. */
	const saying = (what) => (error) => {
		throw error instanceof LiveError ? error : new LiveError(EXIT_FAILED, `${what}: ${error.message}`);
	};
	/** The connections that keep the size of a page, by its id: see setPageSize(). */
	const sizedPages = new Map();
	over.signal.addEventListener("abort", () => sizedPages.forEach((own) => own.close().catch(() => {})));
	/** Uses a connection of its own, so that nobody else's error can end it. */
	const withConnection = async (connect, use) => {
		stopIfOver();
		let own = null;
		try {
			own = await connect();
			return await use(own);
		} catch (error) {
			// A connection is lost before it is known that the window was closed or Obsidian has ended.
			if (!(await countWindows())) await sleep(2 * limits.closedMs, null, { signal: over.signal }).catch(() => {});
			stopIfOver();
			throw error;
		} finally {
			if (![...sizedPages.values()].includes(own)) own?.close().catch(() => {});
		}
	};
	/**
	 * Gives a page its size whatever the size of its window, which macOS keeps within
	 * the screen. It lasts as long as the connection, so that stays open.
	 */
	const setPageSize = async (target, { width, height }) => {
		if (!sizedPages.has(target.id)) sizedPages.set(target.id, await handle.connect(target));
		const size = { width, height, deviceScaleFactor: scale, mobile: false };
		await sizedPages.get(target.id).call("Emulation.setDeviceMetricsOverride", size, { signal: withLimit(limits.askMs) });
	};
	const connectMain = () => e2e.connectCapture({ port: findPort(), timeoutMs: limits.askMs, signal: over.signal });
	const handle = {
		get isReady() {
			return isReady;
		},
		over: over.signal,
		ended,
		said,
		hidden: Boolean(command.xvfb),
		inShot: false,
		lacksPlugin: false,
		stopIfOver,
		evaluate: async (expression) => {
			stopIfOver();
			try {
				client ??= await connectMain();
				hadWindow = true;
				isReady = true; // connectCapture waits for that.
				return String(await e2e.evaluate(client, expression, withLimit(limits.askMs)));
			} catch (error) {
				// As between two pages; the next question gets a new connection.
				client?.close().catch(() => {});
				client = null;
				stopIfOver();
				return error.message;
			}
		},
		folder,
		ask: (expression, limitMs, target = null) =>
			withConnection(() => (target ? handle.connect(target) : connectMain()), (own) => e2e.evaluate(own, expression, withLimit(limitMs))),
		list: async () => {
			const end = Date.now() + limits.waitMs;
			for (;;) {
				stopIfOver();
				try {
					return await listWindows();
				} catch (error) {
					if (Date.now() > end) throw new LiveError(EXIT_FAILED, `Obsidian did not list its windows within ${seconds(limits.waitMs)}: ${error.message}\nRun the command again.`);
				}
				await sleep(100);
			}
		},
		// The package finds a window by its title, which is translated. Given a list
		// of one window it takes that, whatever its title.
		connect: (target) => e2e.connectCapture({
			port: findPort(),
			timeoutMs: limits.askMs,
			signal: over.signal,
			window: "",
			deps: { fetchJson: async () => [target] },
		}),
		askIn: (target, expression) =>
			withConnection(() => handle.connect(target), (own) => e2e.evaluate(own, expression, withLimit(limits.askMs))).then(String, toAnswer),
		resize: (target, { width, height }) =>
			withConnection(
				async () => {
					if (platform === "darwin") await setPageSize(target, { width, height });
					return handle.connect(target);
				},
				(own) => e2e.prepareCapture(own, { width, height, scale, timeoutMs: limits.waitMs, signal: over.signal }),
			).catch(saying(`Obsidian's window did not get the size ${width} × ${height}`)),
		// Without the package's "clean": that would also close a list of suggestions
		// that the scene has opened. holdStill() does what is needed of it.
		capture: (target, file, expression) =>
			withConnection(
				// Over any other connection the picture would have the size of the window.
				async () => sizedPages.get(target.id) ?? handle.connect(target),
				(own) => {
					const limit = withLimit(limits.waitMs);
					const isLate = new Promise((_, reject) => {
						limit.addEventListener("abort", () => reject(new Error(`no picture within ${seconds(limits.waitMs)}`)));
					});
					return Promise.race([isLate, e2e.captureScreenshot(own, file, { target: { kind: "rect", expression } })]);
				},
			).catch(saying("Obsidian gave no picture")),
	};
	return handle;
}

/**
 * Runs `use` with an Obsidian of its own that shows the plugin in a throw-away
 * vault, a copy of `vault` or an empty one, with these `settings` in it (see
 * createVault). Whatever happens, nothing of it is left afterwards. `onError` gets
 * the window and the error before that, if it came as far as starting Obsidian.
 */
export async function withObsidian(
	{ root, env, platform, obsidian, plugin, vault, settings, language = "en", scale },
	{ tempRoot, limits, onError },
	use,
) {
	const e2e = await importPackage(root);
	const appPackage = await findAppPackage(e2e, { obsidian, platform, plugin });
	// Its name is new for each run: it is how the processes are found.
	const folder = createFolder(tempRoot, "obsidian-live-");
	const log = join(folder, "profile/obsidian.log");
	let window = null;
	try {
		const copy = await createVault(folder, { source: vault, root, plugin, settings });
		window = await startWindow(e2e, { folder, log, vault: copy, env, platform, obsidian, appPackage, language, scale, limits });
		await preparePage(window.evaluate, {
			change: "await app.plugins.setEnable(true)",
			language,
			firstMs: limits.startMs,
			waitMs: limits.waitMs,
		});
		if ((await waitForPage(window.evaluate, pluginIsLoaded(plugin.id), limits.waitMs)) !== null) {
			window.lacksPlugin = true;
			throw new LiveError(
				EXIT_FAILED,
				`The plugin "${plugin.id}" did not load within ${seconds(limits.waitMs)}, so Obsidian was ended.\nThe live tests show why: npm run live:test`,
			);
		}
		return await use(window);
	} catch (error) {
		// Obsidian's output explains nothing about a window the user has closed.
		const wasClosed = window?.over.reason === 0;
		if (error instanceof LiveError && !caught && !wasClosed && existsSync(log)) {
			error.message = withLastOutput(error.message, readFileSync(log, "utf8"));
		}
		if (window) await onError?.(window, error);
		throw error;
	} finally {
		onSignalDo(null);
		// Until obsidian-e2e is through, it can still start an Obsidian for its display.
		let isOver = !window;
		window?.ended.then(() => (isOver = true));
		await cleanUp([folder], { graceMs: limits.graceMs, settleMs: 0, isReady: window?.isReady, isOver: () => isOver });
	}
}
