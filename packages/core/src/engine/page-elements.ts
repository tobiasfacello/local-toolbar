/**
 * Every element in `root`, minus `excludeHost` and anything inside it.
 *
 * The fourth near-identical `querySelectorAll('*')`-excluding-host walk in
 * this codebase (after `diagnostics/layout.ts`, `diagnostics/typography-audit.ts`
 * and `bootstrap.ts`'s x-ray) is where a shared helper stops being premature
 * and starts being overdue — one walk to get right, not four to keep in sync
 * by hand whenever "how we exclude our own overlay" needs to change.
 */
export const pageElements = (root: ParentNode, excludeHost: Element): Element[] =>
	Array.from(root.querySelectorAll('*')).filter((element) => !excludeHost.contains(element));

/**
 * Tags whose text is source or metadata, never typography anybody reads.
 *
 * `<noscript>` is here because a JS-enabled browser parses its contents as plain
 * text, so its markup reads as an element's own text.
 */
const NON_TYPOGRAPHIC = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE']);

/**
 * Whether an element is laid out at all.
 *
 * `getBoundingClientRect`, the union of an element's client rects, rather than
 * `getClientRects().length`: it is the read the layout tool already makes, and the
 * union stays right for an inline element wrapped across several lines. A
 * `display: none` subtree — and everything inside it — measures zero by zero.
 *
 * Deliberately "nonzero", not the layout tool's own `MIN_SIZE`: a 2px-tall
 * divider is not something laid out to line up with its siblings, but its padding
 * is still a spacing decision somebody made.
 */
export const isRendered = (element: Element): boolean => {
	const rect = element.getBoundingClientRect();
	return rect.width > 0 || rect.height > 0;
};

/**
 * Whether an element's own text is typography somebody can actually see.
 *
 * Both tests are needed and neither implies the other. Geometry alone misses a
 * docs page that writes `script { display: block }` to show its own source: the
 * element renders, and its text is still JavaScript — a Next.js flight payload
 * (`self.__next_f.push([1,"…"])`) was being reported as `font-size 16px debería
 * ser var(--text-base)`, with a hundred characters of source standing in as the
 * finding's preview and its id. The tag list alone misses the other direction
 * entirely: a `display: none` subtree is ordinary prose whose type nobody can
 * see, and no list of tag names can describe it.
 */
export const rendersText = (element: Element): boolean =>
	!NON_TYPOGRAPHIC.has(element.tagName) && isRendered(element);
