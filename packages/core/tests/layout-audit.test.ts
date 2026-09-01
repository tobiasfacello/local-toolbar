import { describe, expect, it } from 'vitest';
import { inconsistentGaps, nearMissAlignments, offScaleValues } from '../src/diagnostics/layout.js';
import type { Rect } from '../src/measure/types.js';

const rect = (left: number, top: number, width = 100, height = 40): Rect => ({
	left,
	top,
	width,
	height,
});

describe('nearMissAlignments', () => {
	it('reports siblings that miss an alignment by a little', () => {
		const found = nearMissAlignments([rect(0, 0), rect(3, 60)]);

		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({ edge: 'left', offBy: 3, indexA: 0, indexB: 1 });
	});

	it('says nothing about an exact alignment', () => {
		expect(nearMissAlignments([rect(0, 0), rect(0, 60)])).toEqual([]);
	});

	it('says nothing when they are simply in different places', () => {
		expect(nearMissAlignments([rect(0, 0), rect(60, 60)])).toEqual([]);
	});

	it('ignores a sub-pixel difference, which is a rounding artefact', () => {
		expect(nearMissAlignments([rect(0, 0), rect(0.3, 60)])).toEqual([]);
	});
});

describe('inconsistentGaps', () => {
	it('reports a gap that nearly matches its neighbours', () => {
		// Gaps of 24, 22, 24 down a column.
		const found = inconsistentGaps([rect(0, 0), rect(0, 64), rect(0, 126), rect(0, 190)]);

		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({ axis: 'vertical', value: 22, expected: 24 });
	});

	it('says nothing when every gap is equal', () => {
		expect(inconsistentGaps([rect(0, 0), rect(0, 64), rect(0, 128)])).toEqual([]);
	});

	it('says nothing about a deliberate hierarchy', () => {
		// 24 then 80: nobody typed 80 meaning 24.
		expect(inconsistentGaps([rect(0, 0), rect(0, 64), rect(0, 184)])).toEqual([]);
	});

	it('needs three children before a gap has neighbours to disagree with', () => {
		expect(inconsistentGaps([rect(0, 0), rect(0, 64)])).toEqual([]);
	});
});

describe('offScaleValues', () => {
	const index = { byName: new Map(), byValue: new Map([['24px', ['--space-3']]]) };

	it('reports a padding that matches no token', () => {
		const found = offScaleValues({ top: 22, right: 0, bottom: 0, left: 0 }, 'padding', index);

		expect(found).toEqual([{ side: 'top', property: 'padding', value: '22px' }]);
	});

	it('says nothing about a value that is a token', () => {
		expect(offScaleValues({ top: 24, right: 0, bottom: 0, left: 0 }, 'padding', index)).toEqual([]);
	});

	it('says nothing about zero, which is never a token violation', () => {
		expect(offScaleValues({ top: 0, right: 0, bottom: 0, left: 0 }, 'padding', index)).toEqual([]);
	});

	it('says nothing at all when the page declares no tokens', () => {
		const empty = { byName: new Map(), byValue: new Map() };

		expect(offScaleValues({ top: 22, right: 0, bottom: 0, left: 0 }, 'padding', empty)).toEqual([]);
	});
});
