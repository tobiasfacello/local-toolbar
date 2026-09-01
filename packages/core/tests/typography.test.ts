import { beforeEach, describe, expect, it } from 'vitest';
import { readTokens } from '../src/measure/tokens.js';
import { readTypography } from '../src/measure/typography.js';

const styleSheet = (css: string): void => {
	const style = document.createElement('style');
	style.textContent = css;
	document.head.append(style);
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
