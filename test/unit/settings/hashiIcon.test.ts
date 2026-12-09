/**
 * hashiIcon — verifies the 橋 sidebar icon is a self-contained, single-colour
 * vector glyph (no font dependency, no text node, no external reference) that
 * fits Obsidian's addIcon 0–100 viewBox, and that registration hands exactly
 * that id + SVG to addIcon (spec 007, PRD F2 AC1, SDD ADR-7).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { addIcon } from "obsidian";
import { HASHI_ICON_ID, HASHI_ICON_SVG, registerHashiIcon } from "../../../src/settings/hashiIcon";

function pathDataOf(svg: string): string[] {
	return [...svg.matchAll(/\sd="([^"]*)"/g)].map((match) => match[1] ?? "");
}

describe("hashiIcon", () => {
	beforeEach(() => {
		vi.mocked(addIcon).mockClear();
	});

	it("HASHI_ICON_ID is miyo-tomo-hashi", () => {
		expect(HASHI_ICON_ID).toBe("miyo-tomo-hashi");
	});

	it("HASHI_ICON_SVG is a non-empty path-only fragment", () => {
		const svg = HASHI_ICON_SVG.trim();
		expect(svg.length).toBeGreaterThan(0);
		const tags = [...svg.matchAll(/<\s*([a-zA-Z][\w:-]*)/g)].map((match) => match[1]);
		expect(tags.length).toBeGreaterThan(0);
		expect(new Set(tags)).toEqual(new Set(["path"]));
		expect(svg.startsWith("<path")).toBe(true);
		expect(svg.endsWith("/>")).toBe(true);
		const data = pathDataOf(svg);
		expect(data.length).toBe(tags.length);
		for (const d of data) expect(d.length).toBeGreaterThan(0);
	});

	it("HASHI_ICON_SVG uses currentColor and no hard-coded colour", () => {
		expect(HASHI_ICON_SVG).toContain('fill="currentColor"');
		const colourValues = [...HASHI_ICON_SVG.matchAll(/(?:fill|stroke|color)\s*[:=]\s*"?([^";\s>]+)/g)].map(
			(match) => match[1],
		);
		for (const value of colourValues) expect(["currentColor", "none"]).toContain(value);
		expect(HASHI_ICON_SVG).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
		expect(HASHI_ICON_SVG).not.toMatch(/style\s*=/);
	});

	it("HASHI_ICON_SVG path is unstroked so Obsidian's icon stroke cannot thicken the glyph", () => {
		expect(HASHI_ICON_SVG).toMatch(/^<path\b[^>]*\sstroke="none"/);
	});

	it("HASHI_ICON_SVG contains no text, script or external reference", () => {
		expect(HASHI_ICON_SVG).not.toMatch(/<\s*text/i);
		expect(HASHI_ICON_SVG).not.toMatch(/<\s*script/i);
		expect(HASHI_ICON_SVG).not.toMatch(/href|url\(|https?:|data:|javascript:/i);
		expect(HASHI_ICON_SVG).not.toMatch(/\son[a-z]+\s*=/i);
		expect(HASHI_ICON_SVG).not.toContain("橋");
	});

	it("HASHI_ICON_SVG coordinates stay inside the 0–100 viewBox", () => {
		// The path data is emitted with absolute commands only, so every
		// number is an absolute coordinate.
		for (const d of pathDataOf(HASHI_ICON_SVG)) {
			expect(d).not.toMatch(/[a-z]/);
			const numbers = (d.match(/-?\d*\.?\d+/g) ?? []).map(Number);
			expect(numbers.length).toBeGreaterThan(0);
			for (const n of numbers) {
				expect(n).toBeGreaterThanOrEqual(0);
				expect(n).toBeLessThanOrEqual(100);
			}
		}
	});

	it("registerHashiIcon calls add once with id and svg", () => {
		const add = vi.fn<(id: string, svg: string) => void>();
		registerHashiIcon(add);
		expect(add).toHaveBeenCalledTimes(1);
		expect(add).toHaveBeenCalledWith(HASHI_ICON_ID, HASHI_ICON_SVG);
	});

	it("registerHashiIcon defaults to obsidian addIcon", () => {
		registerHashiIcon();
		expect(addIcon).toHaveBeenCalledTimes(1);
		expect(addIcon).toHaveBeenCalledWith(HASHI_ICON_ID, HASHI_ICON_SVG);
	});
});
