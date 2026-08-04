/**
 * Ported verbatim from the portfolio design system (`portfolio/src/index.css`).
 * These are the values the overlay shares with the rest of the visual identity.
 */
export const palette = {
	dark: {
		text: '#f2e8ea',
		background: '#0a0b04',
		primary: '#c5c7bc',
		secondary: '#444738',
		accent: '#dddfd8',
		overlaySolid: '#27291e',
		neutral05: 'rgba(242, 232, 234, 0.05)',
		neutral15: 'rgba(242, 232, 234, 0.15)',
		glassBg: 'rgba(197, 199, 188, 0.05)',
		glassBorderStart: 'rgba(197, 199, 188, 0.10)',
		glassBorderEnd: 'rgba(197, 199, 188, 0)',
	},
	light: {
		text: '#1a1b14',
		background: '#f2ede8',
		primary: '#5a5d4e',
		secondary: '#6a6d5e',
		accent: '#444738',
		overlaySolid: '#aeada3',
		neutral05: 'rgba(10, 11, 4, 0.05)',
		neutral15: 'rgba(10, 11, 4, 0.15)',
		glassBg: 'rgba(10, 11, 4, 0.04)',
		glassBorderStart: 'rgba(10, 11, 4, 0.08)',
		glassBorderEnd: 'rgba(10, 11, 4, 0)',
	},
} as const;

/**
 * The accent, taken from the palette rather than invented.
 *
 * It used to be `#c1ec13` — a saturated lime chosen to shout. It does not
 * belong to the design system, and next to the olive palette it was the one
 * thing that looked bolted on. This is `palette.dark.primary`, the colour the
 * naming dictionaries call *kangaroo*.
 *
 * Visibility does NOT come from this colour, which is why dropping the
 * saturation is safe. Measured against white, near-white, mid grey, near-black
 * and black, its worst case is 1.57:1 (against near-white, #f5f5f5 — white
 * itself is a close second at 1.71:1). See HALO_DARK / HALO_LIGHT for what
 * actually makes the highlight visible.
 */
export const SELECTION = palette.dark.primary;

/**
 * The highlight stroke is flanked by both halos. On any background at least one
 * of them clears 4.5:1, which is what makes the ring visible over host UI whose
 * colours we cannot know. Guarded by tests/contrast.test.ts.
 */
export const HALO_DARK = '#000000';
export const HALO_LIGHT = '#ffffff';
