import { beforeEach, describe, expect, it } from 'vitest';
import {
	buildSelector,
	previewSimilarity,
	resolveAnchor,
	SIMILARITY_THRESHOLD,
} from '../src/comments/anchor.js';
import { previewElement } from '../src/engine/preview.js';

const render = (html: string): void => {
	document.body.innerHTML = html;
};

describe('buildSelector', () => {
	beforeEach(() => render(''));

	it('stops at the nearest id, which the author named on purpose', () => {
		render('<div id="main"><section><p>hi</p></section></div>');
		const target = document.querySelector('p') as Element;
		expect(buildSelector(target)).toBe('#main > section:nth-of-type(1) > p:nth-of-type(1)');
	});

	it('prefers data-testid over positional matching', () => {
		render('<div><span data-testid="price">9</span></div>');
		const target = document.querySelector('span') as Element;
		expect(buildSelector(target)).toContain('span[data-testid="price"]');
	});

	it('never uses classes, which change with the next build', () => {
		// Under CSS-in-JS or Tailwind's JIT a class is a content hash. Anchoring to
		// one produces a selector that breaks on the next `pnpm dev`.
		render('<div class="css-1x2y3z"><p class="text-sm_a8f">hi</p></div>');
		const target = document.querySelector('p') as Element;
		expect(buildSelector(target)).not.toContain('css-1x2y3z');
		expect(buildSelector(target)).not.toContain('text-sm_a8f');
	});

	it('ignores ids React generated, which differ on every mount', () => {
		render('<div id=":r0:"><p>hi</p></div>');
		const target = document.querySelector('p') as Element;
		expect(buildSelector(target)).not.toContain(':r0:');
		expect(buildSelector(target)).toContain('body');
	});

	it('counts position among siblings of the same tag only', () => {
		render('<ul><li>a</li><span>x</span><li>b</li></ul>');
		const second = document.querySelectorAll('li')[1] as Element;
		expect(buildSelector(second)).toContain('li:nth-of-type(2)');
	});

	it('reaches body when nothing above is identifiable', () => {
		render('<div><p>hi</p></div>');
		const target = document.querySelector('p') as Element;
		expect(buildSelector(target).startsWith('body >')).toBe(true);
	});

	it('produces a selector that finds the element again', () => {
		render('<div id="root"><section><article><h2>Title</h2></article></section></div>');
		const target = document.querySelector('h2') as Element;
		expect(document.querySelector(buildSelector(target))).toBe(target);
	});
});

describe('previewSimilarity', () => {
	it('is 1 for identical previews', () => {
		expect(previewSimilarity('<p>hi</p>', '<p>hi</p>')).toBe(1);
	});

	it('stays high when only an attribute drifted', () => {
		const before = '<button class="btn primary">Save</button>';
		const after = '<button class="btn secondary">Save</button>';
		expect(previewSimilarity(before, after)).toBeGreaterThan(SIMILARITY_THRESHOLD);
	});

	it('collapses when the element is unrelated', () => {
		expect(
			previewSimilarity('<h2>Sobre mí</h2>', '<img src="hero.png" />'),
		).toBeLessThan(SIMILARITY_THRESHOLD);
	});
});

describe('resolveAnchor', () => {
	beforeEach(() => render(''));

	it('finds the element the comment was left on', () => {
		render('<div id="a"><p>Original text</p></div>');
		const target = document.querySelector('p') as Element;
		const selector = buildSelector(target);
		expect(resolveAnchor(selector, previewElement(target))).toBe(target);
	});

	it('reports gone when nothing matches', () => {
		render('<div id="a"></div>');
		expect(resolveAnchor('#a > p:nth-of-type(1)', '<p>gone</p>')).toBe(null);
	});

	it('refuses an element that no longer resembles the original', () => {
		// The selector still matches after a refactor, but it now points at
		// something else. Re-anchoring here would move the comment onto unrelated
		// markup without telling anyone.
		render('<div id="a"><img src="hero.png" alt="Hero" /></div>');
		expect(
			resolveAnchor('#a > img:nth-of-type(1)', '<p>Reemplazar el font-size del titulo</p>'),
		).toBe(null);
	});

	it('treats an unparseable selector as an orphan rather than throwing', () => {
		render('<div id="a"></div>');
		expect(() => resolveAnchor('>>> not a selector', '<p>x</p>')).not.toThrow();
		expect(resolveAnchor('>>> not a selector', '<p>x</p>')).toBe(null);
	});
});
