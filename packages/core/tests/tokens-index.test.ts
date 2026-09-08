import { beforeEach, describe, expect, it } from 'vitest';
import { readTokens, tokenFor } from '../src/measure/tokens.js';

const styleSheet = (css: string): void => {
	const style = document.createElement('style');
	style.textContent = css;
	document.head.append(style);
};

/**
 * A window that answers media conditions, which jsdom's does not have at all:
 * `window.matchMedia` is undefined there, so a walk that gates on it needs one
 * supplied to have anything to ask. It answers the root font size too, because
 * that is the other thing the walk asks its window for.
 */
const view = (matches: (query: string) => boolean): Window =>
	({
		matchMedia: (query: string) => ({ matches: matches(query) }),
		getComputedStyle: () => ({ fontSize: '16px' }),
	}) as unknown as Window;

/**
 * Stages Chrome's answer for a shorthand that carries a `var()`: the longhands
 * are enumerated but every one of them reads back empty — the value is pending
 * substitution — and only the declaration text still says which property the
 * author wrote.
 *
 * jsdom keeps the shorthand itself readable, so the case cannot be produced by
 * CSS here. That gap is exactly why 770 passing tests said nothing while a
 * browser was recording `--radius-md` as used with nothing and then offering it
 * for a font size.
 */
const asPendingSubstitution = (rule: CSSStyleRule, longhands: string[], cssText: string): void => {
	Object.defineProperty(rule, 'style', {
		value: {
			...Object.fromEntries(longhands.map((property, index) => [index, property])),
			length: longhands.length,
			getPropertyValue: () => '',
			cssText,
		},
		configurable: true,
	});
};

