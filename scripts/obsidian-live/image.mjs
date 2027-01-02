// Makes one documentation image: finds its region, checks the look, takes and replaces it.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import { copyFileSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { EXIT_FAILED, LiveError } from "./base.mjs";
import { regionCode } from "./region.mjs";
import { checkWindows, isMainWindow, playScene, runInScene } from "./scene.mjs";
import { MAX_SIZE, shown } from "./shot-list.mjs";

/** Pixels per CSS pixel in an image. */
export const IMAGE_SCALE = 2;

/**
 * Waits in a page for its next two frames. What was done last can show only then, such
 * as a sub page of the settings, which begins to slide in with the next frame.
 */
const NEXT_FRAMES = "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))";

/** Why a region that fits `count` parts of Obsidian cannot be shown, and what to do. */
function regionProblem(region, count, headings) {
	const needsSettings = region === "settings" || region.section !== undefined;
	if (needsSettings && !headings) return 'The settings are not open. Call "await settings()" in the scene, and do not close them.';
	if (region.section !== undefined) {
		const found = count === 0 ? "There is no heading" : `There are ${count} headings`;
		const next = count === 0 ? "Correct the heading in the list." : 'Use { selector: "…" } for this image, or give the headings different texts.';
		return `${found} ${shown(region.section)} on the plugin's settings page. Headings there: ${headings.map(shown).join(", ") || "none"}.\n${next}`;
	}
	if (region === "settings") return `The settings are open ${count} times. Open them only once in the scene.`;
	if (region === "dialog") {
		return `${count === 0 ? "No dialog is open" : `${count} dialogs are open`}, apart from the settings. There must be exactly one at the end of the scene.`;
	}
	return `The selector ${shown(region.selector)} matches ${count} visible elements, but must match exactly one. Correct it, or let the scene show the element.`;
}

/** The window with the region of the shot, and where it is there. */
async function locateRegion(window, { region }, { waitMs }) {
	const what = "Looking for the region " + JSON.stringify(region);
	const look = (target, options) => runInScene(window, `${NEXT_FRAMES}.then(() => ${regionCode(region, options)})`, waitMs, what, target);
	const windows = await window.list();
	const answers = [];
	for (const target of region === "window" ? windows.filter(isMainWindow) : windows) {
		answers.push({ target, look, ...(await look(target)) });
	}
	const count = answers.reduce((sum, answer) => sum + answer.count, 0);
	if (count !== 1) throw new LiveError(EXIT_FAILED, regionProblem(region, count, answers.find(({ headings }) => headings)?.headings));
	return answers.find((answer) => answer.count === 1);
}

/** Makes sure that all of the region is visible, in a higher window if need be. Returns where it is then. */
async function showWhole(window, { target, look }) {
	// Again, since the page can change after it was scrolled to the region.
	let now = await look(target);
	if (now.missing > 0) {
		const height = now.height + now.missing;
		if (height > MAX_SIZE) {
			throw new LiveError(
				EXIT_FAILED,
				`The region needs a window ${height} pixels high, but it can be at most ${MAX_SIZE}. The image would be cut off.\nShow a smaller part, such as { section: "<heading>" }.`,
			);
		}
		await look(target, { grow: true });
		await window.resize(target, { width: now.width, height });
		now = await look(target);
	}
	const hides = now.hiding.find(({ counts }) => counts);
	if (hides) {
		throw new LiveError(
			EXIT_FAILED,
			`${hides.name} still hides ${hides.pixels} px of its content, so the image would be cut off.\nLet the scene show less in it or remove the limit of its size, such as with run('document.querySelector("…").style.maxHeight = "none"'), or show another part.`,
		);
	}
	if (now.cut) {
		throw new LiveError(
			EXIT_FAILED,
			`The region is not completely visible in the window of ${now.width} × ${now.height} pixels: the image would cut off ${now.cut}.\nSet a larger "width" or "height" for the shot, or show another part.`,
		);
	}
	if (now.covered) {
		throw new LiveError(
			EXIT_FAILED,
			`${now.covered.by} reaches over the heading ${shown(now.covered.heading)}, so the image would show a part of another section.\nLet the scene close or hide it, or use { selector: "…" } for this image.`,
		);
	}
	return now;
}

