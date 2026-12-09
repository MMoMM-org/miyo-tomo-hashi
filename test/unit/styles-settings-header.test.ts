import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Spec 007 T3.3 — the settings header now renders inside a declarative
 * render row: HeaderSection fills the row's `settingEl` (a `.setting-item`
 * that the header callback tags `hashi-settings-header`), next to the hidden
 * `infoEl` and the empty `controlEl`. jsdom does not apply Obsidian's core
 * CSS, so this guards the rules themselves; the look stays a QA-vault check.
 * [ref: SDD/User Interface & UX; PRD/F1 AC1]
 */

const css = readFileSync(resolve(__dirname, "../../styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

interface CssRule {
	selectors: string[];
	body: string;
}

/** Top-level rules only; @media blocks are skipped as a whole. */
function topLevelRules(): CssRule[] {
	const rules: CssRule[] = [];
	let depth = 0;
	let start = 0;
	let head = "";
	for (let i = 0; i < css.length; i++) {
		const ch = css[i];
		if (ch === "{") {
			if (depth === 0) head = css.slice(start, i).trim();
			depth++;
			start = i + 1;
		} else if (ch === "}") {
			depth--;
			if (depth === 0) {
				if (!head.startsWith("@")) {
					rules.push({
						selectors: head.split(",").map((s) => s.trim().replace(/\s+/g, " ")),
						body: css.slice(start, i),
					});
				}
				start = i + 1;
			} else {
				start = i + 1;
			}
		}
	}
	return rules;
}

function ruleBody(selector: string): string | null {
	const rule = topLevelRules().find((r) => r.selectors.includes(selector));
	return rule?.body ?? null;
}

const HEADER_CONTENT_CLASS = /\.hashi-(?:header-[a-z-]+|plugin-name|tagline)\b/;

describe("settings header inside the declarative render row", () => {
	it("header row hides its info area", () => {
		const body = ruleBody(".hashi-settings-header > .setting-item-info");
		expect(body).not.toBeNull();
		expect(body).toMatch(/display\s*:\s*none\s*;/);
	});

	it("header row collapses its empty control area", () => {
		const body = ruleBody(".hashi-settings-header > .setting-item-control");
		expect(body).not.toBeNull();
		expect(body).toMatch(/display\s*:\s*none\s*;/);
	});

	it("header row keeps flex layout and a 72px hanko", () => {
		const row = ruleBody(".hashi-settings-header");
		expect(row).not.toBeNull();
		expect(row).toMatch(/display\s*:\s*flex\s*;/);
		expect(row).toMatch(/align-items\s*:\s*center\s*;/);

		const hanko = ruleBody(".hashi-settings-header .hashi-header-hanko");
		expect(hanko).not.toBeNull();
		expect(hanko).toMatch(/width\s*:\s*72px\s*;/);
		expect(hanko).toMatch(/height\s*:\s*72px\s*;/);
	});

	it("no .hashi-settings-connection rule remains", () => {
		expect(css).not.toMatch(/\.hashi-settings-connection\b/);
	});

	it("every hashi-header-* rule is scoped under .hashi-settings-header", () => {
		const headerSelectors = topLevelRules()
			.flatMap((r) => r.selectors)
			.filter((s) => HEADER_CONTENT_CLASS.test(s));
		expect(headerSelectors.length).toBeGreaterThan(0);
		for (const selector of headerSelectors) {
			expect(selector).toMatch(/^\.hashi-settings-header /);
		}
	});
});
