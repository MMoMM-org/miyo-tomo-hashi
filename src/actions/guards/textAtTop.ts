/**
 * textAtTop — whether a note holds ordinary text between its first two `---`
 * lines.
 *
 * Why it exists: `expected_body_sha256` hashes the note after its frontmatter.
 * When someone typed two `---` rules around a paragraph at the top of an inbox
 * note, that paragraph counts as frontmatter, the hash does not cover it, and a
 * `delete_source` would trash it with the source. Such a source is refused
 * (#257).
 *
 * The rule is Tomo's, and both sides must decide alike: this is a port of
 * `tomo/scripts/lib/text_at_top.py` 0.1.1, checked against Tomo's shared
 * vectors `test/fixtures/052-guard-vectors/text-at-top.json`. Whatever is not
 * recognisably a property counts as text: a source kept without need costs the
 * user one deletion by hand, a wrong guess the other way costs them the text.
 * The vectors whose names begin with `lost` or `kept without need` are known
 * limits of that rule, kept as they are.
 */

const BYTE_ORDER_MARK = "\uFEFF";
const FENCE = "---";
const BLANK = " \t\r";

// A Templater command may span lines. It stands for a value nobody typed yet,
// so it is no text of its own.
const COMMAND_RE = /<%[\s\S]*?%>|\{\{[^{}\n]*\}\}/g;
const FILLED = "\u0000"; // stands where a command stood

// `name:` and then a blank or the line end, as in YAML, or a placeholder
// (`tags:{{tags}}`). No name starts with a Markdown list, quote, table, link or
// emphasis mark; `10:30` and `https://…` have no blank behind the colon.
// `\p{Nd}` because Python's `\d` matches every decimal digit, not ASCII alone.
const PROPERTY_RE = /^(?![-+][ \t]|\p{Nd}+[.)][ \t]|[*>|!\[\]{}%@`])[^\n]+?:(?=[ \t\u0000]|$)([^\n]*)$/u;
const LIST_ITEM_RE = /^-(?=[ \t]|$)/;
const CLOSING_RE = /^[\]}][\]},]*$/;

/** `text` without the characters of `chars` at either end, as Python's `str.strip(chars)`. */
function strip(text: string, chars: string): string {
	let start = 0;
	let end = text.length;
	while (start < end && chars.includes(text[start]!)) start++;
	while (end > start && chars.includes(text[end - 1]!)) end--;
	return text.slice(start, end);
}

/**
 * The raw lines between the first two `---` lines, line ends as they are (a
 * CRLF line keeps its `\r`); none when the note opens with no fence or none
 * closes it. One leading U+FEFF is dropped. Fences are matched exactly, before
 * any stripping: `--- ` is text to Obsidian, not a fence. Tomo's
 * `guard_text.after_frontmatter`, seen from the other side.
 */
export function linesBetweenFences(content: string): string[] {
	const text = content.startsWith(BYTE_ORDER_MARK) ? content.slice(1) : content;
	const raw = text.split("\n");
	const lines = text.replace(/\r\n/g, "\n").split("\n");
	if (lines[0] !== FENCE) return [];
	const closing = lines.indexOf(FENCE, 1);
	return closing === -1 ? [] : raw.slice(1, closing);
}

/**
 * The text between the first two `---` lines as the Instruction Fixer shows it
 * and an Apply anyway accepts it: the lines joined with `\n`, one trailing
 * `\r` dropped per line.
 */
export function textAtTopOf(content: string): string {
	return linesBetweenFences(content)
		.map((line) => line.replace(/\r$/, ""))
		.join("\n");
}

/** Obsidian reads a JSON object as properties too. */
function isJsonObject(lines: readonly string[]): boolean {
	try {
		const parsed: unknown = JSON.parse(lines.join("\n"));
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
	} catch {
		return false;
	}
}

/** True when the part of `content` that counts as frontmatter holds something that is no property. */
export function hasTextAtTop(content: string): boolean {
	const lines = linesBetweenFences(content);
	if (isJsonObject(lines)) return false;

	let named = false;
	let takesList = false;
	let commented = false;
	for (const line of lines.join("\n").replace(COMMAND_RE, FILLED).split("\n")) {
		const text = strip(line, BLANK);
		if (strip(text, FILLED + BLANK) === "") continue;
		if (text.startsWith("#")) {
			commented = true;
			continue;
		}
		const found = PROPERTY_RE.exec(text);
		if (found !== null) {
			named = true;
			const value = strip(found[1] ?? "", BLANK);
			// A key inside a list item does not end the list.
			if (!BLANK.includes(line[0]!)) takesList = value === "" || value.startsWith("#");
		} else if (!named) {
			return true;
		} else if (!(BLANK.includes(line[0]!) || CLOSING_RE.test(text) || (takesList && LIST_ITEM_RE.test(text)))) {
			return true;
		}
	}
	// A comment belongs to the properties around it; alone it is a heading somebody wrote.
	return commented && !named;
}
