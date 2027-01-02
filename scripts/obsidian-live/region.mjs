// Finds the region of a documentation image. All of this but regionCode() runs in
// Obsidian's page.
//
// Delivered by mmomm-baseline as a whole file. Do not edit it in a repository; change the blueprint.

import { inCode } from "./base.mjs";

/** Keeps out of the image what moves or blinks, and what follows the mouse. */
function holdStill() {
	const id = "obsidian-live-still";
	if (!document.getElementById(id)) {
		const style = document.createElement("style");
		style.id = id;
		style.textContent = `
			*, ::before, ::after { transition: none !important; caret-color: transparent !important; pointer-events: none !important; scroll-behavior: auto !important; }
			.tooltip, .cm-cursorLayer { display: none !important; }`;
		document.head.append(style);
	}
	for (const animation of document.getAnimations()) {
		try {
			animation.finish();
		} catch {
			animation.cancel(); // It has no end.
		}
	}
	// Obsidian puts the focus there when the settings open, which no scene has asked for.
	const focused = document.activeElement;
	if (focused?.matches('.mod-settings input[type="search"]') && focused.value === "") focused.blur();
	for (const field of document.querySelectorAll("input, textarea, [contenteditable]")) field.spellcheck = false;
}

/**
 * What one can see of a page, for the next two functions. A box is { left, top, right,
 * bottom }, with Infinity where it has no end.
 */
function pageTools() {
	const NOTHING = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
	/** Whether a box shows nothing. A single pixel does not count: labels for screen readers have that size. */
	const isEmpty = ({ left, top, right, bottom }) => right <= left || bottom <= top || (right - left <= 1 && bottom - top <= 1);
	const overlap = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
	/** The box around both. */
	const join = (a, b) => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });
	/** Whether two boxes share more than an edge. */
	const meets = (a, b) => {
		const { left, top, right, bottom } = overlap(a, b);
		return right - left > 1 && bottom - top > 1;
	};
	/** Whether a box lies in the other one; half a pixel is left to rounding. */
	const isWithin = (box, other) => box.left >= other.left - 0.5 && box.top >= other.top - 0.5 && box.right <= other.right + 0.5 && box.bottom <= other.bottom + 0.5;

	const isElement = (node) => node.nodeType === Node.ELEMENT_NODE;
	/** A node and all that is in it, elements and texts, in the order of the page. */
	const nodesIn = (node) => [node, ...[...node.childNodes].flatMap(nodesIn)];
	/** How messages call a node; a text goes by the element it is in. */
	const nameOf = (node) => (isElement(node) ? [node.tagName.toLowerCase(), ...node.classList].join(".") : nameOf(node.parentElement));
	const rectOf = (node) => {
		let measured = node;
		if (!isElement(node)) {
			measured = document.createRange();
			measured.selectNode(node);
		}
		const { left, top, right, bottom } = measured.getBoundingClientRect();
		return { left, top, right, bottom };
	};

	/** Whether a node is placed outside the flow, so that its parent need not be what clips it. */
	const isFree = (node) => isElement(node) && ["absolute", "fixed"].includes(getComputedStyle(node).position);
	/** The elements that a node is placed in, from the inside out: what these clip, they clip of the node too. */
	function* holdersOf(node) {
		for (let each = node; each; ) {
			each = isFree(each) && "offsetParent" in each ? each.offsetParent : each.parentElement;
			if (each) yield each;
		}
	}
	/** The part of an element that shows its content, without an end where the element clips nothing. */
	const inside = (element) => {
		const { display, overflowX, overflowY } = getComputedStyle(element);
		// These never clip, whatever their overflow is.
		const canClip = !/^(contents|inline|table-(row|header|footer).*)$/.test(display);
		const { left, top, right, bottom } = rectOf(element);
		const [x, y] = [left + element.clientLeft, top + element.clientTop];
		const [clipsX, clipsY] = [overflowX, overflowY].map((overflow) => canClip && overflow !== "visible");
		return {
			left: clipsX ? x : -Infinity,
			top: clipsY ? y : -Infinity,
			// The sizes are rounded, and must not reach beyond the element.
			right: clipsX ? Math.min(right, x + element.clientWidth) : Infinity,
			bottom: clipsY ? Math.min(bottom, y + element.clientHeight) : Infinity,
		};
	};

	const isVisible = (node) => {
		if (isElement(node)) return node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
		// A text has a box even in a part that is closed, so the element around it has to
		// answer. One without a box of its own always says no: then it is the next one.
		let around = node.parentElement;
		while (getComputedStyle(around).display === "contents") around = around.parentElement;
		const isClosed = around.matches("details:not([open])") || getComputedStyle(around).contentVisibility === "hidden";
		return !isClosed && around.checkVisibility({ opacityProperty: true }) && getComputedStyle(node.parentElement).visibility === "visible";
	};
	/**
	 * The box of what one can see of a node itself, or null. Only what lies in `around`
	 * clips it here, since all further out can be scrolled or get larger. What cuts
	 * something off is added to `cutting`.
	 */
	const boxOf = (node, around, cutting = new Set()) => {
		let box = isVisible(node) ? rectOf(node) : NOTHING;
		for (const holder of holdersOf(node)) {
			if (isEmpty(box)) return null;
			const view = inside(holder);
			if (!holder.contains(around)) {
				if (!isWithin(box, view)) cutting.add(holder);
				box = overlap(box, view);
			} else if (Object.values(view).some(Number.isFinite)) {
				// Nobody can scroll to what lies before the start: labels for screen readers are put there.
				const isBefore = box.right <= view.left - holder.scrollLeft || box.bottom <= view.top - holder.scrollTop;
				return isBefore ? null : box;
			}
		}
		return isEmpty(box) ? null : box;
	};
	const isShown = (node) => nodesIn(node).some((each) => boxOf(each, node.parentElement));
	/** The box of a node, or the one around what it holds if it has none of its own. */
	const placeOf = (node) => {
		const boxesOf = (nodes) => nodes.map((each) => boxOf(each, node.parentElement)).filter(Boolean);
		return boxesOf([node])[0] ?? boxesOf(nodesIn(node)).reduce(join, NOTHING);
	};
	return { NOTHING, isEmpty, overlap, join, meets, isWithin, isElement, nodesIn, nameOf, isFree, holdersOf, inside, boxOf, isShown, placeOf };
}

