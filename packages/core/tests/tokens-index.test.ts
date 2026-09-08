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
 * supplied to have anything to ask.
 */
const view = (matches: (query: string) => boolean): Window =>
	({ matchMedia: (query: string) => ({ matches: matches(query) }) }) as unknown as Window;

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
		const index = { byName: new Map(), byValue: new Map([['24px', ['--space-3']]]), usedWith: new Map() };

		expect(tokenFor(index, '24px', 'padding')).toBe('--space-3');
	});

	it('normalises whitespace before looking up', () => {
		const index = { byName: new Map(), byValue: new Map([['24px', ['--space-3']]]), usedWith: new Map() };

		expect(tokenFor(index, '  24px ', 'padding')).toBe('--space-3');
	});

	it('answers null when no token has that value', () => {
		const index = { byName: new Map(), byValue: new Map([['24px', ['--space-3']]]), usedWith: new Map() };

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
		};

		expect(tokenFor(index, '18px', 'font-size')).toBeNull();
	});

	it('still matches a token nobody has used yet', () => {
		// No usage means no evidence either way, not evidence of the wrong
		// kind — silently refusing every unused token would be a regression:
		// today it matches by value alone, and it is the common case for the
		// exact finding this powers ("18px is hardcoded; --text-lg already
		// covers it" only fires for a token nobody referenced yet).
		const index = { byName: new Map(), byValue: new Map([['18px', ['--text-lg']]]), usedWith: new Map() };

		expect(tokenFor(index, '18px', 'font-size')).toBe('--text-lg');
		expect(tokenFor(index, '18px', 'margin')).toBe('--text-lg');
	});

	it('prefers a token with confirmed matching usage over an unused one sharing the value', () => {
		const index = {
			byName: new Map(),
			byValue: new Map([['18px', ['--text-lg', '--space-2']]]),
			usedWith: new Map([['--space-2', new Set(['margin-right'])]]),
		};

		expect(tokenFor(index, '18px', 'margin')).toBe('--space-2');
		// --text-lg still has no usage, so it remains the answer for font-size.
		expect(tokenFor(index, '18px', 'font-size')).toBe('--text-lg');
	});
});
