/**
 * Whether a media block's condition holds in this view right now.
 *
 * `matchMedia` is absent altogether in jsdom, and a condition it cannot parse
 * throws in browsers that do have it. Either way the answer is "cannot prove it
 * applies", and the conservative direction is the honest one here: a rule this
 * walk skips costs a reader some knowledge, while a rule it wrongly includes
 * makes an auditor assert something about CSS that is not in effect.
 */
const mediaApplies = (rule: CSSMediaRule, view: Window): boolean => {
	try {
		return view.matchMedia(rule.media.mediaText).matches;
	} catch {
		return false;
	}
};

/**
 * Visits every style rule of every readable sheet, in cascade order, skipping
 * the blocks that do not apply here.
 *
 * One walk, shared, because there used to be two and they disagreed in opposite
 * directions. The typography reader discarded `@layer` — which is where
 * Tailwind v4 puts every rule, so `via` resolved to null across that entire
 * ecosystem and the audit reported CSS that already goes through `var()` as
 * hardcoded. The token index descended `@media` unconditionally, indexing
 * custom properties from blocks that are not in effect, so it could name a
 * token that resolves to nothing at this viewport. Both hand an agent a false
 * assertion; they were the same defect pointed two ways.
 *
 * A grouping rule is descended by the presence of `cssRules` rather than by rule
 * class, which is what carries `@layer`, `@supports` and `@container` for free —
 * and is also what keeps this working in jsdom, where `CSSSupportsRule` and
 * `CSSContainerRule` are not defined as globals at all and an `instanceof`
 * against a missing global throws for every rule, not just theirs. `@media` is
 * the exception because its condition is both cheap to evaluate and decisive.
 *
 * A `CSSStyleRule` is visited and never descended, even though it can carry
 * `cssRules` of its own, so **CSS nesting is invisible to `via` resolution**: a
 * value written inside a nested block resolves to null and gets reported as
 * hardcoded. Descending it is not the one-line change it looks like — a nested
 * selector serialises as `& .title`, which `matches()` refuses — so the gap is
 * recorded in `docs/follow-ups.md` rather than papered over here.
 *
 * A cross-origin sheet throws on `cssRules`. Skipping it degrades what the
 * callers know — fewer tokens, fewer rules — but never corrupts it, and a dev
 * overlay that took the page down over a font stylesheet would be worse.
 */
export const eachStyleRule = (
	root: Document,
	view: Window,
	visit: (rule: CSSStyleRule, order: number) => void,
): void => {
	let order = 0;

	const walk = (rules: CSSRuleList): void => {
		for (const rule of Array.from(rules)) {
			const current = order++;
			if (rule instanceof CSSStyleRule) visit(rule, current);
			else if (rule instanceof CSSMediaRule) {
				if (mediaApplies(rule, view)) walk(rule.cssRules);
			} else if ('cssRules' in rule) walk((rule as CSSGroupingRule).cssRules);
		}
	};

	for (const sheet of Array.from(root.styleSheets)) {
		try {
			walk(sheet.cssRules);
		} catch {
			// Cross-origin. Nothing to do but carry on with the sheets we can read.
		}
	}
};