/**
 * The plugin's page of the settings and its sections:
 *   page       the last one that one sees, since a sub page slides over the one before
 *   headings   the headings on it, null without a page
 *   titleOf    the element with the text of a heading
 *   textOf     that text, with single spaces
 *   sectionOf  the nodes from the row that a heading stands in to the row of the next
 *              heading that is not below it
 */
function settingsPage({ nodesIn, boxOf, isShown, placeOf }) {
	const page = [...document.querySelectorAll(".mod-settings .vertical-tab-content")].findLast((each) => boxOf(each, document.documentElement));
	// A heading is a row of the settings, also in a group, or plain HTML. A row
	// ranks between h2, often the title of the page, and h3.
	const ROW = ".setting-item-heading";
	const found = page && [...page.querySelectorAll(`${ROW}, h1, h2, h3, h4, h5, h6`)];
	const headings = found?.filter((each) => isShown(each) && !each.parentElement.closest(ROW)) ?? null;
	const rankOf = (heading) => (heading.matches(ROW) ? 2.5 : Number(heading.tagName[1]));
	const titleOf = (heading) => heading.querySelector(".setting-item-name") ?? heading;
	const textOf = (heading) => titleOf(heading).textContent.replace(/\s+/g, " ").trim();

	/** Whether a node stands beside a heading as an icon does: on its line, and with its middle not far from it. */
	const isBeside = (node, heading) => {
		const [a, b] = [placeOf(node), placeOf(heading)];
		return a.bottom > b.top && a.top < b.bottom && Math.abs(a.top + a.bottom - b.top - b.bottom) / 2 <= b.bottom - b.top;
	};
	const hasText = (node) => nodesIn(node).some((each) => /\p{L}/u.test(each.data ?? "") && isShown(each));
	/** The first node of the row that a heading stands in: before it is only what stands beside it and `canBefore` allows. */
	const rowStart = (heading, canBefore = () => true) => {
		let start = heading;
		for (;;) {
			const before = start.previousSibling;
			const isInRow = before && (!isShown(before) || (isBeside(before, heading) && !headings.some((each) => before.contains(each)) && canBefore(before)));
			if (isInRow) start = before;
			else if (before || start.parentElement === page) return start;
			else start = start.parentElement;
		}
	};
	const sectionOf = (heading) => {
		const next = headings.slice(headings.indexOf(heading) + 1).find((each) => rankOf(each) <= rankOf(heading));
		const onPage = nodesIn(page);
		const at = onPage.indexOf(heading);
		// Of what is around the heading only its row counts itself, such as a <summary> with its arrow.
		const { bottom } = placeOf(heading);
		const isRow = (around) => !nodesIn(around).some((each) => boxOf(each, around)?.top >= bottom);
		const row = onPage.slice(onPage.indexOf(rowStart(heading)), at).filter((each) => !each.contains(heading) || isRow(each));
		// A text beside the next heading stays here, since it can belong to this section.
		const rest = onPage.slice(at, next && onPage.indexOf(rowStart(next, (each) => !hasText(each))));
		// What holds both headings is part of neither section.
		return [...row, ...rest].filter((each) => !next || !each.contains(next));
	};
	return { page, headings, titleOf, textOf, sectionOf };
}

