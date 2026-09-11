import { afterEach, describe, expect, it } from 'vitest';
import { BRIDGE_ATTRIBUTE } from '../src/bridge.js';
import { captureRegion } from '../src/actions/capture-region.js';

const rect = { x: 10, y: 20, width: 300, height: 150 };

afterEach(() => {
	document.documentElement.removeAttribute(BRIDGE_ATTRIBUTE);
});

/** Answers one CAPTURE request, once, recording what it was asked for. */
const replyToCapture = (detail: unknown, seen: unknown[] = []): unknown[] => {
	document.addEventListener(
		'local-toolbar:capture',
		(event) => {
			seen.push((event as CustomEvent).detail);
			document.dispatchEvent(new CustomEvent('local-toolbar:capture:done', { detail }));
		},
		{ once: true },
	);
	return seen;
};

describe('captureRegion', () => {
	it('answers null on the npm path, same as element capture', async () => {
		// This is the deliberate line the brief draws, not a gap: no extension
		// bridge means no compositor to ask, and a DOM-to-canvas fallback would
		// get gradients, backdrop-filter and web fonts wrong. Changing this to
		// return anything but null on the npm path is exactly the "fix" that
		// must never land.
		expect(await captureRegion(rect)).toBeNull();
	});

	it('sends the dragged rect through the same CAPTURE channel captureElement uses', async () => {
		document.documentElement.setAttribute(BRIDGE_ATTRIBUTE, '');
		const seen = replyToCapture({ error: null, result: 'data:image/png;base64,abc' });

		expect(await captureRegion(rect)).toBe('data:image/png;base64,abc');
		expect(seen).toEqual([expect.objectContaining({ rect })]);
	});

	it('forwards the exact rect handed to it, not a recomputed one', async () => {
		// A capture-region-specific bug that swapped x/y or dropped a dimension
		// would still pass the test above (it only checks the reply); this one
		// pins the request shape itself.
		document.documentElement.setAttribute(BRIDGE_ATTRIBUTE, '');
		const other = { x: 1, y: 2, width: 3, height: 4 };
		const seen = replyToCapture({ error: null, result: 'data:image/png;base64,xyz' });

		await captureRegion(other);

		expect(seen).toEqual([expect.objectContaining({ rect: other })]);
	});

	it('answers null when the bridge is announced but reports an error', async () => {
		document.documentElement.setAttribute(BRIDGE_ATTRIBUTE, '');
		document.addEventListener(
			'local-toolbar:capture',
			() => {
				document.dispatchEvent(
					new CustomEvent('local-toolbar:capture:done', {
						detail: { error: 'no tab to act on' },
					}),
				);
			},
			{ once: true },
		);

		expect(await captureRegion(rect)).toBeNull();
	});
});
