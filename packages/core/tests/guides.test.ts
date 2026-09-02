import { describe, expect, it } from 'vitest';
import { elementsAlong, guideOffset, snapPosition } from '../src/measure/guides.js';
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

describe('guideOffset', () => {
	const vertical = { id: 'a', orientation: 'vertical' as const, position: 100 };
	const horizontal = { id: 'a', orientation: 'horizontal' as const, position: 100 };

	it('is exactly zero for an element flush with the guide', () => {
		expect(guideOffset(vertical, rect(100, 0))).toBe(0);
	});

	it('rounds a sub-pixel offset down to zero rather than reporting it', () => {
		// getBoundingClientRect()-shaped noise: 0.3px off is a rounding artefact,
		// not a real miss — a naive `=== 0` check in a caller would report this
		// as misaligned, which is exactly the trap the brief warned about.
		expect(guideOffset(vertical, rect(100.3, 0))).toBe(0);
	});

	it('reports a real miss as its raw distance, not rounded away', () => {
		expect(guideOffset(vertical, rect(104, 0))).toBe(4);
	});

	it('picks the closest of the edge and centre candidates', () => {
		// left=100 (off by 20), right=200 (off by 80), centre=150 (off by 30):
		// the edge is the closest of the three, so that is what must come back —
		// not the centre, and not an average of the candidates.
		expect(guideOffset({ id: 'a', orientation: 'vertical', position: 120 }, rect(100, 0))).toBe(20);
	});

	it('reads the perpendicular axis for a horizontal guide', () => {
		// top=0 (off by 100), bottom=40 (off by 60), centre=20 (off by 80): the
		// bottom edge is closest. A vertical-axis implementation reused by
		// mistake would read left/right/centre-x instead and answer differently.
		expect(guideOffset(horizontal, rect(0, 0))).toBe(60);
	});

	it('honours a custom tolerance instead of the 0.5px default', () => {
		expect(guideOffset(vertical, rect(102, 0), 5)).toBe(0);
		expect(guideOffset(vertical, rect(102, 0), 1)).toBe(2);
	});
});
