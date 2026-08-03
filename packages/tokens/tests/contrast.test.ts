import { describe, expect, it } from 'vitest';
import { contrastRatio, HALO_DARK, HALO_LIGHT, palette, SELECTION } from '../src/index.js';

/** Backgrounds the overlay lands on in a host app it does not control. */
const HOST_BACKGROUNDS = ['#ffffff', '#f5f5f5', '#808080', '#161616', '#000000'];

describe('contrastRatio', () => {
	it('returns 21:1 for black on white', () => {
		expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
	});

	it('returns 1:1 for a colour against itself', () => {
		expect(contrastRatio('#c5c7bc', '#c5c7bc')).toBeCloseTo(1, 5);
	});

	it('is symmetric', () => {
		expect(contrastRatio('#c5c7bc', '#161616')).toBeCloseTo(
			contrastRatio('#161616', '#c5c7bc'),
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

describe('the accent belongs to the palette', () => {
	// SELECTION used to be an invented colour. Tying it to the palette is what
	// keeps a future edit from silently reintroducing one: if someone changes
	// the accent without changing the design system, this fails.
	it('is the portfolio primary, not a colour of our own', () => {
		expect(SELECTION).toBe(palette.dark.primary);
	});
});
