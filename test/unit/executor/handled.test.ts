/**
 * Spec 009 T4.2 — the handled definition (contract §4, SDD "who counts as
 * handled"): applied, already done, dropped, or withheld because a dependency
 * was dropped. Withheld by a refused or failed dependency is not handled.
 */

import { describe, expect, it } from "vitest";

import {
	isHandled,
	isWithheldByDrop,
	unsatisfiedDependencies,
} from "../../../src/executor/handled.js";
import type { Action } from "../../../src/schema/types.js";

const FILE = "inbox/set_instructions.json";
const key = (id: string): string => `${FILE}::${id}`;

function move(id: string, flags: { applied?: boolean; dropped?: true } = {}): Action {
	return { action: "move_note", id, source: `in/${id}.md`, destination: `out/${id}.md`, title: id, ...flags };
}

function source(actions: Action[]): { fileId: string; instructionSet: { actions: readonly Action[] } } {
	return { fileId: FILE, instructionSet: { actions } };
}

describe("unsatisfiedDependencies", () => {
	const depMap = new Map([[key("I03"), [key("I01"), key("I02")]]]);

	it("lists every dependency whose end-state is absent, in declared order", () => {
		expect(unsatisfiedDependencies(key("I03"), depMap, new Set([key("I02"), key("I01")]))).toEqual([
			key("I01"),
			key("I02"),
		]);
	});

	it("is empty for an action without dependencies or with all of them satisfied", () => {
		expect(unsatisfiedDependencies(key("I09"), depMap, new Set([key("I01")]))).toEqual([]);
		expect(unsatisfiedDependencies(key("I03"), depMap, new Set())).toEqual([]);
	});
});

describe("isWithheldByDrop", () => {
	it("holds when every blocker is rooted in a dropped action", () => {
		expect(isWithheldByDrop([key("I01"), key("I02")], new Set([key("I01"), key("I02")]))).toBe(true);
	});

	it("does not hold when one blocker is refused, failed or dangling", () => {
		expect(isWithheldByDrop([key("I01"), key("I02")], new Set([key("I01")]))).toBe(false);
	});

	it("does not hold without a blocker", () => {
		expect(isWithheldByDrop([], new Set([key("I01")]))).toBe(false);
	});
});

describe("isHandled", () => {
	it("applied earlier, completed in this run, dropped and withheld-by-drop are handled", () => {
		const set = source([move("I01", { applied: true }), move("I02"), move("I03", { dropped: true }), move("I04")]);

		expect(isHandled(set, ["I02"], new Set([key("I03"), key("I04")]))).toBe(true);
	});

	it("one action that is none of those makes the set not handled", () => {
		const set = source([move("I01", { applied: true }), move("I02")]);

		expect(isHandled(set, [], new Set())).toBe(false);
		expect(isHandled(set, undefined, new Set())).toBe(false);
	});

	it("does not take a dropped-rooted key of another set", () => {
		const set = source([move("I01")]);

		expect(isHandled(set, [], new Set(["inbox/other_instructions.json::I01"]))).toBe(false);
	});
});
