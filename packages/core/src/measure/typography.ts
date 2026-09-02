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

/**
 * Approximates selector specificity.
 *
 * Deliberately rough: it decides which of two rules named the token, and the
 * cases where an approximation loses are cases where both rules set the same
 * value anyway. A correct implementation would need a selector parser, which is
 * a dependency this file does not justify.
 */
const specificityOf = (selector: string): number => {
	const ids = (selector.match(/#[\w-]+/g) ?? []).length;
	const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+/g) ?? []).length;
	const elements = (selector.match(/(?:^|[ >+~])([a-zA-Z][\w-]*)/g) ?? []).length;
	return ids * 10000 + classes * 100 + elements;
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
 * jsdom does not define `CSSSupportsRule` as a global at all (unlike
 * `CSSMediaRule`), so a bare `instanceof CSSSupportsRule` throws a
 * ReferenceError there for every rule, not just `@supports` ones. Real
 * browsers always define the global, so this guard is a no-op in Chrome.
 */
const isSupportsRule = (rule: CSSRule): rule is CSSSupportsRule =>
	typeof CSSSupportsRule !== 'undefined' && rule instanceof CSSSupportsRule;

/**
 * Flattens every applicable style rule in the document, in cascade order.
 *
 * Walks every stylesheet and expands every `@media`/`@supports` block, which
 * is the one expensive step `readTypography` needs. Reading a single element
 * calls this once and discards the result, which is fine; a caller reading
 * many elements in the same pass — an audit walking a whole page — should
 * call this once and pass the same result into every `readTypography` call
 * instead, or it repeats the full stylesheet walk per element.
 *
 * Deliberately returned to the caller rather than cached in here: the
 * caller's own variable is the scope, so the snapshot's lifetime is exactly
 * one pass and a stylesheet injected afterwards (dev-server HMR does this
 * constantly) is picked up by the next pass rather than hidden behind a
 * stale one.
 */
export const readStyleRules = (root: Document, view: Window): FlatRule[] => {
	const flat: FlatRule[] = [];
	let order = 0;

	const visit = (rules: CSSRuleList, applies: boolean): void => {
		for (const rule of Array.from(rules)) {
			const current = order++;
			if (rule instanceof CSSMediaRule) {
				let matches = applies;
				try {
					matches = applies && view.matchMedia(rule.media.mediaText).matches;
				} catch {
					matches = false;
				}
				visit(rule.cssRules, matches);
			} else if (isSupportsRule(rule)) {
				visit(rule.cssRules, applies);
			} else if (rule instanceof CSSStyleRule && applies) {
				flat.push({ rule, order: current });
			}
		}
	};

	for (const sheet of Array.from(root.styleSheets)) {
		try {
			visit(sheet.cssRules, true);
		} catch {
			// Cross-origin, same as in tokens.ts.
		}
	}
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
					specificity: specificityOf(rule.selectorText),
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
