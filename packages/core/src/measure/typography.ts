import { eachStyleRule } from './style-rules.js';
import { tokenFor, type TokenIndex } from './tokens.js';

export interface TypographyValue {
	value: string;
	/** The token the CSS reached this value through, when it used `var()`. */
	via: string | null;
	/** A token holding this exact value that the CSS did not use. */
	matches: string | null;
}

export interface Typography {
	fontFamily: TypographyValue;
	fontSize: TypographyValue;
	fontWeight: TypographyValue;
	lineHeight: TypographyValue;
	letterSpacing: TypographyValue;
	/** The element's own text, for recognising it in a list. */
	sample: string;
}

const PROPERTIES = [
	'font-family',
	'font-size',
	'font-weight',
	'line-height',
	'letter-spacing',
] as const;

type Property = (typeof PROPERTIES)[number];

const MAX_SAMPLE = 40;

interface Candidate {
	/** The `var()` name this declaration reached its value through, or null for a literal. */
	name: string | null;
	specificity: number;
	order: number;
	important: boolean;
}

/** `::x`, plus the four one-colon spellings the originals still answer to. */
const PSEUDO_ELEMENT = /::[\w-]+|:(?:before|after|first-line|first-letter)\b/g;

/**
 * Counts the three specificity columns of a selector holding no functional
 * pseudo-class — `scoreOf` strips those out before calling this.
 *
 * A pseudo-element is counted where the spec puts it, the element column,
 * rather than as a class. The class column is floored at zero because the two
 * counts are independent regexes over the same string: `[title="::a ::b"]` is
 * one class and two apparent pseudo-elements, and a negative score never
 * cleared `specificityOf`'s sentinel, so the one selector that actually
 * matched was discarded in favour of one that did not.
 */
