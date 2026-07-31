import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hitTest } from '../src/engine/hit-test.js';

// jsdom does not implement elementsFromPoint at all, so it has to be defined
// before it can be stubbed. What is under test here is the filtering of our own
// nodes out of the stack, not the browser's hit-testing.
const stubElementsFromPoint = (stack: Element[]) => {
	Object.defineProperty(document, 'elementsFromPoint', {
		value: () => stack,
		writable: true,
		configurable: true,
	});
};

describe('hitTest', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
		vi.restoreAllMocks();
	});

	it('returns the topmost element when nothing is ignored', () => {
		const target = document.createElement('div');
		stubElementsFromPoint([target]);
		expect(hitTest(10, 10, null)).toBe(target);
	});

	it('skips the overlay root itself', () => {
		const overlay = document.createElement('div');
		const target = document.createElement('span');
		stubElementsFromPoint([overlay, target]);
		expect(hitTest(10, 10, overlay)).toBe(target);
	});

	it('skips elements nested inside the overlay root', () => {
		const overlay = document.createElement('div');
		const overlayChild = document.createElement('button');
		overlay.append(overlayChild);
		const target = document.createElement('span');
		stubElementsFromPoint([overlayChild, target]);
		expect(hitTest(10, 10, overlay)).toBe(target);
	});

	it('returns null when every candidate belongs to the overlay', () => {
		const overlay = document.createElement('div');
		stubElementsFromPoint([overlay]);
		expect(hitTest(10, 10, overlay)).toBe(null);
	});

	it('returns null when the point hits nothing', () => {
		stubElementsFromPoint([]);
		expect(hitTest(10, 10, null)).toBe(null);
	});
});
