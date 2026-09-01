import { HALO_DARK, scale, SELECTION } from '@local-toolbar/tokens';
import { createEffect, onCleanup, type Accessor } from 'solid-js';
import type { Guide } from '../measure/guides.js';

/**
 * Half of mesurer's `GUIDE_HITBOX_SIZE` (14): the distance within which a
 * pointer counts as being on the line rather than merely near it, for
 * turning a pointerdown into "grab this guide" instead of "place a new one".
 */
export const HIT_DISTANCE = 7;

/**
 * The guide closest to a point, within `threshold` — nothing if none is close.
 *
 * Perpendicular to each guide's own axis on purpose: a vertical guide only
 * measures the point's x, so a click far above or below its midpoint still
 * counts as a hit on it, the same way clicking anywhere along a real ruler
 * line would.
 */
export const nearestGuide = (
	guides: Guide[],
	point: { x: number; y: number },
	threshold = HIT_DISTANCE,
): Guide | null => {
	let best: Guide | null = null;
	let bestDistance = threshold;
	for (const guide of guides) {
		const coordinate = guide.orientation === 'vertical' ? point.x : point.y;
		const distance = Math.abs(guide.position - coordinate);
		if (distance <= bestDistance) {
			best = guide;
			bestDistance = distance;
		}
	}
	return best;
};

const LINE_WIDTH = 1;
const SELECTED_LINE_WIDTH = 2;
const FONT_SIZE_PX = 10;
const CHIP_PAD_X = 4;
const CHIP_PAD_Y = 3;
const CHIP_HEIGHT = FONT_SIZE_PX + CHIP_PAD_Y * 2;
/** Keeps the label off the very corner the ruler's own numbers will occupy in Task 16. */
const CHIP_OFFSET = 16;

export interface GuideViewport {
	width: number;
	height: number;
}

/**
 * Draws every guide as a full-length line across the viewport, with a small
 * chip naming its position — DevTools-style, matching `drawGap`'s label so
 * the two read as one visual language rather than two.
 *
 * Selected guides draw thicker, the only distinction that survives a
 * greyscale or colour-blind rendering — colour alone was never going to be
 * enough, per the same reasoning `draw.ts`'s halo rings exist for.
 */
export const drawGuides = (
	ctx: CanvasRenderingContext2D,
	guides: Guide[],
	selectedIds: ReadonlySet<string>,
	view: GuideViewport,
): void => {
	for (const guide of guides) {
		const selected = selectedIds.has(guide.id);
		const vertical = guide.orientation === 'vertical';

		ctx.save();
		ctx.strokeStyle = SELECTION;
		ctx.lineWidth = selected ? SELECTED_LINE_WIDTH : LINE_WIDTH;
		ctx.beginPath();
		if (vertical) {
			ctx.moveTo(guide.position, 0);
			ctx.lineTo(guide.position, view.height);
		} else {
			ctx.moveTo(0, guide.position);
			ctx.lineTo(view.width, guide.position);
		}
		ctx.stroke();
		ctx.restore();

		const label = `${Math.round(guide.position)}px`;
		const chipX = vertical ? guide.position : CHIP_OFFSET;
		const chipY = vertical ? CHIP_OFFSET : guide.position;

		ctx.save();
		ctx.font = `600 ${FONT_SIZE_PX}px ${scale.fontFamily.mono}`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		const chipWidth = ctx.measureText(label).width + CHIP_PAD_X * 2;

		ctx.fillStyle = SELECTION;
		ctx.fillRect(chipX - chipWidth / 2, chipY - CHIP_HEIGHT / 2, chipWidth, CHIP_HEIGHT);
		ctx.fillStyle = HALO_DARK;
		ctx.fillText(label, chipX, chipY);
		ctx.restore();
	}
};

export interface GuidesSource {
	guides: Accessor<Guide[]>;
	selectedGuideIds: Accessor<string[]>;
}

/**
 * Mounts the guides canvas and keeps it painted from the store.
 *
 * A canvas of its own rather than a share of the overlay's: `overlay-view.ts`
 * repaints on scroll because a highlighted element's rect moves under a fixed
 * viewport, but a guide's position is already viewport-relative — nothing
 * about it changes on scroll, so this view has no reason to listen for one.
 */
export const createGuidesView = (source: GuidesSource, root: ShadowRoot): void => {
	const canvas = document.createElement('canvas');
	canvas.className = 'lt-canvas';
	root.append(canvas);

	/**
	 * getContext can throw outright, not just return null — see
	 * `overlay-view.ts`'s identical guard for why the overlay degrades to no
	 * guides rather than taking the host page down with it.
	 */
	const context2d = (): CanvasRenderingContext2D | null => {
		try {
			return canvas.getContext('2d');
		} catch {
			return null;
		}
	};

	const paint = (): void => {
		const ctx = context2d();
		if (!ctx) return;

		const ratio = window.devicePixelRatio || 1;
		canvas.width = window.innerWidth * ratio;
		canvas.height = window.innerHeight * ratio;
		canvas.style.width = `${window.innerWidth}px`;
		canvas.style.height = `${window.innerHeight}px`;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

		drawGuides(ctx, source.guides(), new Set(source.selectedGuideIds()), {
			width: window.innerWidth,
			height: window.innerHeight,
		});
	};

	const schedulePaint = (): void => {
		requestAnimationFrame(paint);
	};

	createEffect(() => {
		source.guides();
		source.selectedGuideIds();
		schedulePaint();
	});

	window.addEventListener('resize', schedulePaint, { passive: true });
	onCleanup(() => {
		window.removeEventListener('resize', schedulePaint);
		canvas.remove();
	});
};
