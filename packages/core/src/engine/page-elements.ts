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