describe('readTokens', () => {
	beforeEach(() => {
		document.head.replaceChildren();
	});

	it('indexes custom properties by name and by value', () => {
		styleSheet(':root { --space-3: 24px; --text-base: 16px; }');

		const index = readTokens();

		expect(index.byName.get('--space-3')).toBe('24px');
		expect(index.byValue.get('24px')).toEqual(['--space-3']);
	});

	it('indexes a rem token under the computed px its callers query with', () => {
		// The unit the author wrote and the unit every caller reads are not the
		// same one: `getComputedStyle` answers `16px`, so an index that keys on
		// `1rem` matches nothing on the two ecosystems that declare their scale
		// in rem — Tailwind v4 and Bootstrap 5.
		styleSheet(':root { --space-4: 1rem; }');

		const index = readTokens();

		expect(tokenFor(index, '16px', 'padding')).toBe('--space-4');
	});

	it('keeps the authored form reachable alongside the computed one', () => {
		// `byName` and the inspect panel show the author what they wrote, so the
		// authored string has to keep resolving as well.
		styleSheet(':root { --space-4: 1rem; }');

		const index = readTokens();

		expect(index.byName.get('--space-4')).toBe('1rem');
		expect(tokenFor(index, '1rem', 'padding')).toBe('--space-4');
	});

	it('converts pt, and unitless zero, the same way', () => {
		styleSheet(':root { --gutter: 12pt; --none: 0; }');

		const index = readTokens();

		expect(tokenFor(index, '16px', 'padding')).toBe('--gutter');
		expect(tokenFor(index, '0px', 'padding')).toBe('--none');
	});

	it('leaves a unitless ratio alone instead of reading it as pixels', () => {
		// `line-height: 1.5` is a multiplier. Indexing it as `1.5px` would invent
		// a length nobody declared, and hand it to whichever element computes to
		// 1.5px.
		styleSheet(':root { --leading-normal: 1.5; }');

		expect(readTokens().byValue.has('1.5px')).toBe(false);
	});

	it('leaves an em token authored, because the index cannot know the element', () => {
		// em resolves against the element's own font size; one map for the whole
		// document has no element to ask. Resolving it against the root would let
		// the index *assert* a match that is wrong for every element whose font
		// size is not the root's, and a wrong assertion is the failure mode this
		// whole auditor is built to avoid — a missed match is not.
		styleSheet(':root { --gap-em: 1em; }');

		const index = readTokens();

		expect(tokenFor(index, '16px', 'padding')).toBeNull();
		expect(tokenFor(index, '1em', 'padding')).toBe('--gap-em');
	});

	it('leaves a value it cannot convert indexed as authored', () => {
		styleSheet(':root { --half: 50%; --shadow: 0 1px 2px rgb(0 0 0 / 0.1); }');

		const index = readTokens();

		expect(tokenFor(index, '50%', 'width')).toBe('--half');
		expect(tokenFor(index, '0 1px 2px rgb(0 0 0 / 0.1)', 'box-shadow')).toBe('--shadow');
	});

	it('keeps every token that shares a value', () => {
		styleSheet(':root { --space-3: 24px; --gap-md: 24px; }');

		expect(readTokens().byValue.get('24px')).toEqual(['--space-3', '--gap-md']);
	});

	it('ignores declarations that are not custom properties', () => {
		styleSheet(':root { --space-3: 24px; color: red; }');

		expect(readTokens().byName.size).toBe(1);
	});

	it('records the property a token was referenced with', () => {
		styleSheet(':root { --space-3: 24px; } .card { padding: var(--space-3); }');

		expect(readTokens().usedWith.get('--space-3')).toEqual(new Set(['padding']));
	});

	it('records every property across several declarations, not just the first', () => {
		styleSheet(
			':root { --space-3: 24px; } .card { padding-left: var(--space-3); gap: var(--space-3); }',
		);

		expect(readTokens().usedWith.get('--space-3')).toEqual(new Set(['padding-left', 'gap']));
	});

	it('records every var() reference inside one shorthand value', () => {
		styleSheet(
			':root { --space-2: 8px; --space-4: 16px; } .card { padding: var(--space-2) var(--space-4); }',
		);

		const index = readTokens();
		expect(index.usedWith.get('--space-2')).toEqual(new Set(['padding']));
		expect(index.usedWith.get('--space-4')).toEqual(new Set(['padding']));
	});

	it('leaves a declared-but-unreferenced token with no usage entry', () => {
		styleSheet(':root { --space-3: 24px; }');

		expect(readTokens().usedWith.has('--space-3')).toBe(false);
	});

	it('does not credit a custom property with using the token it is defined from', () => {
		styleSheet(':root { --space-3: 24px; --card-padding: var(--space-3); }');

		expect(readTokens().usedWith.has('--space-3')).toBe(false);
	});

	it('records a shorthand whose longhands read back empty against the property written', () => {
		styleSheet(':root { --space-3: 24px; }');
		styleSheet('.card { padding: var(--space-3); }');
		asPendingSubstitution(
			document.styleSheets[1].cssRules[0] as CSSStyleRule,
			['padding-top', 'padding-right', 'padding-bottom', 'padding-left'],
			'padding: var(--space-3);',
		);

		expect(readTokens().usedWith.get('--space-3')).toEqual(new Set(['padding']));
	});

	it('does not offer a radius token for a font size once the shorthand records its usage', () => {
		// The live wrong assertion this closes: measured in Chrome on a correct
		// Tailwind v4 page, `tokenFor('6px', 'font-size')` answered
		// `--radius-md`, because `border-radius: var(--radius-md)` recorded no
		// usage at all and an unconstrained token answers anything.
		styleSheet(':root { --radius-md: 6px; }');
		styleSheet('.card { border-radius: var(--radius-md); }');
		asPendingSubstitution(
			document.styleSheets[1].cssRules[0] as CSSStyleRule,
			[
				'border-top-left-radius',
				'border-top-right-radius',
				'border-bottom-right-radius',
				'border-bottom-left-radius',
			],
			'border-radius: var(--radius-md);',
		);

		expect(tokenFor(readTokens(), '6px', 'font-size')).toBeNull();
	});

	it('does not credit a custom property from the declaration text either', () => {
		// The same exclusion the enumerated path makes: an assignment names no
		// real CSS property, and crediting it would let one token's purpose leak
		// into another's.
		styleSheet(':root { --space-3: 24px; }');
		styleSheet('.card { --card-padding: var(--space-3); }');
		asPendingSubstitution(
			document.styleSheets[1].cssRules[0] as CSSStyleRule,
			[],
			'--card-padding: var(--space-3);',
		);

		expect(readTokens().usedWith.has('--space-3')).toBe(false);
	});

	it('names the token a page multiplies to generate its spacing', () => {
		// Tailwind v4 declares one base and generates every step from it, so
		// there is no `--space-4` for 16px to match. Detected structurally, by
		// the multiplication itself: `--spacing` is a convention, not a contract.
		styleSheet(':root { --spacing: 0.25rem; }');
		styleSheet('.p-4 { padding: calc(var(--spacing) * 4); }');

		expect(readTokens().spaceBase).toBe('--spacing');
	});

	it('names no base when another token carries the page spacing as well', () => {
		// Bootstrap 5's `.row` shape on a page that also enumerates a scale: one
		// gutter token multiplied for a negative margin is not a generated scale,
		// and treating it as one silences every space finding on the page under a
		// note that says something false about it.
		styleSheet(':root { --space-4: 16px; --space-6: 24px; }');
		styleSheet('.row { --bs-gutter-y: 8px; margin-top: calc(var(--bs-gutter-y) * -1); }');
		styleSheet('.card { padding: var(--space-4); }');

		expect(readTokens().spaceBase).toBeNull();
	});

	it('keeps naming the base when the page spends its other tokens elsewhere', () => {
		// A guard: Tailwind v4's shape, where `--spacing` is the only token any
		// spacing property reaches for, must stay suppressed.
		styleSheet(':root { --spacing: 0.25rem; --radius-lg: 0.5rem; }');
		styleSheet('.p-4 { padding: calc(var(--spacing) * 4); }');
		styleSheet('.rounded-lg { border-radius: var(--radius-lg); }');

		expect(readTokens().spaceBase).toBe('--spacing');
	});

	it('keeps naming the base when another space token is a flag rather than a step', () => {
		// Tailwind v4's own `space-y-4`, verbatim in shape: it writes a
		// `--tw-space-y-reverse: 0` and uses it in a `margin-block-start`. A token
		// holding no length is not a spacing scale, and reading it as one would
		// switch suppression off on any v4 page using a mainstream utility.
		styleSheet(':root { --spacing: 0.25rem; }');
		styleSheet(
			'.space-y-4 > :not(:last-child) { --tw-space-y-reverse: 0; ' +
				'margin-block-start: calc(calc(var(--spacing) * 4) * var(--tw-space-y-reverse)); }',
		);

		expect(readTokens().spaceBase).toBe('--spacing');
	});

	it('detects the multiplied base through a var() fallback', () => {
		styleSheet(':root { --spacing: 0.25rem; }');
		styleSheet('.p-4 { padding: calc(var(--spacing, 0.25rem) * 4); }');

		expect(readTokens().spaceBase).toBe('--spacing');
	});

	it('reads a multiplication and nothing that merely looks like one', () => {
		// A guard on the pattern the fallback above widened: a looser one starts
		// reading a division, a non-spacing property or a nested function as the
		// page generating its spacing scale, and goes quiet on a page it can read.
		styleSheet(':root { --spacing: 0.25rem; --x: 4px; }');
		styleSheet('.a { padding: calc(var(--spacing) / 2); }');
		styleSheet('.b { height: calc(var(--x) * 4); }');
		styleSheet('.c { line-height: calc(var(--x) * 2); }');
		styleSheet('.d { transform: scale(calc(var(--x) * 2)); }');
		styleSheet('.e { scroll-margin-top: calc(var(--x) * 2); }');

		expect(readTokens().spaceBase).toBeNull();
	});

	it('records no usage for a shorthand that spans properties of its own', () => {
		// `font` carries a size, a leading and a family at once, so the token in it
		// says nothing about which of the three it was spent on. Recording `font`
		// as the usage refused `--text-lg` to the one question it does answer.
		styleSheet(':root { --text-lg: 18px; }');
		styleSheet('.title { font: var(--text-lg)/1.2 sans-serif; }');

		const index = readTokens();

		expect(index.usedWith.has('--text-lg')).toBe(false);
		expect(tokenFor(index, '18px', 'font-size')).toBe('--text-lg');
	});

	it('records no usage for inset either, whose longhands are four properties', () => {
		styleSheet(':root { --space-4: 16px; }');
		styleSheet('.pinned { inset: var(--space-4); }');

		expect(tokenFor(readTokens(), '16px', 'padding')).toBe('--space-4');
	});

	it('still records the usage of a longhand that contradicts a query', () => {
		// A guard on the exclusion above: only a shorthand is evidence-free. A
		// `--radius-md` spent on `border-radius` must keep refusing a font size.
		styleSheet(':root { --radius-md: 18px; }');
		styleSheet('.card { border-radius: var(--radius-md); }');

		expect(tokenFor(readTokens(), '18px', 'font-size')).toBeNull();
	});

	it('names no base when the page multiplies a token outside the space group', () => {
		styleSheet(':root { --ratio: 4px; }');
		styleSheet('.tall { height: calc(var(--ratio) * 12); }');

		expect(readTokens().spaceBase).toBeNull();
	});

	it('names no base on a page whose smallest token is only a hairline', () => {
		// "The smallest positive length token" would read `--border-hairline` as
		// the base and silently switch the off-scale auditor off on every page
		// that declares one.
		styleSheet(':root { --border-hairline: 1px; --space-4: 1rem; }');
		styleSheet('.card { padding: var(--space-4); border-top: var(--border-hairline) solid; }');

		expect(readTokens().spaceBase).toBeNull();
	});

	it('indexes a token declared inside a @media block that applies here', () => {
		styleSheet('@media (min-width: 1px) { :root { --narrow: 4px; } }');

		expect(readTokens(document, view((query) => query.includes('1px'))).byName.get('--narrow')).toBe(
			'4px',
		);
	});

	it('leaves out a token from a @media block that does not apply at this viewport', () => {
		// A token indexed from a block that is not in effect names a `var()` that
		// resolves to nothing here, and an agent told to reach for it writes CSS
		// that is wrong at this breakpoint.
		styleSheet('@media (min-width: 1000px) { :root { --wide: 40px; } }');

		expect(readTokens(document, view(() => false)).byName.has('--wide')).toBe(false);
	});

	// Last on purpose: it replaces `document.styleSheets` with a frozen
	// snapshot and restores it afterwards, so a test that appends a fresh
	// `<style>` and expects `readTokens` to see it must not run after this one.
	it('survives a stylesheet it cannot read', () => {
		styleSheet(':root { --space-3: 24px; }');
		const realSheets = Array.from(document.styleSheets);
		const throwingSheet = {
			get cssRules(): CSSRuleList {
				throw new DOMException('cross-origin');
			},
		} as CSSStyleSheet;
		Object.defineProperty(document, 'styleSheets', {
			value: [...realSheets, throwingSheet],
			configurable: true,
		});

		try {
			expect(readTokens().byName.get('--space-3')).toBe('24px');
		} finally {
			delete (document as unknown as { styleSheets?: StyleSheetList }).styleSheets;
		}
	});
});

