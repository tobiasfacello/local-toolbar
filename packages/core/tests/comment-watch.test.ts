import { describe, expect, it, vi } from 'vitest';
import { watchAnchors } from '../src/comments/watch.js';

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

describe('watchAnchors', () => {
	it('anchors once on start, before anything has mutated', async () => {
		// The overlay mounts before React renders, so without this first pass the
		// pins would wait for an unrelated mutation to appear at all.
		const reanchor = vi.fn();
		const watcher = watchAnchors(reanchor, document.body);
		await nextFrame();

		expect(reanchor).toHaveBeenCalledTimes(1);
		watcher.stop();
	});

	it('re-anchors when the host app renders', async () => {
		const reanchor = vi.fn();
		const watcher = watchAnchors(reanchor, document.body);
		await nextFrame();
		reanchor.mockClear();

		document.body.append(document.createElement('div'));
		await nextFrame();
		await nextFrame();

		expect(reanchor).toHaveBeenCalled();
		watcher.stop();
	});

	it('coalesces a burst of mutations into one pass', async () => {
		// A render pass fires the observer constantly. One querySelector per
		// comment per mutation would be real work on a page that is not ours, for
		// a DOM that is not observable until the frame paints anyway.
		const reanchor = vi.fn();
		const watcher = watchAnchors(reanchor, document.body);
		await nextFrame();
		reanchor.mockClear();

		for (let index = 0; index < 20; index += 1) {
			document.body.append(document.createElement('span'));
		}
		await nextFrame();
		await nextFrame();

		expect(reanchor).toHaveBeenCalledTimes(1);
		watcher.stop();
	});

	it('stops observing once disposed', async () => {
		const reanchor = vi.fn();
		const watcher = watchAnchors(reanchor, document.body);
		await nextFrame();
		watcher.stop();
		reanchor.mockClear();

		document.body.append(document.createElement('div'));
		await nextFrame();
		await nextFrame();

		expect(reanchor).not.toHaveBeenCalled();
	});
});
