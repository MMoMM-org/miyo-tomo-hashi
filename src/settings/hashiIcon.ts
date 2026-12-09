/**
 * hashiIcon — the 橋 (hashi, "bridge") glyph as Hashi's sidebar/settings icon.
 *
 * Why this file exists: Obsidian's declarative settings tab shows an icon next
 * to the plugin (spec 007, PRD F2, SDD ADR-7). A `<text>橋</text>` element would
 * depend on an installed CJK font and render differently per OS, so the glyph
 * ships as a self-contained vector outline registered via `addIcon`, filled
 * with `currentColor` so it follows the active theme.
 *
 * Attribution: the outline is the U+6A4B glyph (CID 22107) of Noto Sans JP
 * Regular, Version 2.004, "© 2014-2021 Adobe (http://www.adobe.com/).",
 * licensed under the SIL Open Font License 1.1 (OFL-1.1). Full notice and
 * licence text: THIRD_PARTY_NOTICES.md at the repo root.
 * Source: https://github.com/notofonts/noto-cjk —
 * Sans/SubsetOTF/JP/NotoSansJP-Regular.otf (licence: Sans/LICENSE).
 * The path sets stroke="none" because Obsidian's .svg-icon CSS strokes icons
 * with currentColor, which would thicken this filled glyph.
 *
 * How the path was produced (one-off, not part of the build): fontTools
 * RecordingPen through a TransformPen that scales the glyph's bounding box
 * uniformly into 4–96 of a 0–100 box, centres it, and flips y (font units are
 * y-up, SVG is y-down); coordinates rounded to one decimal, absolute
 * commands only. Rendered back via FreeType to verify the shape.
 */

import { addIcon } from "obsidian";

export const HASHI_ICON_ID = "miyo-tomo-hashi";

const HASHI_PATH_DATA = [
	"M56 38.2L74.5 38.2L74.5 46.7L56 46.7Z",
	"M70.9 27.3C72 29.4 73.5 31.3 75.1 33.3L55.8 33.3C57.4 31.3 58.7 29.4 59.8 27.3Z",
	"M83.7 6.4C73.6 8.8 54.6 10.2 39.4 10.7C40.2 12.1 41 14.4 41.1 15.8C46.4 15.7 52.3 15.5 58.1 15.1C57.5 17.1 56.6 19.3 55.6 21.4L37.6 21.4L37.6 27.3L52.1 27.3C48.1 33.2 42.4 38.7 34.6 42.9C36.2 43.8 38.2 46.1 39.2 47.8C43.2 45.4 46.6 42.9 49.7 40L49.7 51.5L81 51.5L81 39.8C84.4 43 87.9 45.6 91.4 47.5C92.4 45.8 94.4 43.4 96 42.1C89.3 39.1 82.4 33.5 77.8 27.3L93.7 27.3L93.7 21.4L62.9 21.4C63.7 19.1 64.5 16.9 65.2 14.6C73.8 13.8 81.9 12.8 88 11.4Z",
	"M38.8 56.1L38.8 95L45.6 95L45.6 61.9L85.2 61.9L85.2 87.2C85.2 88.3 84.9 88.6 83.6 88.7C82.4 88.8 78.3 88.8 73.7 88.7C74.7 90.5 75.7 93 76.1 94.9C82.2 94.9 86.2 94.8 88.8 93.8C91.4 92.6 92.1 90.8 92.1 87.3L92.1 56.1Z",
	"M52.9 67.2L52.9 89.8L58.4 89.8L58.4 85.4L78 85.4L78 67.2Z",
	"M58.4 72L72.3 72L72.3 80.6L58.4 80.6Z",
	"M19.2 5L19.2 26.2L6.1 26.2L6.1 33.1L18.5 33.1C15.7 46.4 9.9 61.8 4 70C5.2 71.7 6.9 74.5 7.7 76.4C12 70.1 16 60.1 19.2 49.6L19.2 94.9L25.8 94.9L25.8 48.9C28.6 53.8 32 59.9 33.2 63L37.2 57.6C35.6 55 28.3 43.9 25.8 40.6L25.8 33.1L36.7 33.1L36.7 26.2L25.8 26.2L25.8 5Z",
].join("");

/** Inner SVG for Obsidian's `0 0 100 100` icon viewBox. */
export const HASHI_ICON_SVG = `<path fill="currentColor" stroke="none" d="${HASHI_PATH_DATA}"/>`;

export function registerHashiIcon(add: (id: string, svg: string) => void = addIcon): void {
	add(HASHI_ICON_ID, HASHI_ICON_SVG);
}
