import { HALO_DARK, scale, SELECTION } from '@local-toolbar/tokens';
import { createEffect, type Accessor } from 'solid-js';
import type { Guide } from '../measure/guides.js';
import { createCanvasLayer } from './canvas-layer.js';
import { BAND_PX } from './rulers-view.js';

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
/**
 * Clear air between the chip and the ruler band it must not sit under.
 *
 * The offset itself is derived from `BAND_PX` rather than written down again:
 * `CHIP_OFFSET` used to be a hardcoded 16, set before the band existed and never
 * re-checked against it, so a 16px-tall chip centred at y=16 spanned 8→24 while
 * the band filled 0→20 at 75% black — twelve of the chip's sixteen pixels, the
 * whole number among them, painted over. The two numbers are coupled; only one of
 * them gets to be a literal.
 */
const CHIP_GAP = 2;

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

		ctx.save();
		ctx.font = `600 ${FONT_SIZE_PX}px ${scale.fontFamily.mono}`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		const chipWidth = ctx.measureText(label).width + CHIP_PAD_X * 2;

		// Measured before it is placed, because the offset that clears the band
		// depends on the chip's own half-extent along the axis it is offset on —
		// and a horizontal guide's chip is centred on its *width*, which is only
		// known after `measureText`. One shared constant for both would have to be
		// the larger of the two, pushing the vertical chip further down the page
		// than it needs to go.
		const chipX = vertical ? guide.position : BAND_PX + chipWidth / 2 + CHIP_GAP;
		const chipY = vertical ? BAND_PX + CHIP_HEIGHT / 2 + CHIP_GAP : guide.position;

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
	const schedulePaint = createCanvasLayer(root, (ctx, view) => {
		drawGuides(ctx, source.guides(), new Set(source.selectedGuideIds()), view);
	});

	createEffect(() => {
		source.guides();
		source.selectedGuideIds();
		schedulePaint();
	});
};
