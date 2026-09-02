export interface TokenIndex {
	/** `--space-3` → `24px` */
	byName: Map<string, string>;
	/** `24px` → [`--space-3`, `--gap-md`] */
	byValue: Map<string, string[]>;
	/**
	 * `--space-3` → the raw CSS properties the page actually referenced it
	 * with, e.g. `{'padding', 'padding-left'}`. A token nobody's stylesheet
	 * rules named via `var()` has no entry here at all — see `tokenFor`.
	 */
	usedWith: Map<string, Set<string>>;
}

const normalise = (value: string): string => value.trim();

/** Every `var(--name)` reference in a declaration's value, not just the first. */
const VAR_REFERENCE = /var\(\s*(--[a-zA-Z0-9_-]+)/g;

/**
 * Every custom property the page declares, indexed both ways, plus which
 * ordinary properties actually reached a value through each one.
 *
 * Reading the sheets rather than `getComputedStyle` is what makes the reverse
 * index possible: computed style answers "what is `--space-3` here", but only
 * the rules know that `--space-3` exists at all, which is the question behind
 * "is 24px a token". The same walk answers a second question for free: which
 * property each `var(--space-3)` sat on. A declaration that assigns *to* a
 * custom property (`--card-padding: var(--space-3)`) does not count as usage
 * of `--space-3` — it names no real CSS property, and crediting it would let
 * one token's purpose leak into another's through a chain neither `tokenFor`
 * caller is asking about.
 *
 * A cross-origin sheet throws on `cssRules`. Skipping it degrades the index —
 * fewer tokens known, so fewer values explained — but never corrupts it, and a
 * dev overlay that took the page down over a font stylesheet would be worse.
 */
export const readTokens = (root: Document = document): TokenIndex => {
	const byName = new Map<string, string>();
	const usedWith = new Map<string, Set<string>>();

	const recordUsage = (property: string, value: string): void => {
		for (const match of value.matchAll(VAR_REFERENCE)) {
			const name = match[1];
			const properties = usedWith.get(name);
			if (properties) properties.add(property);
			else usedWith.set(name, new Set([property]));
		}
	};

	const visit = (rules: CSSRuleList): void => {
		for (const rule of Array.from(rules)) {
			if (rule instanceof CSSStyleRule) {
				const { style } = rule;
				for (let index = 0; index < style.length; index += 1) {
					const property = style[index];
					const value = style.getPropertyValue(property);
					if (property.startsWith('--')) byName.set(property, normalise(value));
					else recordUsage(property, value);
				}
			} else if ('cssRules' in rule) {
				visit((rule as CSSGroupingRule).cssRules);
			}
		}
	};

	for (const sheet of Array.from(root.styleSheets)) {
		try {
			visit(sheet.cssRules);
		} catch {
			// Cross-origin. Nothing to do but carry on with the sheets we can read.
		}
	}

	const byValue = new Map<string, string[]>();
	for (const [name, value] of byName) {
		const existing = byValue.get(value);
		if (existing) existing.push(name);
		else byValue.set(value, [name]);
	}

	return { byName, byValue, usedWith };
};

/**
 * Collapses margin/padding/gap longhands onto one "space" pool, since a
 * design system keeps a single spacing scale regardless of which side of the
 * box a value names — a token used via `padding-left` should still answer a
 * `margin` question. Typography properties are left as themselves on
 * purpose: `font-size` and `line-height` are conventionally *separate*
 * scales (a type-scale token and a leading token can land on the same
 * number without meaning the same thing), and folding them into one group
 * would reopen the exact bug this module exists to close, one property pair
 * later.
 */
const propertyGroup = (property: string): string => {
	if (property === 'margin' || property.startsWith('margin-')) return 'space';
	if (property === 'padding' || property.startsWith('padding-')) return 'space';
	if (property === 'gap' || property === 'row-gap' || property === 'column-gap') return 'space';
	return property;
};

/**
 * The token carrying this value that the page's own usage says answers a
 * `property` question — e.g. a `--space-2` referenced only in `padding`
 * answers a `margin` question but refuses a `font-size` one, even though
 * both can equal `16px`. Without this, the reverse index can only ever
 * report "some token has this value", and an agent acting on that hands a
 * spacing token to a type property with full confidence.
 *
 * A token with a usage entry that *contradicts* `property` is refused
 * outright. One with no entry at all is a different case: nothing in a
 * readable stylesheet named it via `var()`, which is either genuine disuse
 * or usage this index cannot see (an inline `style` attribute, a value set
 * from script) — either way there is no evidence *against* it, so unlike a
 * contradicted token it stays eligible, as a fallback behind any token with
 * real matching evidence. Refusing it outright would be a regression: today
 * `tokenFor` matches by value alone, and the common case for the finding
 * this powers is precisely a token nobody has referenced yet ("18px is
 * hardcoded; `--text-lg` already covers it").
 */
export const tokenFor = (index: TokenIndex, value: string, property: string): string | null => {
	const candidates = index.byValue.get(normalise(value));
	if (!candidates) return null;
	const group = propertyGroup(property);
	let unconstrained: string | null = null;

	for (const name of candidates) {
		const usage = index.usedWith.get(name);
		if (!usage) {
			unconstrained ??= name;
			continue;
		}
		for (const used of usage) {
			if (propertyGroup(used) === group) return name;
		}
	}

	return unconstrained;
};
