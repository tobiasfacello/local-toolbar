import { previewElement } from '../engine/preview.js';

/**
 * Ids React generates with `useId` (`:r0:`), and the ones component libraries
 * derive from them (`radix-:r3:`). They change on every mount, so anchoring to
 * one produces a selector that is broken by the time the page reloads.
 */
const isGeneratedId = (id: string): boolean => id.includes(':') || /^[0-9]/.test(id);

/**
 * An id that can go into a selector verbatim.
 *
 * Tested with a pattern rather than `CSS.escape` so the module works anywhere
 * the store does — `CSS` is a browser global that jsdom does not provide, and
 * an id needing escaping is rare enough that falling back to positional
 * matching costs nothing.
 */
const isUsableId = (id: string): boolean =>
	!isGeneratedId(id) && /^[A-Za-z_-][\w-]*$/.test(id);

/**
 * Position among siblings of the same tag, 1-based, as `:nth-of-type` counts.
 */
const typeIndex = (element: Element): number => {
	const parent = element.parentElement;
	if (!parent) return 1;
	let index = 1;
	for (const sibling of parent.children) {
		if (sibling === element) return index;
		if (sibling.tagName === element.tagName) index += 1;
	}
	return index;
};

/**
 * Identifies one element among its siblings.
 *
 * Classes are deliberately absent. Under CSS-in-JS or Tailwind's JIT they are
 * content hashes that change with the next build, so a selector built from them
 * anchors to nothing the moment the dev server restarts — which is precisely
 * when the comment still needs to be there.
 */
const segmentFor = (element: Element): string => {
	const tag = element.tagName.toLowerCase();
	const testId = element.getAttribute('data-testid');
	if (testId) {
		const quoted = testId.replace(/(["\\])/g, '\\$1');
		return `${tag}[data-testid="${quoted}"]`;
	}
	return `${tag}:nth-of-type(${typeIndex(element)})`;
};

/**
 * Builds a path that survives a reload.
 *
 * Walks up until it finds a usable id, which both shortens the selector and
 * pins it to something the author named on purpose. Without one it goes to
 * `body`, which always exists.
 */
export const buildSelector = (element: Element): string => {
	const segments: string[] = [];
	let current: Element | null = element;

	while (current && current !== document.body && current !== document.documentElement) {
		const id = current.getAttribute('id') ?? '';
		if (isUsableId(id)) {
			segments.unshift(`#${id}`);
			return segments.join(' > ');
		}
		segments.unshift(segmentFor(current));
		current = current.parentElement;
	}

	segments.unshift('body');
	return segments.join(' > ');
};

/**
 * How much two previews agree, from 0 to 1, by shared word.
 *
 * A cheap similarity is the right tool here: the question is not "is this the
 * same string" — attributes and text drift constantly during development — but
 * "is this plausibly the same element, or did the selector land on something
 * unrelated".
 */
export const previewSimilarity = (a: string, b: string): number => {
	if (a === b) return 1;
	const tokens = (value: string) => new Set(value.toLowerCase().match(/[a-z0-9-]+/g) ?? []);
	const left = tokens(a);
	const right = tokens(b);
	if (left.size === 0 && right.size === 0) return 1;
	let shared = 0;
	for (const token of left) if (right.has(token)) shared += 1;
	return shared / Math.max(left.size, right.size);
};

/** Below this, the selector is treated as having landed on a different element. */
export const SIMILARITY_THRESHOLD = 0.4;

/**
 * Finds the element a comment was left on, or reports that it is gone.
 *
 * A selector that matches is not enough. After a refactor the same path can
 * point at something entirely different, and re-anchoring to it would move the
 * comment onto unrelated markup without saying so. Comparing against the
 * preview captured at creation catches that case, and the caller draws the pin
 * as orphaned instead of confidently wrong.
 */
export const resolveAnchor = (
	selector: string,
	expectedPreview: string,
	root: ParentNode = document,
): Element | null => {
	let element: Element | null = null;
	try {
		element = root.querySelector(selector);
	} catch {
		// A selector saved by an older version can be invalid here. That is an
		// orphaned comment, not a crash.
		return null;
	}
	if (!element) return null;
	const similarity = previewSimilarity(previewElement(element), expectedPreview);
	return similarity >= SIMILARITY_THRESHOLD ? element : null;
};
