import { declaredValue } from './declarations.js';
import { eachStyleRule } from './style-rules.js';
import { tokenFor, type TokenIndex } from './tokens.js';

export interface TypographyValue {
	value: string;
	/** The token the CSS reached this value through, when it used `var()`. */
	via: string | null;
	/**
	 * A token holding this exact value that a declaration *on this element* did
	 * not use.
	 *
	 * Null when nothing in the page's own CSS sets the property here, however
	 * exactly a token matches what the element ended up with: a value that came
	 * down by inheritance, or out of the user agent's own stylesheet, has no
	 * declaration on this element for anybody to replace with the token.
	 */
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
	/** What the declaration says about the one property being ranked. */
	value: string;
	/** The `var()` name this declaration reached its value through, or null for a literal. */
	name: string | null;
	specificity: number;
	order: number;
	important: boolean;
}

/** The four one-colon spellings the original pseudo-elements still answer to. */
const LEGACY_PSEUDO_ELEMENTS = new Set(['before', 'after', 'first-line', 'first-letter']);

/** What an unescaped character may contribute to an identifier. */
const IDENTIFIER = /[\w-]/;

/** The characters that end one compound selector and start the next. */
const COMBINATOR = /[\s>+~]/;

/**
 * Counts the three specificity columns of a selector holding no functional
 * pseudo-class — `scoreOf` strips those out before calling this.
 *
 * One left-to-right pass rather than a regex per column, because the columns are
 * not independent and two regexes over the same string count some characters
 * twice. A `\` consumes the next character, which then belongs to the identifier
 * around it and is neither a combinator nor a class marker: `.md\:text-sm` is
 * **one** class, and counting the escaped colon as a second pseudo-class scored
 * every Tailwind variant and arbitrary-value utility 100 too high per escape —
 * enough to invert the cascade against a hand-written rule and have the audit
 * recommend tokenising CSS that already goes through the token. `[title="::a
 * ::b"]` is likewise one class and no pseudo-element. Flooring the total at zero
 * only hid the second of those, and could not have fixed either.
 *
 * A pseudo-element is counted where the spec puts it, the element column. A
 * pseudo-class's argument list is skipped rather than descended, so
 * `:nth-child(2 of .a)` scores as the one pseudo-class it is — the same
 * approximation `scoreOf` already makes for everything it does not special-case.
 */
