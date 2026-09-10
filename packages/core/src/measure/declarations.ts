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

/**
 * Whether `declared`, one property name a block declares, sets `property`.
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
 */
const spells = (declared: string, property: string): boolean => {
	if (declared === property) return true;
	if (SHORTHAND[property] === declared) return true;
	const dash = property.indexOf('-');
	const box = property.slice(0, dash);
	if (box !== 'padding' && box !== 'margin') return false;
	const axis = AXIS[property.slice(dash + 1)];
	if (axis === undefined) return false;
	return (
		declared === box || declared === `${box}-${axis}` || declared.startsWith(`${box}-${axis}-`)
	);
};

/**
 * Whether this declaration block sets `property` on the element it matches.
 *
 * The one question both auditors have to answer before they assert anything
 * about a value: an element that merely *inherits* a font size, or that gets its
 * padding from the user agent, has no declaration for an agent to edit, so
 * reporting the value there is true and useless — the agent goes and changes the
 * wrong element, or looks for a declaration that is not in the page at all.
 * Answered here once so the two auditors cannot drift apart on it.
 *
 * The enumerated names are consulted because a shorthand whose value is still
 * awaiting `var()` substitution does not expand into its longhands: Chrome
 * answers `""` for `padding-top` while the sheet says
 * `padding: var(--space-3)`, and that is the ordinary way to spend a spacing
 * token. Asking `getPropertyValue` alone would read every one of those as
 * undeclared and silence the auditor on a whole ecosystem's worth of real
 * values.
 */
export const setsProperty = (style: CSSStyleDeclaration, property: string): boolean => {
	if (style.getPropertyValue(property)) return true;
	for (let index = 0; index < style.length; index += 1) {
		if (spells(style[index], property)) return true;
	}
	return false;
};

/**
 * The rules worth asking about `properties` at all.
 *
 * One pass over the page's rules per scan, so the per-element question below
 * scans a fraction of them. The alternative is `element.matches` against every
 * rule in the document for every rendered element — on a 6,000-rule page that
 * is the same shape of cost that made a single typography reading 61 ms, paid
 * once per element instead of once per reading.
 */
export const rulesSetting = (rules: FlatRule[], properties: readonly string[]): FlatRule[] =>
	rules.filter(({ rule }) => properties.some((property) => setsProperty(rule.style, property)));

/**
 * Which of `properties` the page's own CSS sets on this element.
 *
 * The element's own inline style counts, its ancestors deliberately do not: a
 * value that arrived by inheritance is not editable here, and neither is one the
 * browser supplied. Both are the same absence, which is the whole point of
 * asking.
 */
export const declaredOn = (
	element: Element,
	rules: FlatRule[],
	properties: readonly string[],
): Set<string> => {
	const declared = new Set<string>();
	const inline = (element as HTMLElement).style;
	if (inline) {
		for (const property of properties) {
			if (setsProperty(inline, property)) declared.add(property);
		}
	}

	for (const { rule } of rules) {
		if (declared.size === properties.length) break;
		let matches = false;
		try {
			matches = element.matches(rule.selectorText);
		} catch {
			// A selector this engine cannot parse says nothing about the others —
			// the same refusal `varReferences` makes, for the same reason.
			continue;
		}
		if (!matches) continue;
		for (const property of properties) {
			if (!declared.has(property) && setsProperty(rule.style, property)) declared.add(property);
		}
	}

	return declared;
};
