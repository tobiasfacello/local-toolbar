import { HALO_DARK, HALO_LIGHT, SELECTION } from '@local-toolbar/tokens';

const HALO_WIDTH = 1;
const SELECTION_WIDTH = 2;
const RING_OFFSET = 1.5;

/**
 * Draws the selection ring as three concentric strokes.
 *
 * Visibility cannot come from the colour. Measured against white, near-white,
 * mid grey, near-black and black, no solid colour clears 3:1 in the worst case
 * — including react-grab's own magenta at 1.05:1. Flanking the selection stroke
 * with a dark and a light halo guarantees 5.32:1, because whatever the host
 * background happens to be, one of the two halos contrasts with it.
 */
export const drawHighlight = (
	ctx: CanvasRenderingContext2D,
	rect: DOMRect,
	radius: number,
): void => {
	// A positive offset grows the rect outward. Dark goes outermost because host
	// backgrounds skew light, so the outer edge is the one more likely to need
	// the darker of the two.
	const rings = [
		{ color: HALO_DARK, width: HALO_WIDTH, offset: RING_OFFSET },
		{ color: SELECTION, width: SELECTION_WIDTH, offset: 0 },
		{ color: HALO_LIGHT, width: HALO_WIDTH, offset: -RING_OFFSET },
	];

	for (const ring of rings) {
		ctx.beginPath();
		ctx.strokeStyle = ring.color;
		ctx.lineWidth = ring.width;
		ctx.roundRect(
			rect.x - ring.offset,
			rect.y - ring.offset,
			Math.max(0, rect.width + ring.offset * 2),
			Math.max(0, rect.height + ring.offset * 2),
			Math.max(0, radius + ring.offset),
		);
		ctx.stroke();
	}
};
