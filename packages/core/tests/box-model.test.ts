import { describe, expect, it } from 'vitest';
import { readBoxModel } from '../src/measure/box-model.js';

/** jsdom computes no layout, so the rect is stubbed and the styles are real. */
const elementWith = (styles: Record<string, string>, rect: Partial<DOMRect> = {}) => {
	const element = document.createElement('div');
	for (const [property, value] of Object.entries(styles)) {
		element.style.setProperty(property, value);
	}
	document.body.append(element);
	element.getBoundingClientRect = () =>
		({ x: 10, y: 20, left: 10, top: 20, width: 200, height: 100, right: 210, bottom: 120 }) as DOMRect;
	return element;
};

describe('readBoxModel', () => {
	it('nests the four rects from outside in', () => {
		const element = elementWith({
			margin: '8px',
			'border-width': '2px',
			'border-style': 'solid',
			padding: '12px',
		});

		const box = readBoxModel(element);

		expect(box.margin).toEqual({ left: 2, top: 12, width: 216, height: 116 });
		expect(box.border).toEqual({ left: 10, top: 20, width: 200, height: 100 });
		expect(box.padding).toEqual({ left: 12, top: 22, width: 196, height: 96 });
		expect(box.content).toEqual({ left: 24, top: 34, width: 172, height: 72 });
	});

	it('reports the edges that produced each rect', () => {
		const element = elementWith({
			'margin-top': '4px',
			'padding-left': '16px',
			'border-bottom-width': '3px',
			'border-style': 'solid',
		});

		const box = readBoxModel(element);

		expect(box.edges.margin.top).toBe(4);
		expect(box.edges.padding.left).toBe(16);
		expect(box.edges.border.bottom).toBe(3);
	});

	it('never produces a negative dimension', () => {
		const element = elementWith({ padding: '400px' });

		const box = readBoxModel(element);

		expect(box.content.width).toBe(0);
		expect(box.content.height).toBe(0);
	});
});
