// Reads and checks the list of documentation images.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import { existsSync, lstatSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { EXIT_WRONG_CALL, FAILED_FOLDER, LiveError, SHOT_LIST } from "./base.mjs";
import { isDirectory } from "./repo.mjs";

// Everything in it is checked before the build, also the shots not selected.

const LIST_KEYS = ["outDir", "vault", "data", "shots"];
const SHOT_KEYS = ["name", "region", "width", "height", "theme", "language", "scene"];

/** The largest window, and so the largest image, in CSS pixels. */
export const MAX_SIZE = 4000;

function wrongList(reason) {
	return new LiveError(EXIT_WRONG_CALL, `${SHOT_LIST}: ${reason}\nCorrect the list and run the command again.`);
}

/** A value of the list, for a message. */
export function shown(value) {
	if (typeof value === "string") return JSON.stringify(value);
	return typeof value === "object" && value !== null ? `an object or array (keys: ${Object.keys(value).join(", ") || "none"})` : String(value);
}

function isObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isText(value) {
	return typeof value === "string" && value.trim() !== "";
}

function rejectUnknownKeys(object, known, where) {
	const unknown = Object.keys(object).filter((key) => !known.includes(key));
	if (unknown.length > 0) {
		throw wrongList(`${where} has an unknown key: ${unknown.map(shown).join(", ")}. Known: ${known.join(", ")}.`);
	}
}

/** The absolute path of a folder the list names. It must be below the repo, also behind links. */
function folderInRepo(root, key, value) {
	if (!isText(value)) throw wrongList(`"${key}" is ${shown(value)}, but must be the path of a folder in the repo.`);
	const path = resolve(root, value);
	let real;
	try {
		// What is there already can be a link; the rest is created later.
		let existing = path;
		while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing);
		real = join(realpathSync(existing), relative(existing, path));
	} catch (error) {
		throw wrongList(`"${key}" is ${shown(value)}, which cannot be used as a folder: ${error.message}.`);
	}
	if (!real.startsWith(realpathSync(root) + sep)) throw wrongList(`"${key}" is ${shown(value)}, but must be a folder inside the repo.`);
	return path;
}

function isJson(value) {
	try {
		return isDeepStrictEqual(JSON.parse(JSON.stringify(value)), value);
	} catch {
		return false;
	}
}

function isRegion(region) {
	if (!isObject(region)) return ["settings", "dialog", "window"].includes(region);
	const [[kind, value] = [], ...others] = Object.entries(region);
	return ["section", "selector"].includes(kind) && isText(value) && others.length === 0;
}

function isLanguage(value) {
	try {
		return typeof value === "string" && /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})*$/.test(value) && Boolean(new Intl.Locale(value));
	} catch {
		return false;
	}
}

function isSize(value) {
	return Number.isInteger(value) && value >= 1 && value <= MAX_SIZE;
}

/** What each key of a shot must be, and what to say if it is not. */
const SHOT_RULES = {
	region: [isRegion, '"settings", "dialog", "window", { section: "<heading>" } or { selector: "<CSS selector>" }'],
	width: [isSize, `a whole number from 1 to ${MAX_SIZE}`],
	height: [isSize, `a whole number from 1 to ${MAX_SIZE}`],
	theme: [(theme) => ["light", "dark"].includes(theme), '"light" or "dark"'],
	language: [isLanguage, 'a language code such as "en", "de" or "pt-BR"'],
	scene: [(scene) => typeof scene === "function", "a function"],
};

/** Whether a name can be a file of its own and be given to --only. */
function isShotName(name) {
	return isText(name) && name === name.trim() && !/[/\\,\p{Cc}]|\.png$/iu.test(name);
}

/** The shot with its defaults, if everything in it is right. */
function checkShot(given, number) {
	if (!isObject(given)) throw wrongList(`shot ${number} is ${shown(given)}, but must be an object.`);
	if (!isShotName(given.name)) {
		throw wrongList(`shot ${number}: "name" is ${shown(given.name)}, but must be a file name without .png, without slashes and commas, and without spaces at its ends.`);
	}
	const where = `shot ${shown(given.name)}`;
	rejectUnknownKeys(given, SHOT_KEYS, where);
	const { name, region, width = 1100, height = 800, theme = "light", language = "en", scene } = given;
	const shot = { name, region, width, height, theme, language, scene };
	for (const [key, [isRight, allowed]] of Object.entries(SHOT_RULES)) {
		if (!isRight(shot[key])) throw wrongList(`${where}: "${key}" is ${shown(shot[key])}, but must be ${allowed}.`);
	}
	return shot;
}

