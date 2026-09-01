import { describe, expect, it } from 'vitest';
import { familySprawl, nearMissSizes } from '../src/diagnostics/typography-audit.js';

describe('nearMissSizes', () => {
	it('reports two sizes a pixel or two apart', () => {
		expect(nearMissSizes([16, 15])).toEqual([{ a: 15, b: 16 }]);
	});

	it('says nothing about a real step in the scale', () => {
		expect(nearMissSizes([16, 24])).toEqual([]);
	});

	it('says nothing about the same size twice', () => {
		expect(nearMissSizes([16, 16])).toEqual([]);
	});

	it('reports each clashing pair once', () => {
		expect(nearMissSizes([16, 15, 16, 15])).toEqual([{ a: 15, b: 16 }]);
	});
});

describe('familySprawl', () => {
	it('says nothing about three families', () => {
		expect(familySprawl(['Inter', 'Georgia', 'monospace'])).toEqual([]);
	});

	it('reports every family once past the limit', () => {
		const found = familySprawl(['Inter', 'Georgia', 'monospace', 'Comic Sans', 'Inter']);

		expect(found).toEqual(['Inter', 'Georgia', 'monospace', 'Comic Sans']);
	});
});