const columnsOf = (selector: string): number => {
	const ids = (selector.match(/#[\w-]+/g) ?? []).length;
	const pseudoElements = (selector.match(PSEUDO_ELEMENT) ?? []).length;
	const named = (selector.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+/g) ?? []).length;
	const elements = (selector.match(/(?:^|[ >+~])([a-zA-Z][\w-]*)/g) ?? []).length + pseudoElements;
	return ids * 10000 + Math.max(0, named - pseudoElements) * 100 + elements;
};

/** The pseudo-classes whose specificity is their arguments', not their own. */
const FUNCTIONAL = /:(is|where|not|has)\(/;

/**
 * Index of the `)` closing the `(` at `open`, or the end of the string when
 * there is none — a fragment cut out of a longer selector still has to score
 * something rather than throw.
 */
const closeOf = (selector: string, open: number): number => {
	let depth = 0;
	let quote = '';
	for (let index = open; index < selector.length; index += 1) {
		const character = selector[index];
		if (quote) {
			if (character === quote) quote = '';
		} else if (character === '"' || character === "'") quote = character;
		else if (character === '(') depth += 1;
		else if (character === ')') {
			depth -= 1;
			if (depth === 0) return index;
		}
	}
	return selector.length;
};

/**
 * Approximates one complex selector's specificity.
 *
 * Deliberately rough: it decides which of two rules named the token, and a
 * correct implementation would need a selector parser, which is a dependency
 * this file does not justify. What it may not do is invert the cascade on the
 * selectors mainstream frameworks actually ship, which is why the two shapes
 * that were doing so are handled exactly rather than approximately: a
 * pseudo-element counts in the element column, and a functional pseudo-class
 * takes its specificity from its arguments — `:where()` nothing at all, `:is()`,
 * `:not()` and `:has()` their most specific argument, recursively, since
 * `@tailwindcss/typography` nests one inside another. Counted as a class plus
 * the sum of its arguments, `.prose :where(p):not(:where([class~="not-prose"],
 * [class~="not-prose"] *))` scored 600 against a `.text-sm`'s 100 and won.
 *
 * What stays approximate is everything a parser would be needed for: an escaped
 * identifier, `:nth-child(2 of .a)`, and any `::name` or `,` inside a quoted
 * attribute value.
 */
const scoreOf = (selector: string): number => {
	const functional = FUNCTIONAL.exec(selector);
	if (!functional) return columnsOf(selector);
	const open = functional.index + functional[0].length - 1;
	const close = closeOf(selector, open);
	const argument =
		functional[1] === 'where'
			? 0
			: selectorList(selector.slice(open + 1, close)).reduce(
					(highest, one) => Math.max(highest, scoreOf(one)),
					0,
				);
	// The rest of the selector recursively, which is what picks up a second
	// functional pseudo-class in the same compound.
	return argument + scoreOf(selector.slice(0, functional.index) + selector.slice(close + 1));
};

/**
 * The selectors a list holds, split on the commas that separate them and no
 * others.
 *
 * A comma inside `:is()`, `:not()`, `:where()` or an attribute value belongs to
 * the selector around it. Splitting there leaves two fragments that parse as
 * nothing, match no element and score neither selector — a worse answer than
 * not splitting at all.
 */
const selectorList = (selectorText: string): string[] => {
	const selectors: string[] = [];
	let depth = 0;
	let quote = '';
	let start = 0;
	for (let index = 0; index < selectorText.length; index += 1) {
		const character = selectorText[index];
		if (quote) {
			if (character === quote) quote = '';
		} else if (character === '"' || character === "'") quote = character;
		else if (character === '(' || character === '[') depth += 1;
		else if (character === ')' || character === ']') depth -= 1;
		else if (character === ',' && depth === 0) {
			selectors.push(selectorText.slice(start, index).trim());
			start = index + 1;
		}
	}
	selectors.push(selectorText.slice(start).trim());
	return selectors;
};

const appliesTo = (element: Element, selector: string): boolean => {
	try {
		return element.matches(selector);
	} catch {
		// A selector this engine cannot parse says nothing about the others in the
		// list — jsdom throws on `::file-selector-button`, browsers do not.
		return false;
	}
};

/**
 * What this rule is worth against this element: the highest specificity among
 * the selectors in its list that actually match.
 *
 * Per selector, never summed across the commas. Tailwind's preflight declares
 * `button, input, select, optgroup, textarea, ::file-selector-button { font:
 * inherit }`, and summed that list scored 105 against `.text-sm`'s 100 — so a
 * literal `inherit` won the simulated cascade and the audit told every
 * correctly-sized `<button>` on a v4 page to replace `var(--text-sm)` with
 * `var(--text-sm)`. Matching is what makes one selector of a list the relevant
 * one: against a `<button>` that rule is worth 1.
 */
export const specificityOf = (selectorText: string, element: Element): number => {
	let matched = -1;
	let highest = 0;
	for (const selector of selectorList(selectorText)) {
		const score = scoreOf(selector);
		if (score > highest) highest = score;
		// Ordered so the cheap comparison rules out the selector match, which is
		// the expensive half, for every selector that could not win anyway.
		if (score > matched && appliesTo(element, selector)) matched = score;
	}
	// Nothing matched: a list of pseudo-elements, which match no element by
	// definition, or selectors this engine cannot parse. The highest of them is
	// still a per-selector answer, which is the half of this that was wrong.
	return matched >= 0 ? matched : highest;
};

const varNameIn = (value: string | null | undefined): string | null =>
	value ? (/var\(\s*(--[a-zA-Z0-9_-]+)/.exec(value)?.[1] ?? null) : null;

const beats = (next: Candidate, current: Candidate | undefined): boolean => {
	if (!current) return true;
	if (next.important !== current.important) return next.important;
	if (next.specificity !== current.specificity) return next.specificity > current.specificity;
	return next.order > current.order;
};

export interface FlatRule {
	rule: CSSStyleRule;
	order: number;
}

/**
 * Flattens every applicable style rule in the document, in cascade order.
 *
 * The walk itself is `eachStyleRule`, shared with the token index — including
 * the part that matters most on the target ecosystem: a rule inside `@layer`
 * counts, which is where Tailwind v4 puts all of them.
 *
 * That walk is the one expensive step `readTypography` needs. Reading a single
 * element calls this once and discards the result, which is fine; a caller
 * reading many elements in the same pass — an audit walking a whole page —
 * should call this once and pass the same result into every `readTypography`
 * call instead, or it repeats the full stylesheet walk per element.
 *
 * Deliberately returned to the caller rather than cached in here: the
 * caller's own variable is the scope, so the snapshot's lifetime is exactly
 * one pass and a stylesheet injected afterwards (dev-server HMR does this
 * constantly) is picked up by the next pass rather than hidden behind a
 * stale one.
 */
export const readStyleRules = (root: Document, view: Window): FlatRule[] => {
	const flat: FlatRule[] = [];
	eachStyleRule(root, view, (rule, order) => flat.push({ rule, order }));
	return flat;
};

/**
 * Which token each property reached its value through — or null when the
 * winning declaration was a literal.
 *
 * Ranks every declaration of the property, `var()`-referencing or literal:
 * a literal can still win the cascade (inline, or higher specificity), and
 * discarding it before ranking is how a lower-priority `var()` rule would
 * wrongly get credited. A literal winner also blocks inheritance exactly like
 * a `var()` one does, so the ancestor walk stops at the first ancestor that
 * declares the property at all, not the first that names a token.
 */
const varReferences = (element: Element, rules: FlatRule[]): Record<Property, string | null> => {
	const found = Object.fromEntries(PROPERTIES.map((property) => [property, null])) as Record<
		Property,
		string | null
	>;

	for (const property of PROPERTIES) {
		let node: Element | null = element;
		let resolved = false;

		while (node && !resolved) {
			let winner: Candidate | undefined;

			const inline = (node as HTMLElement).style?.getPropertyValue(property);
			if (inline) {
				winner = {
					name: varNameIn(inline),
					specificity: Number.MAX_SAFE_INTEGER,
					order: Number.MAX_SAFE_INTEGER,
					important: (node as HTMLElement).style.getPropertyPriority(property) === 'important',
				};
			}

			for (const { rule, order } of rules) {
				let matches = false;
				try {
					matches = node.matches(rule.selectorText);
				} catch {
					continue;
				}
				if (!matches) continue;
				const value = rule.style.getPropertyValue(property);
				if (!value) continue;
				const candidate: Candidate = {
					name: varNameIn(value),
					specificity: specificityOf(rule.selectorText, node),
					order,
					important: rule.style.getPropertyPriority(property) === 'important',
				};
				if (beats(candidate, winner)) winner = candidate;
			}

			// Any declaration — literal or `var()` — settles this property and
			// blocks the walk from crediting a farther ancestor.
			if (winner) {
				found[property] = winner.name;
				resolved = true;
			}
			node = node.parentElement;
		}
	}

	return found;
};

/** The element's own text, excluding what its children contribute. */
const ownText = (element: Element): string => {
	const text = Array.from(element.childNodes)
		.filter((node) => node.nodeType === Node.TEXT_NODE)
		.map((node) => node.nodeValue?.trim() ?? '')
		.filter(Boolean)
		.join(' ')
		.replace(/\s+/g, ' ');
	return text.length > MAX_SAMPLE ? `${text.slice(0, MAX_SAMPLE)}…` : text;
};

/**
 * `rules` defaults to a fresh `readStyleRules` call, correct for reading one
 * element on its own. A caller measuring many elements in the same pass
 * should call `readStyleRules` once beforehand and pass the same result in
 * every time, rather than pay for the stylesheet walk on each call.
 */
export const readTypography = (
	element: Element,
	index: TokenIndex,
	view: Window = window,
	rules: FlatRule[] = readStyleRules(element.ownerDocument, view),
): Typography => {
	const style = view.getComputedStyle(element);
	const references = varReferences(element, rules);

	const read = (property: Property): TypographyValue => {
		const value = style.getPropertyValue(property);
		const via = references[property];
		return {
			value,
			via,
			// Only worth naming when the CSS did not already reach it through a
			// token: that is the whole finding — the value exists in the system and
			// somebody typed it by hand anyway.
			matches: via === null ? tokenFor(index, value, property) : null,
		};
	};

	return {
		fontFamily: read('font-family'),
		fontSize: read('font-size'),
		fontWeight: read('font-weight'),
		lineHeight: read('line-height'),
		letterSpacing: read('letter-spacing'),
		sample: ownText(element),
	};
};
