/**
 * Re-anchors comments as the host app's DOM changes.
 *
 * Anchoring once at load is not enough, and the failure is guaranteed rather
 * than occasional: the overlay mounts before React renders — that ordering is
 * the entire reason the package exists — so the first attempt runs against an
 * empty tree and marks every comment orphaned.
 *
 * The same mechanism covers the cases that come later: a client-side navigation
 * that swaps the page, content that loads lazily, an element that unmounts while
 * its comment is still open.
 */
export interface AnchorWatcher {
	stop(): void;
}

/**
 * Coalesces to one re-anchor per frame.
 *
 * A mutation observer over the host app's whole body fires constantly during a
 * render pass. Re-anchoring on each one would run a `querySelector` per comment
 * per mutation, on someone else's page, for no added correctness — the DOM is
 * only observable once the frame paints anyway.
 */
export const watchAnchors = (reanchor: () => void, target: Node = document): AnchorWatcher => {
	let queued = false;

	const run = (): void => {
		queued = false;
		reanchor();
	};

	const schedule = (): void => {
		if (queued) return;
		queued = true;
		requestAnimationFrame(run);
	};

	const observer = new MutationObserver(schedule);
	observer.observe(target, { childList: true, subtree: true });
	schedule();

	return {
		stop(): void {
			observer.disconnect();
		},
	};
};