/** What the captured window looks like: its theme, and its font if that is there. */
const LOOK = `(async () => {
	await document.fonts.load('16px "Inter"');
	await document.fonts.ready;
	const canvas = document.createElement("canvas").getContext("2d");
	const measure = (font) => { canvas.font = "16px " + font; return canvas.measureText("Hamburgefontsiv 0123 WMil").width; };
	return {
		themes: ["light", "dark"].filter((theme) => document.body.classList.contains("theme-" + theme)),
		font: getComputedStyle(document.body).fontFamily.split(",")[0].replace(/["']/g, "").trim(),
		// A missing font leaves the text to the next one in the list, whichever that is.
		isInstalled: ["monospace", "serif"].some((other) => measure('"Inter", ' + other) !== measure(other)),
	};
})()`;

/** Makes sure that the window has the theme of the shot and the font of all images. Returns what to note about it. */
async function checkLook(window, target, { theme }, { platform, limits }) {
	const { themes, font, isInstalled } = await runInScene(window, LOOK, limits.waitMs, "Asking for theme and font", target);
	if (themes.length !== 1 || themes[0] !== theme) {
		const actual = themes.length === 1 ? `in the ${themes[0]} theme, not in the ${theme} one` : "in no clear theme: it must be either light or dark";
		throw new LiveError(EXIT_FAILED, `The window is ${actual}.\nSet "theme" for the shot, and do not change the theme in its scene.`);
	}
	if (font === "Inter" && isInstalled) return [];
	const problem = font === "Inter" ? 'The font "Inter" is not installed' : `The font of the window is "${font}", but must be "Inter"`;
	// Images for the documentation are not made on macOS, see imageFolder().
	if (platform === "darwin") return [`${problem}. The image looks different from one made in a session.`];
	throw new LiveError(EXIT_FAILED, `${problem}.\nUse the image variant "obsidian", which has it, and do not change the font in the scene.`);
}

/**
 * Where the images go. On macOS that is not the folder of the documentation:
 * font and window frame differ there, so its images would change with the machine.
 */
function imageFolder({ root, platform, list }) {
	return platform === "darwin" ? join(root, ".obsidian-live") : list.outDir;
}

/** Puts the new image in the place of the old one, in one step. */
function replaceImage(image, file) {
	// Beside the old one, since a file can be renamed only within its file system.
	const temporary = join(dirname(file), `.obsidian-live-${process.pid}.png`);
	try {
		mkdirSync(dirname(file), { recursive: true });
		copyFileSync(image, temporary);
		renameSync(temporary, file);
	} catch (error) {
		rmSync(temporary, { force: true });
		throw new LiveError(EXIT_FAILED, `Cannot write ${file}: ${error.message}\nMake sure that it is a file you can replace and that the disk is not full.`);
	}
}

/**
 * Makes one image with an Obsidian that was started for it. The old one stays until
 * all checks have passed. What one should know about the image goes to the notes of
 * the `result`.
 */
export async function makeShot(window, shot, context) {
	const { limits, result } = context;
	window.inShot = true;
	await window.resize((await window.list()).find(isMainWindow), shot);
	await playScene(window, shot, context);
	await checkWindows(window, shot, limits);

	const place = await locateRegion(window, shot, limits);
	const { box, hiding } = await showWhole(window, place);
	// Again, since the scene may have left something behind that changes the page later.
	await checkWindows(window, shot, limits);
	result.notes.push(...hiding.map(({ name, pixels }) => `${name} scrolls, and ${pixels} px are not in the image.`));
	result.notes.push(...(await checkLook(window, place.target, shot, context)));
	const image = join(window.folder, "image.png");
	const { width, height } = await window.capture(place.target, image, `((now) => {
		if (!now.isWhole) throw new Error("the region is no longer completely visible. Let the scene wait until the page is done, with waitFor().");
		return now.box;
	})(${regionCode(shot.region)})`);
	const wanted = { width: box.width * IMAGE_SCALE, height: box.height * IMAGE_SCALE };
	if (width !== wanted.width || height !== wanted.height) {
		throw new LiveError(
			EXIT_FAILED,
			`The image has ${width} × ${height} pixels, but its region has ${wanted.width} × ${wanted.height}. The page still changed when the picture was taken.\nLet the scene wait until it is done, with waitFor().`,
		);
	}
	// It can have failed while this waited for the picture.
	if (result.state !== "not made") return;
	const file = join(imageFolder(context), `${shot.name}.png`);
	replaceImage(image, file);
	Object.assign(result, { state: "made", file });
}
