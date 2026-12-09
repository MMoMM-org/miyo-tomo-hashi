import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Tomo working documents (suggestions, MOC proposal, instruction set, review
 * document, garden audit) carry `cssclasses: [miyo-tomo-doc]`. In them a
 * checked box means "accepted", so Obsidian's default strike-through on done
 * items reads as "rejected". Hashi ships the override so users need no
 * snippet. jsdom does not apply Obsidian's core CSS, so this guards the rule
 * itself; the rendering stays a QA-vault check.
 */

const css = readFileSync(resolve(__dirname, "../../styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function ruleBody(selector: string): string | null {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const match = new RegExp(`(?:^|})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
	return match?.[1] ?? null;
}

describe("miyo-tomo-doc checklist style", () => {
	it("turns off the strike-through and muted colour of done items inside .miyo-tomo-doc", () => {
		const body = ruleBody(".miyo-tomo-doc");
		expect(body).not.toBeNull();
		expect(body).toMatch(/--checklist-done-decoration\s*:\s*none\s*;/);
		expect(body).toMatch(/--checklist-done-color\s*:\s*var\(--text-normal\)\s*;/);
	});

	it("does not override the checklist variables outside .miyo-tomo-doc", () => {
		const unscoped = css
			.split("}")
			.filter((rule) => /--checklist-done-/.test(rule))
			.map((rule) => (rule.split("{")[0] ?? "").trim());
		expect(unscoped).toEqual([".miyo-tomo-doc"]);
	});
});
