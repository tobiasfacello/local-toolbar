import { createEffect, onCleanup } from 'solid-js';
import type { CommentRect } from '../comments/types.js';
import { readBoxModel } from '../measure/box-model.js';
import { relate } from '../measure/distance.js';
import type { Rect } from '../measure/types.js';
import type { Store } from '../store.js';
import { drawHighlight } from './draw.js';
import { drawBoxModel, drawGap, drawXray } from './measure-view.js';

export interface OverlayHandlers {
	onCopy: () => void;
	onClear: () => void;
	/** Supplied from outside, not computed here — see bootstrap.ts's `xrayElements`. */
	xrayRects: () => Rect[];
	/** The rect a region-capture drag currently spans, viewport-relative — null outside a drag. */
	regionDrag: () => CommentRect | null;
}

const LABEL_OFFSET_PX = 28;

const parseRadius = (element: Element): number =>
	Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;

/**
 * Renders the overlay chrome into the shadow root.
 *
 * Uses Solid's reactivity — the state here genuinely is reactive — but writes to
 * the DOM directly instead of through JSX. The chrome is three elements, and
 * JSX would mean compiling a second JSX dialect alongside the host app's React
 * in the same Vite pipeline, which is a real source of breakage for no gain.
 */
export const createOverlayView = (
	store: Store,
	root: ShadowRoot,
	handlers: OverlayHandlers,
) => {
	const canvas = document.createElement('canvas');
	canvas.className = 'lt-canvas';

	const label = document.createElement('div');
	label.className = 'lt-label';
	const labelName = document.createElement('span');
	labelName.className = 'lt-label-name';
	const labelSource = document.createElement('span');
	labelSource.className = 'lt-label-source';
	label.append(labelName, labelSource);

	const toolbar = document.createElement('div');
	toolbar.className = 'lt-toolbar';
	const count = document.createElement('span');
	const copyButton = document.createElement('button');
	copyButton.className = 'lt-toolbar-action';
	copyButton.textContent = 'Copy ⌘C';
	copyButton.addEventListener('click', handlers.onCopy);
	const clearButton = document.createElement('button');
	clearButton.className = 'lt-toolbar-action';
	clearButton.textContent = 'Clear';
	clearButton.addEventListener('click', handlers.onClear);
	toolbar.append(count, copyButton, clearButton);

	root.append(canvas, label, toolbar);

	/**
	 * getContext can throw outright, not just return null — jsdom does, and so do
	 * browsers that have exhausted their canvas context budget on a heavy page.
	 * The overlay degrades to no highlight rather than taking the host down.
	 */
	const context2d = (): CanvasRenderingContext2D | null => {
		try {
			return canvas.getContext('2d');
		} catch {
			return null;
		}
	};

	const paint = () => {
		const ctx = context2d();
		if (!ctx) return;

		const ratio = window.devicePixelRatio || 1;
		canvas.width = window.innerWidth * ratio;
		canvas.height = window.innerHeight * ratio;
		canvas.style.width = `${window.innerWidth}px`;
		canvas.style.height = `${window.innerHeight}px`;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

		// The whole page's structure first, everything else on top of it: x-ray
		// is the base layer this overlay's own picks still need to stand out
		// against.
		if (store.xray()) drawXray(ctx, handlers.xrayRects());

		// Picked elements stay drawn; the hovered one goes on top. Each entry
		// carries its own element, so scrolling repaints it at its new bounds.
		for (const entry of store.selection()) {
			if (!entry.element.isConnected) continue;
			drawHighlight(ctx, entry.element.getBoundingClientRect(), parseRadius(entry.element));
		}
		const hovered = store.hovered();
		if (hovered?.isConnected) {
			// Bands before the ring: the box model is a translucent fill meant to
			// sit under the crisp selection outline, not compete with it.
			if (store.measuring()) drawBoxModel(ctx, readBoxModel(hovered));
			drawHighlight(ctx, hovered.getBoundingClientRect(), parseRadius(hovered));
		}

		// The first pick, not every one of them: a multi-selection would draw a
		// gap to each entry at once, and there is no single answer to "how far is
		// my selection from the hover" once there is more than one of them.
		const anchor = store.selection()[0]?.element ?? null;
		const compared = store.comparing();
		if (anchor?.isConnected && compared?.isConnected && anchor !== compared) {
			const relation = relate(anchor.getBoundingClientRect(), compared.getBoundingClientRect());
			if (relation.horizontal) drawGap(ctx, relation.horizontal);
			if (relation.vertical) drawGap(ctx, relation.vertical);
		}

		// Last, on top of everything: the region a screenshot drag is spanning
		// right now. `drawHighlight` already draws the halo pair a rect needs to
		// stay visible over any page background — reusing it here is what keeps
		// this from needing a stroke style of its own. Zero radius: a dragged
		// rect has no rounding to speak of, unlike an element's own corners.
		const dragRect = handlers.regionDrag();
		if (dragRect) drawHighlight(ctx, new DOMRect(dragRect.x, dragRect.y, dragRect.width, dragRect.height), 0);
	};

	const schedulePaint = () => requestAnimationFrame(paint);

	createEffect(() => {
		store.hovered();
		store.selection();
		store.active();
		store.measuring();
		handlers.regionDrag();
		store.comparing();
		store.xray();
		schedulePaint();
	});

	createEffect(() => {
		const hovered = store.hovered();
		const context = store.context();

		if (!hovered) {
			label.hidden = true;
			return;
		}
		label.hidden = false;

		const bounds = hovered.getBoundingClientRect();
		label.style.transform = `translate3d(${bounds.x}px, ${Math.max(0, bounds.y - LABEL_OFFSET_PX)}px, 0)`;

		labelName.textContent = context?.componentName ?? '…';

		if (!context) {
			labelSource.dataset.state = 'pending';
			labelSource.textContent = 'resolving source…';
			return;
		}
		if (context.degraded) {
			labelSource.dataset.state = 'degraded';
			labelSource.textContent = 'no React source';
			return;
		}
		labelSource.dataset.state = 'resolved';
		labelSource.textContent = `${context.source?.fileName}:${context.source?.lineNumber ?? '?'}`;
	});

	createEffect(() => {
		const picked = store.selection().length;
		toolbar.hidden = picked === 0;
		count.textContent = `${picked} selected`;
	});

	// Bounds change on scroll and resize without the hover changing at all.
	window.addEventListener('scroll', schedulePaint, { passive: true, capture: true });
	window.addEventListener('resize', schedulePaint, { passive: true });
	onCleanup(() => {
		window.removeEventListener('scroll', schedulePaint, { capture: true });
		window.removeEventListener('resize', schedulePaint);
		copyButton.removeEventListener('click', handlers.onCopy);
		clearButton.removeEventListener('click', handlers.onClear);
		canvas.remove();
		label.remove();
		toolbar.remove();
	});
};
