import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	DEFAULT_ANCHOR,
	nearestAnchor,
	PILL_ANCHORS,
	readAnchor,
	writeAnchor,
} from '../src/ui/pill-position.js';

const VIEWPORT = { width: 900, height: 600 };

beforeEach(() => {
	localStorage.clear();
});

describe('nearestAnchor', () => {
	it('maps each third of the viewport to its own anchor', () => {
		// The grid is thirds: columns at 300 and 600, rows at 200 and 400.
		expect(nearestAnchor(50, 50, VIEWPORT)).toBe('top-left');
		expect(nearestAnchor(450, 50, VIEWPORT)).toBe('top');
		expect(nearestAnchor(850, 50, VIEWPORT)).toBe('top-right');
		expect(nearestAnchor(50, 300, VIEWPORT)).toBe('left');
		expect(nearestAnchor(850, 300, VIEWPORT)).toBe('right');
		expect(nearestAnchor(50, 550, VIEWPORT)).toBe('bottom-left');
		expect(nearestAnchor(450, 550, VIEWPORT)).toBe('bottom');
		expect(nearestAnchor(850, 550, VIEWPORT)).toBe('bottom-right');
	});

	it('sends the dead centre to the closer side', () => {
		// Dropped at 440,300 in a 900x600 the top and bottom edges are actually
		// nearer (300 each) than the left one (440). They still lose: a drop in
		// the middle must not land on the crowded bottom edge, and a vertical
		// pill belongs on a side.
		expect(nearestAnchor(440, 300, VIEWPORT)).toBe('left');
		expect(nearestAnchor(460, 300, VIEWPORT)).toBe('right');
	});

	it('breaks an exact centre tie toward the left', () => {
		expect(nearestAnchor(450, 300, VIEWPORT)).toBe('left');
	});

	it('clamps a point dragged outside the viewport', () => {
		expect(nearestAnchor(-200, -200, VIEWPORT)).toBe('top-left');
		expect(nearestAnchor(5000, 5000, VIEWPORT)).toBe('bottom-right');
	});

	it('never returns something outside the anchor list', () => {
		for (const x of [0, 1, 299, 300, 301, 599, 600, 601, 899, 900]) {
			for (const y of [0, 199, 200, 201, 399, 400, 401, 600]) {
				expect(PILL_ANCHORS).toContain(nearestAnchor(x, y, VIEWPORT));
			}
		}
	});
});

describe('the persisted anchor', () => {
	it('defaults to the bottom right corner', () => {
		expect(readAnchor()).toBe(DEFAULT_ANCHOR);
		expect(DEFAULT_ANCHOR).toBe('bottom-right');
	});

	it('round-trips through storage', () => {
		writeAnchor('left');
		expect(readAnchor()).toBe('left');
		expect(localStorage.getItem('local-toolbar:pill')).toBe('left');
	});

	it('falls back to the default when the stored value is not an anchor', () => {
		// A stale value from an older build, or someone editing storage by hand.
		// Returning it verbatim would put the pill at a position with no CSS.
		localStorage.setItem('local-toolbar:pill', 'somewhere-else');
		expect(readAnchor()).toBe(DEFAULT_ANCHOR);
	});

	it('survives storage that throws', () => {
		// Sandboxed iframe, Safari private mode. Losing a preference is fine;
		// taking the host page down over one is not.
		const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('denied');
		});
		const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('denied');
		});
		expect(readAnchor()).toBe(DEFAULT_ANCHOR);
		expect(() => writeAnchor('top')).not.toThrow();
		getItem.mockRestore();
		setItem.mockRestore();
	});
});