/**
 * Looks for the region of a shot in this window and scrolls to it:
 *   count     how many parts of the window it fits; all that follows needs one
 *   headings  the headings on the plugin's settings page, null without that page
 *   box       the region in whole pixels, rounded outwards: all that one can see of
 *             it, also where a part of it reaches beyond the box of its parent, and
 *             what lies over it, such as an open menu; for a section also a little of
 *             the free space above it
 *   missing   how much higher the window must be to show all of it
 *   hiding    the elements in it that one would have to scroll to see all of what is
 *             in them: name, pixels, and whether that counts against the image
 *   cut       the first element in it that is not completely visible, or null
 *   covered   for a section that reaches over another heading: that heading, and by
 *             which element; else null
 *   isWhole   whether nothing of this speaks against the image
 *   width, height  of the window
 * With `grow` a dialog around it gets the missing height, since Obsidian keeps
 * dialogs below a height of their own in every window.
 */
function findRegion(region, { grow = false }, tools, { page, headings, titleOf, textOf, sectionOf }) {
	const { NOTHING, isEmpty, overlap, join, meets, isWithin, isElement, nodesIn, nameOf, isFree, holdersOf, inside, boxOf, isShown, placeOf } = tools;
	const kind = typeof region === "string" ? region : Object.keys(region)[0];
	const all = (selector) => [...document.querySelectorAll(selector)].filter(isShown);
	/** Whether one can scroll what is in an element. The list in a menu follows the mouse, although its overflow is hidden. */
	const scrolls = (each, direction) => each.matches(".menu-scroll") || ["auto", "scroll"].includes(getComputedStyle(each)[`overflow${direction}`]);

	const find = {
		window: () => [document.documentElement],
		settings: () => all(".modal.mod-settings"),
		dialog: () => all(".modal:not(.mod-settings), .prompt"),
		selector: () => all(region.selector),
		section: () => (headings ?? []).filter((each) => textOf(each) === region.section.replace(/\s+/g, " ").trim()),
	};
	const found = find[kind]();
	const answer = { count: found.length, headings: headings?.map(textOf) ?? null, width: innerWidth, height: innerHeight };
	if (found.length !== 1) return answer;

	const [element] = found;
	let nodes = nodesIn(element);
	if (kind === "window") nodes = [element];
	if (kind === "section") nodes = sectionOf(element);
	let around = element.parentElement;
	while (around && ![nodes[0], nodes.at(-1)].every((each) => around.contains(each))) around = around.parentElement;
	const outer = [...holdersOf(element)].filter((each) => each.contains(around));

	// What stays at the edge while a page scrolls would lie over the region, as the title of a sub page does.
	for (const each of document.querySelectorAll("*")) {
		if (getComputedStyle(each).position !== "sticky") continue;
		const scroller = [...holdersOf(each)].find((holder) => !["visible", "clip"].includes(getComputedStyle(holder).overflowY));
		if (outer.includes(scroller)) for (const edge of ["top", "bottom"]) each.style.setProperty(edge, "auto", "important");
	}

	// A layer over the whole window has no size to go by, only what is in it. Such are the
	// background of a dialog and what catches the clicks beside an open list. An empty one
	// can be smaller: the place where messages appear.
	const screen = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
	/** Whether an element shows more than what is in it. */
	const showsItself = (node) => {
		// Others show something by nature, such as a picture or a button.
		if (!/^(div|ol|section|span|ul)$/i.test(node.tagName)) return true;
		const { backgroundColor, backgroundImage, borderWidth, boxShadow } = getComputedStyle(node);
		const isPlain = backgroundColor === "rgba(0, 0, 0, 0)" && backgroundImage === "none" && borderWidth === "0px" && boxShadow === "none";
		return !isPlain || ["::before", "::after"].some((part) => getComputedStyle(node, part).content !== "none");
	};
	const isEmptyLayer = (node) => !showsItself(node) && ![...node.childNodes].some(isShown);
	const isLayer = (node) => node !== element && isFree(node) && (isWithin(screen, node.getBoundingClientRect()) || isEmptyLayer(node));
	/** What one can see of these nodes, each with its box, and the elements that may hide a part of it. */
	const look = (list, holder) => {
		const cutting = new Set();
		const parts = list.map((node) => ({ node, box: boxOf(node, holder, cutting) })).filter(({ node, box }) => box && !isLayer(node));
		return { parts, elements: new Set([...parts.map(({ node }) => node).filter(isElement), ...cutting]) };
	};
	const boxAround = (parts) => parts.reduce((sum, { box }) => join(sum, box), NOTHING);
	const inSection = new Set(kind === "section" ? nodes : []);
	const besideSection = kind === "section" ? nodesIn(page).filter((each) => !inSection.has(each) && !each.contains(element) && !isLayer(each)) : [];
	/**
	 * The box around these parts. Above a section up to 12 pixels of free space belong to
	 * it, or its heading would touch the edge of the image: as far as the page goes, and
	 * never with a part of what stands there.
	 */
	const regionOf = (parts) => {
		const box = boxAround(parts);
		if (kind !== "section" || isEmpty(box)) return box;
		// What is further out does not count: the page can be scrolled up beyond its edge.
		const start = outer.map((each) => inside(each).top - each.scrollTop).find(Number.isFinite) ?? 0;
		const above = besideSection.map((each) => boxOf(each, page)).filter((each) => each && each.top < box.top && each.left < box.right && each.right > box.left);
		const end = Math.ceil(Math.max(start, ...above.map(({ bottom }) => bottom)));
		return { ...box, top: Math.min(box.top, Math.max(box.top - 12, end)) };
	};
	let { parts, elements } = look(nodes, around);
	for (const each of outer) {
		const view = inside(each);
		const { top, bottom } = regionOf(parts);
		if (!scrolls(each, "Y") || (top >= view.top && bottom <= view.bottom)) continue;
		each.scrollTop += Math.floor(top - view.top);
		({ parts, elements } = look(nodes, around));
	}
	const whole = regionOf(parts);
	const { left, top, right, bottom } = whole;
	const view = outer.map(inside).reduce(overlap, screen);

	// What the region itself hides. It counts if that is the main thing in it: the
	// page of the settings, or at least half of the region. What counted once goes on
	// counting, also when the region has grown and it has not. A smaller part stays as
	// the user sees it, and so does everything in an image of the window. An image of
	// the settings is about the plugin's page, not about the list of all pages beside it.
	const isBesidePage = (each) => kind === "settings" && page && !page.contains(each) && !each.contains(page);
	const hiding = [];
	const addHiding = (each, counts) => {
		const below = scrolls(each, "Y") ? each.scrollHeight - each.clientHeight : 0;
		const beside = scrolls(each, "X") ? each.scrollWidth - each.clientWidth : 0;
		if ((below <= 1 && beside <= 1) || (!counts && each.matches("input, textarea"))) return;
		if (counts) each.dataset.obsidianLiveCounts = "true";
		hiding.push({ name: nameOf(each), below, pixels: Math.max(below, beside), counts });
	};
	for (const each of elements) {
		const isHalf = each.clientWidth * each.clientHeight >= ((right - left) * (bottom - top)) / 2;
		if (!isBesidePage(each)) addHiding(each, isHalf || each.matches(".vertical-tab-content") || each.dataset.obsidianLiveCounts === "true");
	}

	// The sizes a page gives for scrolling are rounded: one pixel says nothing, and
	// without one more a fraction can stay hidden, and with it a scroll bar.
	const below = Math.max(0, ...hiding.filter(({ counts }) => counts).map((each) => each.below));
	const hidden = below > 1 ? below + 1 : 0;
	const outside = Math.max(0, view.top - top) + Math.max(0, bottom - view.bottom);
	const missing = Math.ceil(hidden + (outside > 0.5 ? outside : 0));
	const dialog = element.closest(".modal, .prompt");
	if (grow && dialog) {
		// One that is itself the region lacks only what it hides, not what reaches beyond it.
		const wanted = dialog.offsetHeight + (dialog === element ? hidden : missing);
		dialog.style.maxHeight = "none";
		dialog.style.height = `${wanted}px`;
	}

	// Menus, lists of suggestions, notices and further dialogs are not in the element they
	// belong to, but in the body beside all else. What of them lies on the region is a part
	// of the image, and so is what lies on that in turn, such as the next level of a menu.
	// The frames around them do not count, but what they hide is named, too: what scrolls is
	// often such a frame. `own` is what holds the region in the body; an image of the window
	// has none.
	const own = [...document.body.children].find((each) => each.contains(element));
	const others = [...document.body.children]
		.filter((each) => own && each !== own && !each.matches(".app-container, .titlebar"))
		.map((each) => look(nodesIn(each), document.body))
		.map(({ parts, elements }) => ({ elements, painted: parts.filter(({ node }) => !isElement(node) || showsItself(node)) }));
	/**
	 * Whether a node is painted above what holds the region, in the middle of this box. The
	 * browser only names elements: for a text the one it is in, and where the text reaches
	 * further than that, only if it is the uppermost there.
	 */
	const isOnTop = (node, box) => {
		const middle = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
		const there = [document.elementFromPoint(...middle), ...document.elementsFromPoint(...middle)];
		const [place, ownPlace] = [isElement(node) ? node : node.parentElement, own].map((each) => there.findIndex((one) => each.contains(one)));
		return place !== -1 && (ownPlace === -1 || place < ownPlace);
	};
	// The browser does not find what the pointer cannot reach, and holdStill() has kept it from everything.
	const reachable = document.createElement("style");
	reachable.textContent = "* { pointer-events: auto !important; }";
	document.head.append(reachable);
	const over = [];
	let image = whole;
	for (;;) {
		const next = others.find((each) => !over.includes(each) && each.painted.some(({ node, box }) => meets(image, box) && isOnTop(node, overlap(image, box))));
		if (!next) break;
		over.push(next);
		image = join(image, boxAround(next.painted));
		for (const each of next.elements) addHiding(each, false);
	}
	reachable.remove();
	const overParts = over.flatMap(({ painted }) => painted);

	const cut = isEmpty(whole) ? element : (parts.find(({ box }) => !isWithin(box, view)) ?? overParts.find(({ box }) => !isWithin(box, screen)))?.node;
	/** Whether the image covers more of a heading than the few pixels that its letters leave free. */
	const covers = (heading) => {
		const title = boxOf(titleOf(heading), document.documentElement);
		return title && meets(image, { ...title, top: title.top + 3, bottom: title.bottom - 3 });
	};
	const covered = kind === "section" ? headings.find((each) => !nodes.includes(each) && covers(each)) : undefined;
	// By what: the part that reaches the farthest in the direction of that heading.
	const isAbove = covered && headings.indexOf(covered) < headings.indexOf(element);
	const [farthest] = [...parts, ...overParts].sort((a, b) => (isAbove ? a.box.top - b.box.top : b.box.bottom - a.box.bottom));
	const [x, y] = [image.left, image.top].map((edge) => Math.max(0, Math.floor(edge)));
	return {
		...answer,
		missing,
		hiding,
		cut: cut ? nameOf(cut) : null,
		covered: covered ? { heading: textOf(covered), by: nameOf(farthest.node) } : null,
		isWhole: missing === 0 && !cut && !covered && !hiding.some(({ counts }) => counts),
		box: { x, y, width: Math.min(innerWidth, Math.ceil(image.right)) - x, height: Math.min(innerHeight, Math.ceil(image.bottom)) - y },
	};
}

/** Code for the page that holds it still and then looks for the region. */
export function regionCode(region, options = {}) {
	return `((tools) => {
		(${holdStill})();
		return (${findRegion})(${inCode(region)}, ${inCode(options)}, tools, (${settingsPage})(tools));
	})((${pageTools})())`;
}
