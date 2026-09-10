import { beforeEach, describe, expect, it } from 'vitest';
import { declaredOn, rulesSetting, setsProperty } from '../src/measure/declarations.js';
import { readStyleRules } from '../src/measure/typography.js';

const styleSheet = (css: string): void => {
	const style = document.createElement('style');
	style.textContent = css;
	document.head.append(style);
};

/** The one rule of the document's only sheet. */
const onlyRule = (): CSSStyleDeclaration => (document.styleSheets[0].cssRules[0] as CSSStyleRule).style;

describe('setsProperty', () => {
	beforeEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
	});

	it('reads a longhand as setting only itself', () => {
		styleSheet('.a { padding-left: 12px; }');

		expect(setsProperty(onlyRule(), 'padding-left')).toBe(true);
		expect(setsProperty(onlyRule(), 'padding-top')).toBe(false);
		expect(setsProperty(onlyRule(), 'margin-left')).toBe(false);
	});

	it('reads a shorthand as setting every edge it covers', () => {
		styleSheet('.a { padding: 13px; }');

		expect(setsProperty(onlyRule(), 'padding-top')).toBe(true);
		expect(setsProperty(onlyRule(), 'padding-left')).toBe(true);
		expect(setsProperty(onlyRule(), 'margin-top')).toBe(false);
	});

	it('reads a shorthand still awaiting var() substitution', () => {
		// The ordinary way to spend a spacing token, and the case a `getPropertyValue`
		// on the longhand cannot see: Chrome answers "" for `padding-top` while the
		// sheet says `padding: var(--space-3)`, because the value has not been
		// substituted yet.
		styleSheet('.a { padding: var(--space-3); }');

		expect(setsProperty(onlyRule(), 'padding-top')).toBe(true);
	});

	it('reads the logical spellings of an axis', () => {
		// Tailwind v4 writes `px-6` as `padding-inline`, so a check that knew only
		// the physical spelling would call every v4 padding undeclared.
		styleSheet('.a { padding-inline: 12px; }');

		expect(setsProperty(onlyRule(), 'padding-left')).toBe(true);
		expect(setsProperty(onlyRule(), 'padding-right')).toBe(true);
		expect(setsProperty(onlyRule(), 'padding-top')).toBe(false);
	});

	it('reads a one-sided logical spelling for both sides of its axis', () => {
		// Deliberately generous: which side `-start` names depends on the writing
		// direction, and calling a declared value undeclared loses a real finding
		// while the other error only leaves today's behaviour in place.
		styleSheet('.a { margin-block-start: 8px; }');

		expect(setsProperty(onlyRule(), 'margin-top')).toBe(true);
		expect(setsProperty(onlyRule(), 'margin-bottom')).toBe(true);
		expect(setsProperty(onlyRule(), 'margin-left')).toBe(false);
	});

	it('reads the font shorthand as setting the three properties it carries', () => {
		styleSheet('.a { font: 14px/1.2 serif; }');

		expect(setsProperty(onlyRule(), 'font-size')).toBe(true);
		expect(setsProperty(onlyRule(), 'line-height')).toBe(true);
		expect(setsProperty(onlyRule(), 'font-family')).toBe(true);
		expect(setsProperty(onlyRule(), 'letter-spacing')).toBe(false);
	});
});

describe('declaredOn', () => {
	beforeEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
	});

	const EDGES = ['padding-top', 'padding-left', 'margin-top'];

	it('answers nothing for an element the page never styles', () => {
		styleSheet('.card { padding: 16px; }');
		const element = document.createElement('div');
		document.body.append(element);

		const declared = declaredOn(element, readStyleRules(document, window), EDGES);

		expect([...declared]).toEqual([]);
	});

	it('answers with the properties a matching rule sets', () => {
		styleSheet('.card { padding: 16px; }');
		const element = document.createElement('div');
		element.className = 'card';
		document.body.append(element);

		const declared = declaredOn(element, readStyleRules(document, window), EDGES);

		expect(declared.has('padding-top')).toBe(true);
		expect(declared.has('padding-left')).toBe(true);
		expect(declared.has('margin-top')).toBe(false);
	});

	it('counts the element’s own inline style', () => {
		const element = document.createElement('div');
		element.style.marginTop = '13px';
		document.body.append(element);

		const declared = declaredOn(element, readStyleRules(document, window), EDGES);

		expect([...declared]).toEqual(['margin-top']);
	});

	it('does not count a declaration on an ancestor', () => {
		// The whole point of asking: padding does not inherit, and a value that did
		// arrive by inheritance is not editable on the element that shows it.
		styleSheet('.page { padding: 16px; }');
		const parent = document.createElement('div');
		parent.className = 'page';
		const child = document.createElement('p');
		parent.append(child);
		document.body.append(parent);

		expect([...declaredOn(child, readStyleRules(document, window), EDGES)]).toEqual([]);
	});
});

describe('rulesSetting', () => {
	beforeEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
	});

	it('keeps only the rules that could answer the question', () => {
		styleSheet('.a { color: red; } .b { padding: 8px; } .c { font-size: 12px; }');

		const kept = rulesSetting(readStyleRules(document, window), ['padding-top']);

		expect(kept.map(({ rule }) => rule.selectorText)).toEqual(['.b']);
	});
});