const columnsOf = (selector: string): number => {
	let ids = 0;
	let classes = 0;
	let elements = 0;
	let index = 0;
	// Whether the next identifier opens a compound — and is therefore a type
	// selector — rather than continuing one already being read.
	let fresh = true;

	const skipIdentifier = (): void => {
		while (index < selector.length) {
			if (selector[index] === '\\') index += 2;
			else if (IDENTIFIER.test(selector[index])) index += 1;
			else break;
		}
	};

	while (index < selector.length) {
		const character = selector[index];
		if (character === '#' || character === '.') {
			index += 1;
			skipIdentifier();
			if (character === '#') ids += 1;
			else classes += 1;
			fresh = false;
		} else if (character === '[') {
			while (index < selector.length && selector[index] !== ']') {
				index += selector[index] === '\\' ? 2 : 1;
			}
			index += 1;
			classes += 1;
			fresh = false;
		} else if (character === ':') {
			const doubled = selector[index + 1] === ':';
			index += doubled ? 2 : 1;
			const start = index;
			skipIdentifier();
			if (doubled || LEGACY_PSEUDO_ELEMENTS.has(selector.slice(start, index))) elements += 1;
			else classes += 1;
			if (selector[index] === '(') index = closeOf(selector, index) + 1;
			fresh = false;
		} else if (fresh && (character === '\\' || IDENTIFIER.test(character))) {
			skipIdentifier();
			elements += 1;
			fresh = false;
		} else {
			// `*` contributes nothing and neither does anything this pass does not
			// model; a combinator only says the next identifier opens a compound.
			if (COMBINATOR.test(character)) fresh = true;
			index += 1;
		}
	}

	return ids * 10000 + classes * 100 + elements;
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
 * What stays approximate is everything a parser would be needed for:
 * `:nth-child(2 of .a)`, and a `]` or a `,` inside a quoted attribute value.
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

export interface Winner {
	/** The token the declaration named, or null when it named none. */
	token: string | null;
	/**
	 * What it says, as far as this one property is concerned — the component of a
	 * shorthand that lands here, and empty when which component that is cannot be
	 * told.
	 *
	 * Carried because "declared" and "declared a length" are different: `margin:
	 * 0 auto` computes to a number nobody chose, and an auditor measuring that
	 * number against a spacing scale is measuring the viewport.
	 */
	value: string;
}

export interface Declarations {
	/**
	 * The declaration that won for each property. A property nothing declares has
	 * no entry at all.
	 *
	 * Absence and a null token are different answers, and conflating them is what
	 * made both auditors report values nobody wrote: "declared here, with a
	 * literal" is exactly what they exist to report, "not declared anywhere" — an
	 * inherited font size, a user-agent margin — is something they must say
	 * nothing about.
	 */
	winners: Map<string, Winner>;
	/**
	 * The properties the element itself declares, whatever an ancestor does.
	 *
	 * `winners` may hold an inherited answer; this never does, because an
	 * inherited value is not editable on the element that shows it.
	 */
	here: Set<string>;
}

/**
 * What the page's own CSS declares for each of `properties` on this element:
 * which token the winning declaration named, and whether the element declares
 * the property at all.
 *
 * The question both auditors ask, so it is asked in one place — the typography
 * reader has needed it since it existed, and the layout tool used to approximate
 * it by looking values up in a map of every token the document declares, which
 * cannot tell a value that came *through* a token from a value that merely
 * equals one.
 *
 * Ranks every declaration of the property, `var()`-referencing or literal:
 * a literal can still win the cascade (inline, or higher specificity), and
 * discarding it before ranking is how a lower-priority `var()` rule would
 * wrongly get credited. A literal winner also blocks inheritance exactly like
 * a `var()` one does, so an `inherits` walk stops at the first ancestor that
 * declares the property at all, not the first that names a token.
 *
 * Every property is ranked in one pass over the rules per element rather than
 * one pass each. The rule list is the same for all of them, and `node.matches`
 * and `specificityOf` — the two expensive calls — answer the same question
 * whichever property is being looked for, so scanning per property paid for both
 * as many times over as there are properties. On a 6,000-rule page that was the
 * whole of the inspect panel's 61 ms per reading. What each property resolves to
 * is unchanged: they never interact, so only how many times the same question
 * gets asked moves.
 *
 * `inherits` because only some of this is inherited. A font size comes down from
 * an ancestor when nothing here sets it; a padding never does, and walking up for
 * one would credit an ancestor's spacing decision to an element that made none.
 */
export const declarationsFor = (
	element: Element,
	rules: FlatRule[],
	properties: readonly string[],
	inherits: boolean,
): Declarations => {
	const winners = new Map<string, Winner>();
	const here = new Set<string>();
	// The properties nothing has declared yet. A property leaves as soon as some
	// ancestor settles it, so a nearer declaration is never overruled by a
	// farther one and the walk stops once every property has an answer.
	const pending = new Set<string>(properties);

	let node: Element | null = element;
	while (node && pending.size > 0) {
		const ranked = new Map<string, Candidate>();
		const own = node === element;
		const inline = (node as HTMLElement).style;

		if (inline) {
			for (const property of pending) {
				const value = declaredValue(inline, property);
				if (value === null) continue;
				if (own) here.add(property);
				ranked.set(property, {
					value,
					name: varNameIn(value),
					specificity: Number.MAX_SAFE_INTEGER,
					order: Number.MAX_SAFE_INTEGER,
					important: inline.getPropertyPriority(property) === 'important',
				});
			}
		}

		for (const { rule, order } of rules) {
			let matches = false;
			try {
				matches = node.matches(rule.selectorText);
			} catch {
				continue;
			}
			if (!matches) continue;
			// Scored lazily, so a matching rule that declares none of the properties
			// still being looked for costs nothing beyond the match itself.
			let specificity = -1;
			for (const property of pending) {
				const value = declaredValue(rule.style, property);
				if (value === null) continue;
				if (own) here.add(property);
				if (specificity < 0) specificity = specificityOf(rule.selectorText, node);
				const candidate: Candidate = {
					value,
					name: varNameIn(value),
					specificity,
					order,
					important: rule.style.getPropertyPriority(property) === 'important',
				};
				if (beats(candidate, ranked.get(property))) ranked.set(property, candidate);
			}
		}

		// Any declaration — literal or `var()` — settles this property and
		// blocks the walk from crediting a farther ancestor.
		for (const [property, winner] of ranked) {
			winners.set(property, { token: winner.name, value: winner.value });
			pending.delete(property);
		}
		if (!inherits) break;
		node = node.parentElement;
	}

	return { winners, here };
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
	const resolved = declarationsFor(element, rules, PROPERTIES, true);

	const read = (property: Property): TypographyValue => {
		const value = style.getPropertyValue(property);
		const via = resolved.winners.get(property)?.token ?? null;
		return {
			value,
			via,
			// Only worth naming when this element declares the property and did not
			// already reach it through a token: that is the whole finding — the value
			// exists in the system and somebody typed it by hand anyway. Undeclared,
			// there is nothing here to replace with the token's name.
			matches: via === null && resolved.here.has(property) ? tokenFor(index, value, property) : null,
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
