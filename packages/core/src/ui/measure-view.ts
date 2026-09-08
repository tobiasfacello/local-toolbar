import { HALO_DARK, HALO_LIGHT, scale, SELECTION } from '@local-toolbar/tokens';
import { outward } from '../measure/box-model.js';
import type { BoxModel, EdgeSizes, Gap, Rect } from '../measure/types.js';

/**
 * Band fills all come from one hue — SELECTION, the only accent this design
 * system has — varying only in alpha. DevTools tells margin/border/padding/
 * content apart by hue; without one to spare here, depth stands in for it:
 * each layer reads slightly stronger than the one around it, closing in on
 * the element itself.
 */
const [SELECTION_R, SELECTION_G, SELECTION_B] = [1, 3, 5].map((start) =>
	Number.parseInt(SELECTION.slice(start, start + 2), 16),
);
const tint = (alpha: number): string => `rgba(${SELECTION_R}, ${SELECTION_G}, ${SELECTION_B}, ${alpha})`;

const MARGIN_FILL = tint(0.08);
const BORDER_FILL = tint(0.14);
const PADDING_FILL = tint(0.2);
const CONTENT_FILL = tint(0.28);

const isZeroEdges = (edges: EdgeSizes): boolean =>
	edges.top === 0 && edges.right === 0 && edges.bottom === 0 && edges.left === 0;

/** A band's four rects: the picture-frame between an outer box and the next box in. */
const frame = (outer: Rect, edges: EdgeSizes): Rect[] => {
	const innerHeight = Math.max(0, outer.height - edges.top - edges.bottom);
	return [
		{ left: outer.left, top: outer.top, width: outer.width, height: edges.top },
		{
			left: outer.left,
			top: outer.top + outer.height - edges.bottom,
			width: outer.width,
			height: edges.bottom,
		},
		{ left: outer.left, top: outer.top + edges.top, width: edges.left, height: innerHeight },
		{
			left: outer.left + outer.width - edges.right,
			top: outer.top + edges.top,
			width: edges.right,
			height: innerHeight,
		},
	];
};

const paintBand = (ctx: CanvasRenderingContext2D, outer: Rect, edges: EdgeSizes, fill: string): void => {
	// A zero-width margin band is four rects of nothing — noise, not signal.
	if (isZeroEdges(edges)) return;
	ctx.fillStyle = fill;
	for (const rect of frame(outer, edges)) ctx.fillRect(rect.left, rect.top, rect.width, rect.height);
};

/** Paints the four CSS boxes as concentric translucent bands, DevTools-style. */
export const drawBoxModel = (ctx: CanvasRenderingContext2D, box: BoxModel): void => {
	// box.margin was inflated by the *magnitude* of a negative margin (see
	// box-model.ts's `outward`), but box.edges.margin keeps the true signed
	// value for formatMeasurement and the inspect panel. frame() below treats
	// its edges argument as literal picture-frame thicknesses around outer, so
	// it needs the same magnitude box.margin was built from, not the raw
	// signed one — passing the latter reopens the negative-margin bug here,
	// against a rect that no longer matches it.
	paintBand(ctx, box.margin, outward(box.edges.margin), MARGIN_FILL);
	paintBand(ctx, box.border, box.edges.border, BORDER_FILL);
	paintBand(ctx, box.padding, box.edges.padding, PADDING_FILL);
	// Content has no edges of its own to frame — it is the box left once the
	// three bands above are peeled away, so it gets one plain fill.
	ctx.fillStyle = CONTENT_FILL;
	ctx.fillRect(box.content.left, box.content.top, box.content.width, box.content.height);
};

const TICK_PX = 4;
const FONT_SIZE_PX = 10;
const CHIP_PAD_X = 4;
const CHIP_PAD_Y = 3;
const CHIP_HEIGHT = FONT_SIZE_PX + CHIP_PAD_Y * 2;

