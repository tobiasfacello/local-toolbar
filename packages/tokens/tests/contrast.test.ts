import { describe, expect, it } from 'vitest';
import { contrastRatio, HALO_DARK, HALO_LIGHT, SELECTION } from '../src/index.js';

/** Backgrounds the overlay lands on in a host app it does not control. */
const HOST_BACKGROUNDS = ['#ffffff', '#f5f5f5', '#808080', '#161616', '#000000'];

describe('contrastRatio', () => {
	it('returns 21:1 for black on white', () => {
		expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
	});

	it('returns 1:1 for a colour against itself', () => {
		expect(contrastRatio('#c1ec13', '#c1ec13')).toBeCloseTo(1, 5);
	});

	it('is symmetric', () => {
		expect(contrastRatio('#c1ec13', '#161616')).toBeCloseTo(
			contrastRatio('#161616', '#c1ec13'),
			5,
		);
	});

	it('rejects malformed colours instead of returning nonsense', () => {
		expect(() => contrastRatio('#fff', '#000000')).toThrow();
	});
});

describe('dual halo visibility guarantee', () => {
	// The load-bearing test for decision D3. No solid colour clears 3:1 on every
	// host background; the halo pair does. If someone changes the halo colours
	// and the worst case drops below 4.5, the highlight becomes invisible on
	// some backgrounds and the build must fail rather than ship it.
	it('keeps at least one halo above 4.5:1 on every host background', () => {
		for (const background of HOST_BACKGROUNDS) {
			const best = Math.max(
				contrastRatio(HALO_DARK, background),
				contrastRatio(HALO_LIGHT, background),
			);
			expect(best, `background ${background}`).toBeGreaterThanOrEqual(4.5);
		}
	});

	it('documents that the selection colour alone is NOT sufficient', () => {
		const worst = Math.min(
			...HOST_BACKGROUNDS.map((background) => contrastRatio(SELECTION, background)),
		);
		expect(worst).toBeLessThan(3);
	});
});
