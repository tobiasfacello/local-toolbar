import { beforeEach, describe, expect, it } from 'vitest';
import { readTokens } from '../src/measure/tokens.js';
import { readStyleRules, readTypography, specificityOf } from '../src/measure/typography.js';

/**
 * A view whose computed font size is `size` for every element.
 *
 * jsdom resolves no inheritance through `getComputedStyle` — an element that
 * inherits its size reads back `""` — so the one thing these tests are about,
 * a real value with no declaration behind it, has to come from a stand-in for
 * the engine.
 */
const computing = (size: string): Window =>
	({
		document,
		getComputedStyle: () => ({
			getPropertyValue: (property: string) => (property === 'font-size' ? size : ''),
		}),
	}) as unknown as Window;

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

	it('lets a class win over the preflight selector list competing with it', () => {
		// Tailwind v4's preflight resets form controls with a selector *list*:
		// `button, input, select, optgroup, textarea, ::file-selector-button {
		// font: inherit }`, which Chrome expands into a readable `font-size:
		// inherit`. Summed across the commas that list scored 105 against
		// `.text-sm`'s 100, so the literal won the simulated cascade and the
		// audit told every correctly-sized button to replace `var(--text-sm)`
		// with `var(--text-sm)`.
		//
		// Spelled here the way Bootstrap's reboot spells the same reset, because
		// jsdom throws on `::file-selector-button` in `matches()` and would skip
		// the rule altogether — see the `specificityOf` tests below for the v4
		// selector itself.
		styleSheet(':root { --text-sm: 0.875rem; }');
		styleSheet("button, [type='button'], [type='reset'], [type='submit'] { font-size: inherit; }");
		styleSheet('.text-sm { font-size: var(--text-sm); }');
		const element = document.createElement('button');
		element.className = 'text-sm';
		element.textContent = 'Guardar';
		document.body.append(element);

		const size = readTypography(element, readTokens()).fontSize;

		expect(size.via).toBe('--text-sm');
		expect(size.matches).toBeNull();
	});

	it('lets the class the developer wrote win over a plugin rule wrapped in :where()', () => {
		// `@tailwindcss/typography` writes `.prose :where(p)`, and scored as a
		// class plus its argument that rule beat the `.text-sm` sitting on the same
		// paragraph: `via` resolved to null and the audit offered a token for a
		// value that already comes through one. Per the spec `:where()` adds
		// nothing, so the two rules tie on `.prose`/`.text-sm` and the later one —
		// the utility, which any framework emits last — wins.
		styleSheet(':root { --text-sm: 0.875rem; }');
		styleSheet('.prose :where(p) { font-size: 16px; }');
		styleSheet('.text-sm { font-size: var(--text-sm); }');
		const article = document.createElement('div');
		article.className = 'prose';
		const element = document.createElement('p');
		element.className = 'text-sm';
		article.append(element);
		document.body.append(article);

		expect(readTypography(element, readTokens()).fontSize.via).toBe('--text-sm');
	});

	it('names a token only where the element itself declares the value', () => {
		// Both paragraphs compute to 16px and both would match `--text-base`, and
		// only one of them has anything an agent could edit: the other inherits. The
		// pair is one test because either half alone is passed by a broken
		// implementation — the first by today's, which reports both, and the second
		// by one that has gone silent altogether.
		styleSheet(':root { --text-base: 16px; } body { font-size: 16px; } .own { font-size: 16px; }');
		const inherited = document.createElement('p');
		const own = document.createElement('p');
		own.className = 'own';
		document.body.append(inherited, own);
		const index = readTokens();
		const rules = readStyleRules(document, window);

		expect(readTypography(own, index, computing('16px'), rules).fontSize.matches).toBe('--text-base');
		expect(readTypography(inherited, index, computing('16px'), rules).fontSize.matches).toBeNull();
	});

	it('names no token for a value the user agent supplied', () => {
		// The other half of the same absence, and the one this codebase used to file
		// as separate work: nothing in the page's CSS mentions a font size at all,
		// so the 16px on screen came out of the browser and there is no declaration
		// anywhere to replace with the token's name.
		styleSheet(':root { --text-base: 16px; }');
		const element = document.createElement('p');
		document.body.append(element);

		expect(readTypography(element, readTokens(), computing('16px'), []).fontSize.matches).toBeNull();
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

describe('specificityOf', () => {
	beforeEach(() => {
		document.body.replaceChildren();
	});

	const button = (): Element => {
		const element = document.createElement('button');
		document.body.append(element);
		return element;
	};

	it('scores a selector list per selector rather than summing across the commas', () => {
		// Tailwind v4's preflight, verbatim. Summed it scores 105 — five element
		// names plus the pseudo-element counted as a class — and beats a `.text-sm`
		// that any of those controls is also using. Against a `<button>` the only
		// selector that decides anything is `button`.
		expect(
			specificityOf('button, input, select, optgroup, textarea, ::file-selector-button', button()),
		).toBe(1);
	});

	it('counts a pseudo-element in the element column, not the class column', () => {
		expect(specificityOf('button::file-selector-button', button())).toBe(2);
		expect(specificityOf('p:first-line', button())).toBe(2);
	});

	it('does not split a comma that belongs to a selector rather than to the list', () => {
		// `:is(.a, .b)` split on its own comma leaves two fragments that parse as
		// nothing, and the score then describes neither selector.
		const span = document.createElement('span');
		span.className = 'a';
		span.title = 'a,b';
		document.body.append(span);

		// One class, per the spec: `:is()` is worth its most specific argument and
		// nothing of its own, so both arguments being classes makes the whole
		// selector one class.
		expect(specificityOf(':is(.a, .b), .other', span)).toBe(100);
		expect(specificityOf('[title="a,b"], .other', span)).toBe(100);
	});

	const span = (): Element => {
		const element = document.createElement('span');
		element.className = 'a';
		document.body.append(element);
		return element;
	};

	it('scores @tailwindcss/typography by the spec instead of summing the arguments', () => {
		// Verbatim from the plugin. Summed it scored 600 — six things counted as
		// classes — where the spec makes it one class: `:where()` contributes
		// nothing and `:not()` here holds only a `:where()`. At 600 it beat the
		// `.text-sm` on the same paragraph and inverted the cascade.
		expect(
			specificityOf('.prose :where(p):not(:where([class~="not-prose"],[class~="not-prose"] *))', span()),
		).toBe(100);
	});

	it('gives :where() nothing of its own, whatever it holds', () => {
		expect(specificityOf(':where(.a, #b)', span())).toBe(0);
	});

	it('takes the most specific argument of :is(), not the sum of them', () => {
		expect(specificityOf(':is(.a, #b)', span())).toBe(10000);
	});

	it('recurses, so a :where() nested in a :not() still contributes nothing', () => {
		expect(specificityOf(':not(:where(.a, .b))', span())).toBe(0);
	});

	it('counts an attribute selector once, whatever its value looks like', () => {
		// `::a`/`::b` inside the value were counted a second time as
		// pseudo-elements, which took the class column negative — and a negative
		// score never cleared `specificityOf`'s `-1` sentinel, so the selector that
		// actually matched was discarded and a `#nope` that matches nothing decided
		// the score. Flooring the column at zero kept the match but still answered
		// 2, from an element column the string had no business reaching. One
		// left-to-right pass consumes the value as part of the attribute selector,
		// which is the single class the spec says it is.
		const element = span();
		element.setAttribute('title', '::a ::b');

		expect(specificityOf('[title="::a ::b"], #nope', element)).toBe(100);
	});

	it('counts an escaped character as part of the identifier, not as a second marker', () => {
		// Every one of these is a single class. Counting the escaped `:` and `.` as
		// an extra pseudo-class or class scored the whole of Tailwind's variant and
		// arbitrary-value vocabulary 100 too high per escape, which is enough to
		// beat a hand-written `.card { font-size: 14px }` and make `via` resolve to
		// the wrong declaration — the audit then reporting CSS that already goes
		// through the token as hardcoded.
		const element = span();

		expect(specificityOf('.md\\:text-sm', element)).toBe(100);
		expect(specificityOf('.text-\\[13px\\]', element)).toBe(100);
		expect(specificityOf('.p-2\\.5', element)).toBe(100);
		expect(specificityOf('.lg\\:hover\\:text-xl', element)).toBe(100);
		expect(specificityOf('.hover\\:text-red-500:hover', element)).toBe(200);
	});

	it('falls back to the highest selector in the list when none of them match', () => {
		// A list of pseudo-elements matches nothing by definition, and a selector
		// this engine cannot parse is indistinguishable from one that does not
		// apply. Either way the answer stays per-selector, which is the half of
		// this that was wrong.
		expect(specificityOf('::before, ::after', button())).toBe(1);
	});
});
