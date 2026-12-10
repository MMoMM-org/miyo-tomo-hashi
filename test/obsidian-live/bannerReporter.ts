/**
 * vitest reporter of the live Obsidian suite (spec 008 T1.1, PRD F2 AC1).
 *
 * Why this file exists: vitest skips globalSetup when it finds no test files, but
 * reporters' `onInit` runs before file discovery — so the skip reason or output
 * folder is printed on every `npm run test:obsidian`. Printing happens once per
 * process (see `announceLiveRun` in globalSetup.ts).
 */
import { announceLiveRun } from "./globalSetup";

export default class BannerReporter {
	onInit(): void {
		announceLiveRun();
	}
}
