// What a command needs from the machine and the repo: Obsidian, the manifest, the test
// vault, the build and the installed packages.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import {
	DEFAULT_OBSIDIAN,
	EXIT_FAILED,
	EXIT_NO_OBSIDIAN,
	EXIT_WRONG_CALL,
	LiveError,
	SHOT_LIST,
} from "./base.mjs";
import { run } from "./processes.mjs";

function isExecutableFile(path) {
	try {
		accessSync(path, constants.X_OK);
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

export function isDirectory(path) {
	return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/** The Obsidian to start: OBSIDIAN_APP, else the platform's default. */
export function findObsidian({ env, platform, isExecutable = isExecutableFile }) {
	const chosen = env.OBSIDIAN_APP;
	const path = chosen ? resolve(chosen) : DEFAULT_OBSIDIAN[platform];
	if (path && isExecutable(path)) return path;

	let reason = `there is no default place for it on ${platform}`;
	if (chosen) reason = `OBSIDIAN_APP is set to ${chosen}, which is not an executable file`;
	else if (path) reason = `OBSIDIAN_APP is not set, and there is none at ${path}`;
	throw new LiveError(
		EXIT_NO_OBSIDIAN,
		`No Obsidian found, nothing was run: ${reason}.
Install Obsidian, set OBSIDIAN_APP to its executable, or use a container session with the image variant "obsidian".`,
	);
}

/** The plugin's id and the oldest Obsidian it supports. */
export function readManifest(root) {
	const file = join(root, "manifest.json");
	let manifest;
	try {
		manifest = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		throw new LiveError(
			EXIT_FAILED,
			`Cannot read ${file}: ${error.message}\nRestore or repair the file.`,
		);
	}
	const { id, minAppVersion } = manifest ?? {};
	if (!id || !minAppVersion) {
		throw new LiveError(EXIT_FAILED, `${file} needs "id" and "minAppVersion".`);
	}
	return { id, minAppVersion };
}

/** The test vault: the only folder directly below test/ with an .obsidian folder. */
export function findVault(root) {
	const testDir = join(root, "test");
	const folders = isDirectory(testDir)
		? readdirSync(testDir).filter((name) => isDirectory(join(testDir, name))).sort()
		: [];
	const vaults = folders.filter((name) => isDirectory(join(testDir, name, ".obsidian")));
	if (vaults.length === 1) return join(testDir, vaults[0]);

	const list = (names) => names.map((name) => `test/${name}`).join(", ");
	throw new LiveError(
		EXIT_WRONG_CALL,
		vaults.length > 1
			? `More than one vault folder below test/: ${list(vaults)}. There must be exactly one.
For "shots", "vault" in ${SHOT_LIST} can name the one to use.`
			: `No vault folder: none of the folders below test/ has an .obsidian folder (found: ${list(folders) || "no folder"}).
Open a folder below test/ as a vault in Obsidian, so that it gets one. "open --empty" needs no vault folder.`,
	);
}

// --- The build and the packages ---------------------------------------------

/**
 * Runs the repo's own build. OBSIDIAN_LIVE_BUILD tells esbuild.config.mjs not
 * to copy the result into the repo's test vault, which may be open.
 */
export async function buildPlugin(root, env, stdio) {
	const { error, code, signal } = await run("npm", ["run", "build"], {
		cwd: root,
		env: { ...env, OBSIDIAN_LIVE_BUILD: "1" },
		stdio,
	});
	if (code === 0) return;

	let reason = `exit code ${code}`;
	let nextStep = "Fix the errors above and run the command again.";
	if (error) {
		reason = error.message;
		nextStep = "Check that npm is installed and on the PATH.";
	} else if (signal) {
		reason = `ended by ${signal}`;
		nextStep = "Run the command again.";
	}
	throw new LiveError(
		EXIT_FAILED,
		`The build failed (npm run build: ${reason}). Obsidian was not started.\n${nextStep}`,
	);
}

/** The file behind a package's command, from the repo's own node_modules. */
export function packageProgram(root, name) {
	const folder = join(root, "node_modules", name);
	try {
		const { bin } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
		const file = join(folder, typeof bin === "string" ? bin : bin[name]);
		if (existsSync(file)) return file;
	} catch {
		// Not installed, or not completely.
	}
	throw notInstalled(root, name);
}

export function notInstalled(root, name) {
	return new LiveError(
		EXIT_FAILED,
		`The package ${name} is not installed in ${root}. Obsidian was not started.\nRun "npm install" and then the command again.`,
	);
}

/**
 * The app as obsidian-e2e wants it named: on macOS the bundle, and by its bare
 * name if it is in one of the two folders where obsidian-e2e looks for the version
 * of a named app. It looks in /Applications first, so an app of the same name
 * there would be taken for the one in the home folder.
 */
export function obsidianAppName(obsidian, platform, isExecutable = isExecutableFile) {
	if (platform !== "darwin") return obsidian;
	const [, bundle, inside] = /^(.+\.app)(\/Contents\/MacOS\/[^/]+)$/.exec(obsidian) ?? [];
	if (!bundle) {
		throw new LiveError(
			EXIT_NO_OBSIDIAN,
			`OBSIDIAN_APP is ${obsidian}, nothing was run: on macOS it must be the executable inside an app, such as ${DEFAULT_OBSIDIAN.darwin}.`,
		);
	}
	const name = basename(bundle, ".app");
	const isFound = dirname(bundle) === "/Applications"
		|| (dirname(bundle) === join(userInfo().homedir, "Applications")
			&& !isExecutable(`/Applications/${name}.app${inside}`));
	return isFound ? name : bundle;
}

/**
 * Tells obsidian-e2e which Obsidian to start and which CLI to drive it with. As
 * flags, since on macOS it does not read OBSIDIAN_APP. The CLI never comes from
 * the PATH: "obsidian" there can be the app itself.
 */
export function obsidianFlags({ obsidian, env, platform, isExecutable = isExecutableFile }) {
	const app = obsidianAppName(obsidian, platform, isExecutable);
	const cli = env.OBSIDIAN_CLI ? resolve(env.OBSIDIAN_CLI) : join(dirname(obsidian), "obsidian-cli");
	if (!isExecutable(cli)) {
		throw new LiveError(
			EXIT_FAILED,
			`Obsidian's command line program is missing: ${cli} is not an executable file.\nUpdate Obsidian, or set OBSIDIAN_CLI to its obsidian-cli.`,
		);
	}
	return ["--obsidian-app", app, "--obsidian-bin", cli];
}
