// Reads the command line of obsidian-live.mjs.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import { parseArgs } from "node:util";
import { EXIT_WRONG_CALL, LiveError } from "./base.mjs";

const USAGE = `Usage: node scripts/obsidian-live.mjs <command>

  test [-- <vitest arguments>]    run the live tests
  open [--empty]                  open the plugin in a copy of the test vault,
                                  or in an empty vault
  shots [--only <name>[,<name>…]] make the documentation images, or only these`;

// --- The call ---------------------------------------------------------------

function wrongCall(reason) {
	return new LiveError(EXIT_WRONG_CALL, `${reason}\n\n${USAGE}`);
}

function parseOptions(args, options) {
	try {
		return parseArgs({ args, options, allowPositionals: false }).values;
	} catch (error) {
		throw wrongCall(error.message);
	}
}

/** Reads the command line: the command and its options, or a wrong call. */
export function parseCall([command, ...args]) {
	switch (command) {
		case "test": {
			const [separator, ...vitestArgs] = args;
			if (separator !== undefined && separator !== "--") {
				throw wrongCall(`Unexpected "${separator}": arguments for vitest go after "--".`);
			}
			return { command, vitestArgs };
		}
		case "open": {
			rejectSeparator(command, args);
			const { empty = false } = parseOptions(args, { empty: { type: "boolean" } });
			return { command, empty };
		}
		case "shots": {
			rejectSeparator(command, args);
			const { only } = parseOptions(args, { only: { type: "string", multiple: true } });
			const names = only?.flatMap((list) => list.split(",")).map((name) => name.trim());
			if (names?.includes("")) throw wrongCall("--only has an empty name.");
			return { command, only: names ?? null };
		}
		case undefined:
			throw wrongCall("No command given.");
		default:
			throw wrongCall(`Unknown command "${command}".`);
	}
}

function rejectSeparator(command, args) {
	if (args.includes("--")) throw wrongCall(`"${command}" takes no arguments after "--".`);
}
