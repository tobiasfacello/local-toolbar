import { onCleanup } from 'solid-js';

export interface CanvasView {
	width: number;
	height: number;
}

export interface CanvasLayerOptions {
	/**
	 * Repaint on scroll as well as on resize.
	 *
	 * Only the layer that draws page elements wants this: an element's rect
	 * moves under a fixed viewport as the page scrolls, while a guide or a ruler
	 * is already expressed in viewport coordinates and has nothing to redraw.
	 */
	repaintOnScroll?: boolean;
}

/**
 * Mounts a viewport-sized canvas into the shadow root and hands back the only
 * thing its caller needs afterwards: a way to ask for a repaint.
 *
 * The three drawing views differed in what they painted and in whether
 * scrolling moved it, and in nothing else — so the sizing, the
 * devicePixelRatio transform, the clear and the teardown belong here once.
 *
 * Append order stays the caller's: the canvas joins the root at the moment
 * this runs, which is what keeps each layer stacked where `bootstrap.ts` says
 * it should be — the rulers band over the guide lines, both over the overlay.
 */
export const createCanvasLayer = (
	root: ShadowRoot,
	draw: (ctx: CanvasRenderingContext2D, view: CanvasView) => void,
	options: CanvasLayerOptions = {},
): (() => void) => {
	const canvas = document.createElement('canvas');
	canvas.className = 'lt-canvas';
	root.append(canvas);

	const paint = (): void => {
		/**
		 * getContext can throw outright, not just return null — jsdom does, and so
		 * do browsers that have exhausted their canvas context budget on a heavy
		 * page. A layer degrades to painting nothing rather than taking the host
		 * page down with it.
		 */
		let ctx: CanvasRenderingContext2D | null = null;
		try {
			ctx = canvas.getContext('2d');
		} catch {
			return;
		}
		if (!ctx) return;

		const view: CanvasView = { width: window.innerWidth, height: window.innerHeight };
		const ratio = window.devicePixelRatio || 1;
		canvas.width = view.width * ratio;
		canvas.height = view.height * ratio;
		canvas.style.width = `${view.width}px`;
		canvas.style.height = `${view.height}px`;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, view.width, view.height);

		draw(ctx, view);
	};

	const schedulePaint = (): void => {
		requestAnimationFrame(paint);
	};

	window.addEventListener('resize', schedulePaint, { passive: true });
	if (options.repaintOnScroll) {
		window.addEventListener('scroll', schedulePaint, { passive: true, capture: true });
	}
	onCleanup(() => {
		window.removeEventListener('resize', schedulePaint);
		if (options.repaintOnScroll) {
			window.removeEventListener('scroll', schedulePaint, { capture: true });
		}
		canvas.remove();
	});

	return schedulePaint;
};