describe('tokenFor', () => {
	it('names the token that explains a value', () => {
		const index = { byName: new Map(), byValue: new Map([['24px', ['--space-3']]]), usedWith: new Map(), spaceBase: null };

		expect(tokenFor(index, '24px', 'padding')).toBe('--space-3');
	});

	it('normalises whitespace before looking up', () => {
		const index = { byName: new Map(), byValue: new Map([['24px', ['--space-3']]]), usedWith: new Map(), spaceBase: null };

		expect(tokenFor(index, '  24px ', 'padding')).toBe('--space-3');
	});

	it('answers null when no token has that value', () => {
		const index = { byName: new Map(), byValue: new Map([['24px', ['--space-3']]]), usedWith: new Map(), spaceBase: null };

		expect(tokenFor(index, '23px', 'padding')).toBeNull();
	});

	it('refuses a token whose only usage is a different kind of property', () => {
		// The exact bug this function exists to close: a spacing token and a
		// type property landing on the same number is a coincidence, not a
		// match, and an agent that trusts `tokenFor` here edits the wrong scale.
		const index = {
			byName: new Map(),
			byValue: new Map([['16px', ['--space-2']]]),
			usedWith: new Map([['--space-2', new Set(['padding'])]]),
			spaceBase: null,
		};

		expect(tokenFor(index, '16px', 'font-size')).toBeNull();
	});

	it('answers a margin question with a token only ever used in padding', () => {
		// Spacing is one scale regardless of which side of the box it names —
		// unlike the typography properties, margin/padding/gap share a pool.
		const index = {
			byName: new Map(),
			byValue: new Map([['16px', ['--space-2']]]),
			usedWith: new Map([['--space-2', new Set(['padding'])]]),
			spaceBase: null,
		};

		expect(tokenFor(index, '16px', 'margin')).toBe('--space-2');
	});

	it('does not let a token used only for line-height answer a font-size question', () => {
		// Both are typography properties, but a leading scale and a type scale
		// are conventionally different pools even when a number happens to land
		// on both — collapsing them would reopen the padding/font-size bug one
		// property group later.
		const index = {
			byName: new Map(),
			byValue: new Map([['18px', ['--leading-tight']]]),
			usedWith: new Map([['--leading-tight', new Set(['line-height'])]]),
			spaceBase: null,
		};

		expect(tokenFor(index, '18px', 'font-size')).toBeNull();
	});

	it('still matches a token nobody has used yet', () => {
		// No usage means no evidence either way, not evidence of the wrong
		// kind — silently refusing every unused token would be a regression:
		// today it matches by value alone, and it is the common case for the
		// exact finding this powers ("18px is hardcoded; --text-lg already
		// covers it" only fires for a token nobody referenced yet).
		const index = { byName: new Map(), byValue: new Map([['18px', ['--text-lg']]]), usedWith: new Map(), spaceBase: null };

		expect(tokenFor(index, '18px', 'font-size')).toBe('--text-lg');
		expect(tokenFor(index, '18px', 'margin')).toBe('--text-lg');
	});

	it('prefers a token with confirmed matching usage over an unused one sharing the value', () => {
		const index = {
			byName: new Map(),
			byValue: new Map([['18px', ['--text-lg', '--space-2']]]),
			usedWith: new Map([['--space-2', new Set(['margin-right'])]]),
			spaceBase: null,
		};

		expect(tokenFor(index, '18px', 'margin')).toBe('--space-2');
		// --text-lg still has no usage, so it remains the answer for font-size.
		expect(tokenFor(index, '18px', 'font-size')).toBe('--text-lg');
	});
});
