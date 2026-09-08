import { beforeEach, describe, expect, it } from 'vitest';
import { readTokens } from '../src/measure/tokens.js';
import { readTypography } from '../src/measure/typography.js';

const styleSheet = (css: string): void => {
	const style = document.createElement('style');
	style.textContent = css;
	document.head.append(style);
};

/**
 * Runs `read` against a document whose only sheet holds `css` one grouping
 * level down, the way `@layer` holds it.
 *
 * `@layer` itself cannot appear here: jsdom's CSS parser fails on it and drops
 * the entire sheet, so there would be nothing to walk. The block is assembled
 * instead from real rules plus a stand-in that carries them, which is all the
 * walk looks at — a rule with `cssRules` on it.
 */
const nested = <T>(css: string, read: () => T): T => {
	const style = document.createElement('style');
	style.textContent = css;
	document.head.append(style);
	const inner = Array.from(document.styleSheets[0].cssRules);
	style.remove();
	Object.defineProperty(document, 'styleSheets', {
		value: [{ cssRules: [{ cssRules: inner }] }],
		configurable: true,
	});
	try {
		return read();
	} finally {
		delete (document as unknown as { styleSheets?: StyleSheetList }).styleSheets;
	}
};

describe('readTypography', () => {
	beforeEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
	});

	it('reports the computed values', () => {
		const element = document.createElement('p');
		element.style.fontSize = '18px';
		element.style.fontWeight = '600';
		document.body.append(element);

		const type = readTypography(element, readTokens());

		expect(type.fontSize.value).toBe('18px');
		expect(type.fontWeight.value).toBe('600');
	});

	it('names the token a value came through', () => {
		styleSheet(':root { --text-lg: 18px; } .title { font-size: var(--text-lg); }');
		const element = document.createElement('p');
		element.className = 'title';
		document.body.append(element);

		expect(readTypography(element, readTokens()).fontSize.via).toBe('--text-lg');
	});

	it('names a token that matches a hardcoded value', () => {
		styleSheet(':root { --text-lg: 18px; } .title { font-size: 18px; }');
		const element = document.createElement('p');
		element.className = 'title';
		document.body.append(element);

		const size = readTypography(element, readTokens()).fontSize;
		expect(size.via).toBeNull();
		expect(size.matches).toBe('--text-lg');
	});

	it('names a rem-declared token that matches a hardcoded px value', () => {
		// The shape Tailwind v4 puts on every page: the scale is authored in rem
		// and `getComputedStyle` answers px, so an index that keeps the authored
		// unit makes this — the auditor's headline finding — unreachable.
		styleSheet(':root { --text-base: 1rem; } .title { font-size: 16px; }');
		const element = document.createElement('p');
		element.className = 'title';
		document.body.append(element);

		const size = readTypography(element, readTokens()).fontSize;
		expect(size.via).toBeNull();
		expect(size.matches).toBe('--text-base');
	});

	it('leaves matches null when the value is genuinely off-scale', () => {
		styleSheet(':root { --text-lg: 18px; } .title { font-size: 19px; }');
		const element = document.createElement('p');
		element.className = 'title';
		document.body.append(element);

		expect(readTypography(element, readTokens()).fontSize.matches).toBeNull();
	});

	it('inherits the token from an ancestor when the element declares nothing', () => {
		styleSheet(':root { --text-lg: 18px; } .wrapper { font-size: var(--text-lg); }');
		const wrapper = document.createElement('div');
		wrapper.className = 'wrapper';
		const element = document.createElement('span');
		wrapper.append(element);
		document.body.append(wrapper);

		expect(readTypography(element, readTokens()).fontSize.via).toBe('--text-lg');
	});

	it('lets a literal inline style outrank a token rule that also matches', () => {
		styleSheet(':root { --text-lg: 18px; } .title { font-size: var(--text-lg); }');
		const element = document.createElement('p');
		element.className = 'title';
		element.style.fontSize = '20px';
		document.body.append(element);

		const size = readTypography(element, readTokens()).fontSize;
		expect(size.value).toBe('20px');
		expect(size.via).toBeNull();
	});

	it('lets a higher-specificity literal outrank a lower-specificity token rule', () => {
		styleSheet(
			':root { --text-lg: 18px; } #hero.title { font-size: 20px; } .title { font-size: var(--text-lg); }',
		);
		const element = document.createElement('p');
		element.id = 'hero';
		element.className = 'title';
		document.body.append(element);

		expect(readTypography(element, readTokens()).fontSize.via).toBeNull();
	});

	it('stops the ancestor walk at a nearer literal instead of a farther token', () => {
		styleSheet(
			':root { --text-lg: 18px; } .outer { font-size: var(--text-lg); } .inner { font-size: 20px; }',
		);
		const outer = document.createElement('div');
		outer.className = 'outer';
		const inner = document.createElement('div');
		inner.className = 'inner';
		const element = document.createElement('span');
		inner.append(element);
		outer.append(inner);
		document.body.append(outer);

		expect(readTypography(element, readTokens()).fontSize.via).toBeNull();
	});

	it('resolves a token through a rule nested one grouping level down, as @layer nests it', () => {
		// Tailwind v4 puts every rule inside `@layer`. A walk that discarded those
		// resolved `via` to null across the entire ecosystem, and the typography
		// audit then reported CSS that already reaches the token through `var()` as
		// hardcoded — telling an agent to fix what is not broken.
		const element = document.createElement('p');
		element.className = 'title';
		document.body.append(element);

		const type = nested(':root { --text-lg: 18px; } .title { font-size: var(--text-lg); }', () =>
			readTypography(element, readTokens()),
		);

		expect(type.fontSize.via).toBe('--text-lg');
	});

	it('captures the own text of the element as a sample', () => {
		const element = document.createElement('p');
		element.textContent = 'Sobre mí';
		document.body.append(element);

		expect(readTypography(element, readTokens()).sample).toBe('Sobre mí');
	});

	it('truncates a long sample', () => {
		const element = document.createElement('p');
		element.textContent = 'x'.repeat(80);
		document.body.append(element);

		expect(readTypography(element, readTokens()).sample).toHaveLength(41);
	});
});
