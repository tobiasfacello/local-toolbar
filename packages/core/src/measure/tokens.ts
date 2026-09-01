export interface TokenIndex {
	/** `--space-3` → `24px` */
	byName: Map<string, string>;
	/** `24px` → [`--space-3`, `--gap-md`] */
	byValue: Map<string, string[]>;
}

const normalise = (value: string): string => value.trim();

/**
 * Every custom property the page declares, indexed both ways.
 *
 * Reading the sheets rather than `getComputedStyle` is what makes the reverse
 * index possible: computed style answers "what is `--space-3` here", but only
 * the rules know that `--space-3` exists at all, which is the question behind
 * "is 24px a token".
 *
 * A cross-origin sheet throws on `cssRules`. Skipping it degrades the index —
 * fewer tokens known, so fewer values explained — but never corrupts it, and a
 * dev overlay that took the page down over a font stylesheet would be worse.
 */
export const readTokens = (root: Document = document): TokenIndex => {
	const byName = new Map<string, string>();

	const visit = (rules: CSSRuleList): void => {
		for (const rule of Array.from(rules)) {
			if (rule instanceof CSSStyleRule) {
				const { style } = rule;
				for (let index = 0; index < style.length; index += 1) {
					const property = style[index] as string;
					if (!property.startsWith('--')) continue;
					byName.set(property, normalise(style.getPropertyValue(property)));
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

	return { byName, byValue };
};

/** The first token carrying this value, or null when none does. */
export const tokenFor = (index: TokenIndex, value: string): string | null =>
	index.byValue.get(normalise(value))?.[0] ?? null;
