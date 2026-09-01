import { describe, expect, it } from 'vitest';
import { containerGaps } from '../src/measure/container.js';

const withRect = <T extends Element>(element: T, rect: Partial<DOMRect>): T => {
	element.getBoundingClientRect = () =>
		({ left: 0, top: 0, width: 0, height: 0, ...rect }) as DOMRect;
	return element;
};

describe('containerGaps', () => {
	it('measures the space to each edge of the parent', () => {
		const parent = withRect(document.createElement('div'), {
			left: 0,
			top: 0,
			width: 400,
			height: 300,
		});
		const child = withRect(document.createElement('div'), {
			left: 50,
			top: 20,
			width: 200,
			height: 100,
		});
		parent.append(child);
		document.body.append(parent);

		const gaps = containerGaps(child);

		expect(gaps).toEqual({
			container: { left: 0, top: 0, width: 400, height: 300 },
			left: 50,
			top: 20,
			right: 150,
			bottom: 180,
		});
	});

	it('falls back to the viewport when the parent is the body', () => {
		const child = withRect(document.createElement('div'), {
			left: 10,
			top: 10,
			width: 100,
			height: 50,
		});
		document.body.append(child);

		const gaps = containerGaps(child);

		expect(gaps?.container.width).toBe(window.innerWidth);
		expect(gaps?.left).toBe(10);
	});

	it('returns null for an element with no parent', () => {
		expect(containerGaps(document.documentElement)).toBeNull();
	});
});