/** Maps a coordinate along the gap's axis to a canvas point; `at` fills the other one. */
const point = (gap: Gap, coordinate: number): { x: number; y: number } =>
	gap.axis === 'vertical' ? { x: gap.at, y: coordinate } : { x: coordinate, y: gap.at };

/** Draws a gap as a dimension line — endpoint ticks plus a labelled span. */
export const drawGap = (ctx: CanvasRenderingContext2D, gap: Gap): void => {
	const start = point(gap, gap.from);
	const end = point(gap, gap.to);
	const vertical = gap.axis === 'vertical';

	ctx.save();
	ctx.strokeStyle = SELECTION;
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(start.x, start.y);
	ctx.lineTo(end.x, end.y);
	// Perpendicular caps at both ends: a bare line reads as "somewhere in this
	// direction", not as a span with a start and an end.
	for (const edge of [start, end]) {
		if (vertical) {
			ctx.moveTo(edge.x - TICK_PX, edge.y);
			ctx.lineTo(edge.x + TICK_PX, edge.y);
		} else {
			ctx.moveTo(edge.x, edge.y - TICK_PX);
			ctx.lineTo(edge.x, edge.y + TICK_PX);
		}
	}
	ctx.stroke();

	const label = `${Math.round(gap.value)}px`;
	const midX = (start.x + end.x) / 2;
	const midY = (start.y + end.y) / 2;

	ctx.font = `600 ${FONT_SIZE_PX}px ${scale.fontFamily.mono}`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	const chipWidth = ctx.measureText(label).width + CHIP_PAD_X * 2;

	// The number sits over page content whose colour is unknown, exactly the
	// problem the halo rings in draw.ts solve for the selection stroke. A fill
	// behind the text, not a stroke around it, is what a background chip needs.
	ctx.fillStyle = SELECTION;
	ctx.fillRect(midX - chipWidth / 2, midY - CHIP_HEIGHT / 2, chipWidth, CHIP_HEIGHT);
	ctx.fillStyle = HALO_DARK;
	ctx.fillText(label, midX, midY);
	ctx.restore();
};

const XRAY_OFFSET = 0.5;

/**
 * Strokes every element's rect x-ray reveals — the walk that produced `rects`
 * already happened elsewhere; this only draws what it found.
 *
 * mesurer does this by appending `.xray-mode * { outline: solid 1px blue !important }`
 * to the host document's `<head>`. That is exactly the contamination the
 * closed shadow root exists to rule out, so this strokes the same rects on
 * our own canvas instead.
 *
 * The one thing that costs: a canvas stroke does not respect the page's
 * clipping, so an element inside `overflow: hidden` is outlined in full where
 * mesurer's `outline` would have been clipped to what is visible. Accepted
 * knowingly, and documented in the README — an `outline !important` on every
 * element changes the layout the user is trying to look at, which is a worse
 * lie than an overdrawn edge.
 *
 * Each rect gets the halo pair from draw.ts, not a single stroke: a flat
 * colour has no guaranteed contrast against a background we do not control,
 * and x-ray can be putting thousands of these on screen at once rather than
 * the one `drawHighlight` was built for. SELECTION stays out of it on
 * purpose — it is the only accent this system has, reserved for an actual
 * selection, and painting every element with it would read as "all of this
 * is picked" instead of "here is the structure".
 */
export const drawXray = (ctx: CanvasRenderingContext2D, rects: Rect[]): void => {
	ctx.lineWidth = 1;
	for (const rect of rects) {
		ctx.strokeStyle = HALO_DARK;
		ctx.strokeRect(
			rect.left + XRAY_OFFSET,
			rect.top + XRAY_OFFSET,
			Math.max(0, rect.width - XRAY_OFFSET * 2),
			Math.max(0, rect.height - XRAY_OFFSET * 2),
		);
		ctx.strokeStyle = HALO_LIGHT;
		ctx.strokeRect(
			rect.left - XRAY_OFFSET,
			rect.top - XRAY_OFFSET,
			rect.width + XRAY_OFFSET * 2,
			rect.height + XRAY_OFFSET * 2,
		);
	}
};
