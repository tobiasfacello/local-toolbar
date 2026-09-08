import { eachStyleRule } from './style-rules.js';

export interface TokenIndex {
	/** `--space-3` → `24px`, exactly as the stylesheet wrote it. */
	byName: Map<string, string>;
	/**
	 * `24px` → [`--space-3`, `--gap-md`], keyed on the computed px a caller
	 * queries with *and* on the authored string — see `toPx`.
	 */
	byValue: Map<string, string[]>;
	/**
	 * `--space-3` → the raw CSS properties the page actually referenced it
	 * with, e.g. `{'padding', 'padding-left'}`. A token nobody's stylesheet
	 * rules named via `var()` has no entry here at all — see `tokenFor`.
	 */
	usedWith: Map<string, Set<string>>;
	/**
	 * The token the page multiplies to produce its spacing, when it does one —
	 * Tailwind v4's single `--spacing: 0.25rem` behind every
	 * `calc(var(--spacing) * 4)`. Null on a page that enumerates its scale step
	 * by step.
	 *
	 * A generative scale cannot be enumerated: there is no `--space-4` for 16px
	 * to match, so `byValue` answers nothing for values that are perfectly on
	 * scale. Naming the base is what lets `offScaleValues` say it cannot know,
	 * instead of reporting every correct padding on the page.
	 */
	spaceBase: string | null;
}

const normalise = (value: string): string => value.trim();

/** 1pt is 1/72in and CSS resolves an inch to 96px, so a point is 4/3 of one. */
const PT_TO_PX = 4 / 3;

/** The `rem` basis when there is no root element to ask. Every browser's default. */
const ROOT_FONT_SIZE = 16;

/** Enough decimals to keep `0.0625rem` exact, few enough to shed binary noise. */
const PRECISION = 10000;

/** One length, which is what a spacing or type token holds. */
const LENGTH = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|rem|pt)?$/;

/**
 * The same value in the unit every caller reads the index with, or null when
 * it is not a length this can resolve.
 *
 * Callers query what `getComputedStyle` returned, which is always px, so a
 * token indexed only under its authored `1rem` matches nothing at all — that
 * is every padding edge of every element on a Tailwind v4 or Bootstrap 5 page
 * reported as off-scale, and `readTypography`'s token match never firing once.
 *
 * `em` is deliberately absent. It resolves against the element's own font
 * size, and this index is one map for the whole document, with no element to
 * ask. Resolving it against the root instead would make the index *assert*
 * matches that are wrong for every element whose font size is not the root's,
 * and a wrong assertion is the failure this auditor exists to avoid — a
 * missed match is merely a miss. Percentages, `calc()`, colours and keywords
 * are absent for the same reason from the other direction: for those the
 * authored string is already what a caller will match against.
 */
const toPx = (value: string, rootFontSize: number): string | null => {
	const length = LENGTH.exec(value);
	if (!length) return null;
	const amount = Number.parseFloat(length[1]);
	const unit = length[2];
	// Unitless is a length at zero and a ratio everywhere else (`line-height:
	// 1.5`), and `1.5px` is a value nobody declared.
	if (!unit) return amount === 0 ? '0px' : null;
	const px = unit === 'rem' ? amount * rootFontSize : unit === 'pt' ? amount * PT_TO_PX : amount;
	return `${Math.round(px * PRECISION) / PRECISION}px`;
};

/** Every `var(--name)` reference in a declaration's value, not just the first. */
const VAR_REFERENCE = /var\(\s*(--[a-zA-Z0-9_-]+)/g;

/**
 * One declaration of a serialised block, property and value, as written.
 *
 * The value runs to the next `;`, which a string could legally contain
 * (`content: "a;b"`). A split there costs one bogus property name in a set
 * nothing will ever query, so it is not worth a parser.
 */
const DECLARATION = /([-\w]+)\s*:([^;]*)/g;

/**
 * A token being multiplied, in either operand order. Only ever tested against a
 * spacing property, where multiplication means one thing: the page generates
 * that scale rather than declaring its steps.
 */
const MULTIPLIED_TOKEN = /var\(\s*(--[\w-]+)\s*\)\s*\*|\*\s*var\(\s*(--[\w-]+)\s*\)/;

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
 * The same walk also answers whether the page multiplies a token into its
 * spacing rather than declaring each step — see `spaceBase`, which is read off
 * the very declarations this pass is already looking at.
 *
 * Which rules count is `eachStyleRule`'s decision, shared with the typography
 * reader: notably a `@media` block that does not apply here declares nothing
 * this index may claim, since a token that resolves to nothing at the current
 * viewport is worse than a token the index never heard of.
 */
export const readTokens = (root: Document = document, view: Window = window): TokenIndex => {
	const byName = new Map<string, string>();
	const usedWith = new Map<string, Set<string>>();
	let spaceBase: string | null = null;

	const recordUsage = (property: string, value: string): void => {
		if (propertyGroup(property) === 'space' && spaceBase === null) {
			const multiplied = MULTIPLIED_TOKEN.exec(value);
			if (multiplied) spaceBase = multiplied[1] ?? multiplied[2];
		}
		for (const match of value.matchAll(VAR_REFERENCE)) {
			const name = match[1];
			const properties = usedWith.get(name);
			if (properties) properties.add(property);
			else usedWith.set(name, new Set([property]));
		}
	};

	eachStyleRule(root, view, ({ style }) => {
		for (let index = 0; index < style.length; index += 1) {
			const property = style[index];
			const value = style.getPropertyValue(property);
			if (property.startsWith('--')) byName.set(property, normalise(value));
			else recordUsage(property, value);
		}

		// The enumerated longhands above cannot see a shorthand's `var()` at all:
		// Chrome answers `""` for `padding-top` while the sheet says
		// `padding: var(--space-3)`, because the value is still pending
		// substitution. `padding: var(--space-3)` is the ordinary way to spend a
		// spacing token, so without this the index recorded most tokens as used
		// with nothing — and an unused token answers any property, which is how a
		// `--radius-md` came to be recommended for a font size. The declaration
		// text is the only place the pairing survives.
		//
		// Still one pass over the sheets per scan, the property the callers
		// depend on: this reads a string the walk already has in hand, and adds
		// nothing per element.
		const block = style.cssText;
		if (block.includes('var(')) {
			for (const [, property, value] of block.matchAll(DECLARATION)) {
				// An assignment *to* a custom property is not usage of the token on
				// its right — same exclusion the enumerated path makes above.
				if (!property.startsWith('--')) recordUsage(property, value);
			}
		}
	});

	const byValue = new Map<string, string[]>();
	const record = (value: string, name: string): void => {
		const existing = byValue.get(value);
		if (existing) existing.push(name);
		else byValue.set(value, [name]);
	};

	const size = Number.parseFloat(view.getComputedStyle(root.documentElement).fontSize);
	const rootFontSize = Number.isFinite(size) ? size : ROOT_FONT_SIZE;
	for (const [name, value] of byName) {
		record(value, name);
		// Both forms, because the two directions of this index are read by
		// different callers: the auditors query computed px, while `byName` and
		// the inspect panel hand the author back what they wrote.
		const px = toPx(value, rootFontSize);
		if (px !== null && px !== value) record(px, name);
	}

	return { byName, byValue, usedWith, spaceBase };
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
