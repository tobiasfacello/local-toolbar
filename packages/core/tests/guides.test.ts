import { describe, expect, it } from 'vitest';
import { elementsAlong, snapPosition } from '../src/measure/guides.js';
import type { Rect } from '../src/measure/types.js';

const rect = (left: number, top: number, width = 100, height = 40): Rect => ({
	left,
	top,
	width,
	height,
});

describe('snapPosition', () => {
	it('snaps to a nearby element edge', () => {
		expect(snapPosition('vertical', 98, [rect(100, 0)], [])).toBe(100);
	});

	it('snaps to an element centre', () => {
		expect(snapPosition('vertical', 148, [rect(100, 0)], [])).toBe(150);
	});

	it('snaps to another guide', () => {
		expect(snapPosition('vertical', 242, [], [{ id: 'a', orientation: 'vertical', position: 240 }])).toBe(240);
	});

	it('leaves the position alone when nothing is close', () => {
		expect(snapPosition('vertical', 40, [rect(100, 0)], [])).toBe(40);
	});

	it('prefers the closest candidate', () => {
		expect(snapPosition('vertical', 103, [rect(100, 0), rect(104, 0)], [])).toBe(104);
	});
});

describe('elementsAlong', () => {
	it('reports which rects the guide touches and which miss', () => {
		const guide = { id: 'a', orientation: 'vertical' as const, position: 100 };

		expect(elementsAlong(guide, [rect(100, 0), rect(104, 60), rect(100, 120)])).toEqual([0, 2]);
	});
});
