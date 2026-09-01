import { describe, expect, it } from 'vitest';
import { relate } from '../src/measure/distance.js';
import type { Rect } from '../src/measure/types.js';

const rect = (left: number, top: number, width = 100, height = 50): Rect => ({
	left,
	top,
	width,
	height,
});

describe('relate', () => {
	it('measures the horizontal gap between separated rects', () => {
		const relation = relate(rect(0, 0), rect(140, 0));

		expect(relation.horizontal).toMatchObject({ axis: 'horizontal', value: 40, from: 100, to: 140 });
		expect(relation.vertical).toBeNull();
		expect(relation.overlapping).toBe(false);
	});

	it('measures the vertical gap regardless of which rect comes first', () => {
		const below = relate(rect(0, 0), rect(0, 80));
		const above = relate(rect(0, 80), rect(0, 0));

		expect(below.vertical?.value).toBe(30);
		expect(above.vertical?.value).toBe(30);
	});

	it('reports overlap instead of inventing a gap', () => {
		const relation = relate(rect(0, 0), rect(20, 10));

		expect(relation.overlapping).toBe(true);
		expect(relation.horizontal).toBeNull();
		expect(relation.vertical).toBeNull();
	});

	it('finds exact edge alignments', () => {
		const relation = relate(rect(0, 0), rect(0, 200));

		const edges = relation.alignments.map((entry) => entry.edge);
		expect(edges).toContain('left');
		expect(edges).toContain('right');
		expect(edges).toContain('center-x');
		expect(relation.alignments.every((entry) => entry.offBy === 0)).toBe(true);
	});

	it('reports a near miss with the amount it is off by', () => {
		const relation = relate(rect(0, 0), rect(3, 200));

		const left = relation.alignments.find((entry) => entry.edge === 'left');
		expect(left?.offBy).toBe(3);
	});

	it('drops alignments past the tolerance rather than reporting a huge offset', () => {
		const relation = relate(rect(0, 0), rect(60, 200));

		expect(relation.alignments.find((entry) => entry.edge === 'left')).toBeUndefined();
	});
});
