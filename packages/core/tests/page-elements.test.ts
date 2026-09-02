import { afterEach, describe, expect, it } from 'vitest';
import { pageElements } from '../src/engine/page-elements.js';

afterEach(() => {
	document.body.innerHTML = '';
});

describe('pageElements', () => {
	it('lists every element under root', () => {
		document.body.innerHTML = '<div><span></span></div><p></p>';
		const host = document.createElement('div');

		const found = pageElements(document.body, host);

		expect(found.map((element) => element.tagName)).toEqual(['DIV', 'SPAN', 'P']);
	});

	it('excludes the host element itself', () => {
		document.body.innerHTML = '';
		const host = document.createElement('div');
		document.body.append(host);

		expect(pageElements(document.body, host)).toEqual([]);
	});

	it('excludes everything nested inside the host, not just the host node', () => {
		document.body.innerHTML = '';
		const host = document.createElement('div');
		const nested = document.createElement('span');
		host.append(nested);
		const outside = document.createElement('p');
		document.body.append(host, outside);

		const found = pageElements(document.body, host);

		expect(found).toEqual([outside]);
	});
});
