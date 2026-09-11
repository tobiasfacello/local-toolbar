import type { FlatRule } from './typography.js';

/**
 * The shorthand that can set each typography property the auditors read.
 *
 * `font` carries a size, a leading and a family at once, so a rule declaring it
 * has set all three on whatever it matches.
 */
const SHORTHAND: Record<string, string> = {
	'font-size': 'font',
	'font-family': 'font',
	'font-weight': 'font',
	'line-height': 'font',
};

/** The axis whose logical spellings can set each physical side of a box. */
const AXIS: Record<string, string> = {
	top: 'block',
	bottom: 'block',
	left: 'inline',
	right: 'inline',
};

const spellings = new Map<string, string[]>();

/**
 * Every property name that can set `property`, most specific first.
 *
 * The spellings that reach the same edge are not interchangeable in CSS but they
 * are interchangeable in this question: `padding`, `padding-inline` and
 * `padding-inline-start` all set a left padding, and Tailwind v4 writes `px-6`
 * as `padding-inline` rather than as two longhands, so a check that only knew
 * the physical spelling would call every v4 padding undeclared.
 *
 * `-start` and `-end` are both accepted for either side of an axis rather than
 * resolved against the element's writing direction. The two errors are not
 * symmetric: calling a declared value undeclared loses a real finding, while
 * calling an undeclared value declared merely leaves today's behaviour in place,
 * so where this cannot be cheaply certain it errs towards declared.
 *
 * Memoised because the callers ask about the same handful of properties for every
 * rule of every element.
 */
const spellingsOf = (property: string): string[] => {
	const known = spellings.get(property);
	if (known) return known;
	const names = [property];
	const shorthand = SHORTHAND[property];
	const dash = property.indexOf('-');
	const box = property.slice(0, dash);
	const axis = AXIS[property.slice(dash + 1)];
	if (shorthand) names.push(shorthand);
	else if ((box === 'padding' || box === 'margin') && axis !== undefined) {
		names.push(`${box}-${axis}-start`, `${box}-${axis}-end`, `${box}-${axis}`, box);
	}
	spellings.set(property, names);
	return names;
};

/**
 * A value's top-level components. `calc(var(--spacing) * 4)` is one of them: its
 * spaces are inside the parentheses.
 */
const componentsOf = (value: string): string[] => {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	const trimmed = value.trim();
	for (let index = 0; index <= trimmed.length; index += 1) {
		const character = trimmed[index];
		if (character === '(') depth += 1;
		else if (character === ')') depth -= 1;
		else if (depth === 0 && (index === trimmed.length || /\s/.test(character))) {
			if (index > start) parts.push(trimmed.slice(start, index));
			start = index + 1;
		}
	}
	return parts;
};

/** Which component of a box shorthand sets each side, by how many it has. */
const SIDES = ['top', 'right', 'bottom', 'left'];
const BOX_ORDER = [
	[0, 0, 0, 0],
	[0, 1, 0, 1],
	[0, 1, 2, 1],
	[0, 1, 2, 3],
];

/**
 * Marks a property as declared by a shorthand whose components cannot be told
 * apart, so the caller reads "declared" and "through no token I can name".
 *
 * Empty is unambiguous: a property a block declares always has a value.
 */
const UNATTRIBUTED = '';

/**
 * The part of a shorthand's value that lands on `property`.
 *
 * Worth following the box shorthand's own rule rather than giving up on any
 * multi-component value: `margin: 0 auto` is one of the most common declarations
 * in web CSS, and read as an unattributable literal it makes the centring margin
 * a spacing mistake on every page that uses it. `padding: 13px 22px` is the other
 * direction — two literals, both worth reporting, and attributing them is what
 * keeps that possible.
 *
 * An axis shorthand with two components (`padding-inline: 12px 16px`) is left
 * unattributed on purpose: which of the two is the left edge depends on the
 * writing direction, and guessing is how an auditor asserts something false.
 */
const componentFor = (value: string, name: string, property: string): string => {
	const parts = componentsOf(value);
	if (parts.length === 1) return parts[0];
	const dash = property.indexOf('-');
	const side = SIDES.indexOf(property.slice(dash + 1));
	const order = name === property.slice(0, dash) ? BOX_ORDER[parts.length - 1] : undefined;
	return side < 0 || order === undefined ? UNATTRIBUTED : parts[order[side]];
};

/**
 * What this declaration block gives `property` on the element it matches, or
 * null when it gives it nothing.
 *
 * The one question both auditors have to answer before they assert anything
 * about a value: an element that merely *inherits* a font size, or that gets its
 * padding from the user agent, has no declaration for an agent to edit, so
 * reporting the value there is true and useless — the agent goes and changes the
 * wrong element, or looks for a declaration that is not in the page at all.
 * Answered here once so the two auditors cannot drift apart on it.
 *
 * Every spelling has to be asked by name, because a shorthand whose value is
 * still awaiting `var()` substitution does not expand into its longhands.
 * Measured in Chromium: `padding: var(--x)` *enumerates* as the four physical
 * longhands and answers `""` for every one of them, while answering `var(--x)`
 * for `padding` itself — so reading the enumerated names finds the declaration
 * and never its value, which is how a whole ecosystem's spacing came to look
 * hand-written. `padding: var(--space-3)` is the ordinary way to spend a spacing
 * token.
 *
 * Most specific spelling first, which is what a block does with
 * `padding: var(--space-3); padding-top: 13px` — the longhand sets the top edge.
 */
export const declaredValue = (style: CSSStyleDeclaration, property: string): string | null => {
	for (const name of spellingsOf(property)) {
		const value = style.getPropertyValue(name);
		if (!value) continue;
		return name === property ? value : componentFor(value, name, property);
	}
	return null;
};

/**
 * The rules worth asking about `properties` at all.
 *
 * One pass over the page's rules per scan, so the per-element question above
 * scans a fraction of them. The alternative is `element.matches` against every
 * rule in the document for every rendered element — on a 6,000-rule page that
 * is the same shape of cost that made a single typography reading 61 ms, paid
 * once per element instead of once per reading.
 *
 * Filtered on the prefix of the declared names rather than by asking
 * `declaredValue` per property, which would be forty `getPropertyValue` calls
 * per rule to answer a question a prefix settles. It over-includes — `font-style`
 * keeps a rule that a `font-size` question will reject — and that is the right
 * direction for a filter whose only job is to shrink the list.
 */
export const rulesSetting = (rules: FlatRule[], properties: readonly string[]): FlatRule[] => {
	const prefixes = [...new Set(properties.map((property) => property.split('-')[0]))];
	return rules.filter(({ rule }) => {
		for (let index = 0; index < rule.style.length; index += 1) {
			const name = rule.style[index];
			if (prefixes.some((prefix) => name.startsWith(prefix))) return true;
		}
		return false;
	});
};
