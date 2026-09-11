import { beforeEach, describe, expect, it } from 'vitest';
import { declaredValue, rulesSetting } from '../src/measure/declarations.js';
import { declarationsFor, readStyleRules } from '../src/measure/typography.js';

const styleSheet = (css: string): void => {
	const style = document.createElement('style');
	style.textContent = css;
	document.head.append(style);
};

/** The one rule of the document's only sheet. */
const onlyRule = (): CSSStyleDeclaration => (document.styleSheets[0].cssRules[0] as CSSStyleRule).style;

describe('declaredValue', () => {
	beforeEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
	});

	it('reads a longhand as setting only itself', () => {
		styleSheet('.a { padding-left: 12px; }');

		expect(declaredValue(onlyRule(), 'padding-left')).toBe('12px');
		expect(declaredValue(onlyRule(), 'padding-top')).toBeNull();
		expect(declaredValue(onlyRule(), 'margin-left')).toBeNull();
	});

	it('reads a shorthand as setting every edge it covers', () => {
		styleSheet('.a { padding: 13px; }');

		expect(declaredValue(onlyRule(), 'padding-top')).toBe('13px');
		expect(declaredValue(onlyRule(), 'padding-left')).toBe('13px');
		expect(declaredValue(onlyRule(), 'margin-top')).toBeNull();
	});

	it('reads a shorthand still awaiting var() substitution', () => {
		// The ordinary way to spend a spacing token, and the case the longhand
		// cannot answer: Chromium enumerates `padding: var(--space-3)` as the four
		// physical longhands and answers "" for every one of them, while answering
		// the value for `padding` itself.
		styleSheet('.a { padding: var(--space-3); }');

		expect(declaredValue(onlyRule(), 'padding-top')).toBe('var(--space-3)');
	});

	it('reads the logical spellings of an axis', () => {
		// Tailwind v4 writes `px-6` as `padding-inline`, so a check that knew only
		// the physical spelling would call every v4 padding undeclared.
		styleSheet('.a { padding-inline: calc(var(--spacing) * 6); }');

		expect(declaredValue(onlyRule(), 'padding-left')).toBe('calc(var(--spacing) * 6)');
		expect(declaredValue(onlyRule(), 'padding-right')).toBe('calc(var(--spacing) * 6)');
		expect(declaredValue(onlyRule(), 'padding-top')).toBeNull();
	});

	it('reads a one-sided logical spelling for both sides of its axis', () => {
		// Deliberately generous: which side `-start` names depends on the writing
		// direction, and calling a declared value undeclared loses a real finding
		// while the other error only leaves today's behaviour in place.
		styleSheet('.a { margin-block-start: 8px; }');

		expect(declaredValue(onlyRule(), 'margin-top')).toBe('8px');
		expect(declaredValue(onlyRule(), 'margin-bottom')).toBe('8px');
		expect(declaredValue(onlyRule(), 'margin-left')).toBeNull();
	});

	it('splits a box shorthand the way the box shorthand splits', () => {
		// `margin: 0 auto` read as one unattributable value makes the most common
		// centring idiom on the web look like a margin somebody typed.
		styleSheet('.a { margin: 0 auto; }');

		expect(declaredValue(onlyRule(), 'margin-top')).toBe('0');
		expect(declaredValue(onlyRule(), 'margin-left')).toBe('auto');
	});

	it('splits three and four component shorthands too', () => {
		styleSheet('.a { padding: 13px 22px 5px; }');

		expect(declaredValue(onlyRule(), 'padding-top')).toBe('13px');
		expect(declaredValue(onlyRule(), 'padding-right')).toBe('22px');
		expect(declaredValue(onlyRule(), 'padding-bottom')).toBe('5px');
		expect(declaredValue(onlyRule(), 'padding-left')).toBe('22px');
	});

	it('reads the font shorthand as setting the three properties it carries', () => {
		styleSheet('.a { font: 14px/1.2 serif; }');

		expect(declaredValue(onlyRule(), 'font-size')).not.toBeNull();
		expect(declaredValue(onlyRule(), 'line-height')).not.toBeNull();
		expect(declaredValue(onlyRule(), 'letter-spacing')).toBeNull();
	});

	it('declares a font shorthand without attributing its parts', () => {
		// `font: var(--text-lg)/1.2 serif` sets three properties from three
		// components, and crediting `--text-lg` to the family would have the panel
		// name a type-scale token as the source of `serif`.
		styleSheet('.a { font: var(--text-lg)/1.2 serif; }');

		expect(declaredValue(onlyRule(), 'font-family')).toBe('');
	});
});

describe('declarationsFor', () => {
	beforeEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
	});

	const EDGES = ['padding-top', 'padding-left', 'margin-top'];

	const resolve = (element: Element) =>
		declarationsFor(element, readStyleRules(document, window), EDGES, false);

	it('answers nothing for an element the page never styles', () => {
		styleSheet('.card { padding: 16px; }');
		const element = document.createElement('div');
		document.body.append(element);

		expect(resolve(element).winners.size).toBe(0);
	});

	it('names the token the winning declaration reached the value through', () => {
		styleSheet('.card { padding: var(--space-4); }');
		const element = document.createElement('div');
		element.className = 'card';
		document.body.append(element);

		expect(resolve(element).winners.get('padding-top')?.token).toBe('--space-4');
		expect(resolve(element).winners.has('margin-top')).toBe(false);
	});

	it('lets a higher-specificity literal beat the rule that named the token', () => {
		// The reason this cannot be "some declaration named a token": a `.card`
		// whose padding is overridden by hand still has a hand-written padding.
		styleSheet('.card { padding: var(--space-4); }');
		styleSheet('.panel .card { padding: 13px; }');
		const panel = document.createElement('div');
		panel.className = 'panel';
		const element = document.createElement('div');
		element.className = 'card';
		panel.append(element);
		document.body.append(panel);

		expect(resolve(element).winners.get('padding-top')).toEqual({ token: null, value: '13px' });
	});

	it('counts the element’s own inline style', () => {
		const element = document.createElement('div');
		element.style.marginTop = '13px';
		document.body.append(element);

		expect([...resolve(element).here]).toEqual(['margin-top']);
	});

	it('does not count a declaration on an ancestor when the property does not inherit', () => {
		// Padding does not inherit, and a value that did arrive by inheritance is
		// not editable on the element that shows it.
		styleSheet('.page { padding: 16px; }');
		const parent = document.createElement('div');
		parent.className = 'page';
		const child = document.createElement('p');
		parent.append(child);
		document.body.append(parent);

		expect(resolve(child).winners.size).toBe(0);
	});

	it('takes an inherited answer from the nearest ancestor that declares one', () => {
		styleSheet('.page { font-size: var(--text-lg); }');
		const parent = document.createElement('div');
		parent.className = 'page';
		const child = document.createElement('p');
		parent.append(child);
		document.body.append(parent);

		const inherited = declarationsFor(child, readStyleRules(document, window), ['font-size'], true);

		expect(inherited.winners.get('font-size')?.token).toBe('--text-lg');
		// And the element itself still declares nothing, which is what stops the
		// auditor pointing an agent at a paragraph with no declaration on it.
		expect([...inherited.here]).toEqual([]);
	});
});

describe('rulesSetting', () => {
	beforeEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
	});

	it('keeps only the rules that could answer the question', () => {
		styleSheet('.a { color: red; } .b { padding: 8px; } .c { margin-inline: auto; }');

		const kept = rulesSetting(readStyleRules(document, window), ['padding-top', 'margin-top']);

		expect(kept.map(({ rule }) => rule.selectorText)).toEqual(['.b', '.c']);
	});
});
