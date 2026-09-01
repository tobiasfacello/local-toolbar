import { beforeEach, describe, expect, it } from 'vitest';
import { readTokens, tokenFor } from '../src/measure/tokens.js';

const styleSheet = (css: string): void => {
	const style = document.createElement('style');
	style.textContent = css;
	document.head.append(style);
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

	it('keeps every token that shares a value', () => {
		styleSheet(':root { --space-3: 24px; --gap-md: 24px; }');

		expect(readTokens().byValue.get('24px')).toEqual(['--space-3', '--gap-md']);
	});

	it('ignores declarations that are not custom properties', () => {
		styleSheet(':root { --space-3: 24px; color: red; }');

		expect(readTokens().byName.size).toBe(1);
	});

	it('survives a stylesheet it cannot read', () => {
		styleSheet(':root { --space-3: 24px; }');
		const blocked = document.createElement('style');
		document.head.append(blocked);
		Object.defineProperty(blocked, 'sheet', {
			get: () => ({
				get cssRules(): CSSRuleList {
					throw new DOMException('cross-origin');
				},
			}),
		});

		expect(readTokens().byName.get('--space-3')).toBe('24px');
	});
});

describe('tokenFor', () => {
	it('names the token that explains a value', () => {
		const index = { byName: new Map(), byValue: new Map([['24px', ['--space-3']]]) };

		expect(tokenFor(index, '24px')).toBe('--space-3');
	});

	it('normalises whitespace before looking up', () => {
		const index = { byName: new Map(), byValue: new Map([['24px', ['--space-3']]]) };

		expect(tokenFor(index, '  24px ')).toBe('--space-3');
	});

	it('answers null when no token has that value', () => {
		const index = { byName: new Map(), byValue: new Map([['24px', ['--space-3']]]) };

		expect(tokenFor(index, '23px')).toBeNull();
	});
});