/** The same for all names that are one file on macOS: in other case or Unicode form. */
export function fileKey(name) {
	// Upper case, since macOS also takes "ß" and "SS" for the same.
	return name.normalize("NFC").toUpperCase();
}

/** Refuses two shots of one file. */
function rejectSameFile(shots) {
	const names = new Map();
	for (const { name } of shots) {
		const file = fileKey(name);
		const other = names.get(file);
		if (other === name) throw wrongList(`Two shots have the name ${shown(name)}. Each needs its own.`);
		if (other !== undefined) {
			throw wrongList(`The shots ${shown(other)} and ${shown(name)} would write the same file on macOS. Give one of them another name.`);
		}
		names.set(file, name);
	}
}

/** The shots that --only names, in the order of the list; all of them without it. */
function selectShots(shots, only) {
	if (!only) return shots;
	const sameName = (a) => (b) => a.normalize("NFC") === b.normalize("NFC");
	const names = shots.map(({ name }) => name);
	const unknown = only.filter((name) => !names.some(sameName(name)));
	if (unknown.length > 0) {
		const known = names.length > 0 ? `It has: ${names.map(shown).join(", ")}` : "It is empty";
		throw new LiveError(
			EXIT_WRONG_CALL,
			`--only names what is not in ${SHOT_LIST}: ${unknown.map(shown).join(", ")}. ${known}.\nCorrect the name, or add the shot to the list.`,
		);
	}
	return shots.filter(({ name }) => only.some(sameName(name)));
}

/** What the file of the list exports. */
async function importShotList(root) {
	const file = join(root, SHOT_LIST);
	if (!existsSync(file)) {
		throw new LiveError(
			EXIT_WRONG_CALL,
			`There is no list of documentation images: ${file} is missing.
Create it and run the command again. A list with one image:

export default {
	shots: [{ name: "settings", region: "settings", scene: async ({ settings }) => { await settings(); } }],
};`,
		);
	}
	try {
		return await (await import(pathToFileURL(file).href)).default;
	} catch (error) {
		throw new LiveError(
			EXIT_WRONG_CALL,
			`Cannot load ${file}: ${error?.message ?? error}\n"node ${SHOT_LIST}" shows the place. Correct it and run the command again.`,
		);
	}
}

/**
 * The checked list of documentation images: `outDir` as an absolute path, `vault`
 * too or null if the list names none, `data` or null, the selected `shots`, and the
 * `names` of all.
 */
export async function readShotList(root, only) {
	const list = await importShotList(root);
	if (!isObject(list)) throw wrongList('it must have an "export default" with an object that holds the shots.');
	rejectUnknownKeys(list, LIST_KEYS, "the list");
	const { outDir = "assets", vault, data, shots } = list;

	const outPath = folderInRepo(root, "outDir", outDir);
	if (existsSync(outPath) && !isDirectory(outPath)) throw wrongList(`"outDir" is ${shown(outDir)}, which is not a folder.`);
	if (outPath === join(root, FAILED_FOLDER)) throw wrongList(`"outDir" is ${shown(outDir)}, where failed shots leave their pictures. Name another folder.`);
	const vaultPath = vault === undefined ? null : folderInRepo(root, "vault", vault);
	if (vaultPath && !isDirectory(vaultPath)) throw wrongList(`"vault" is ${shown(vault)}, but there is no such folder in the repo.`);
	if (data !== undefined && !(isObject(data) && isJson(data))) {
		throw wrongList(`"data" is ${shown(data)}, but must be an object of plain JSON values, as in the plugin's data.json.`);
	}
	if (!Array.isArray(shots)) throw wrongList(`"shots" is ${shown(shots)}, but must be an array.`);
	const checked = Array.from(shots, (shot, index) => checkShot(shot, index + 1));
	rejectSameFile(checked);
	return {
		outDir: outPath,
		vault: vaultPath,
		data: data ?? null,
		shots: selectShots(checked, only),
		names: checked.map(({ name }) => name),
	};
}
