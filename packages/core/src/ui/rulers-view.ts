import { HALO_LIGHT, scale } from '@local-toolbar/tokens';
import { createEffect, type Accessor } from 'solid-js';
import { createCanvasLayer } from './canvas-layer.js';

/**
 * Distance between ticks, and between labels.
 *
 * A number every 10px would crowd the band into unreadable noise; a tick
 * every 100px would leave most of the ruler blank. Splitting the two —
 * labelling only every tenth tick — keeps both dense enough to be useful.
 */
const MINOR_STEP_PX = 10;
const MAJOR_STEP_PX = 100;
const MINOR_TICK_PX = 4;
const MAJOR_TICK_PX = 8;
const FONT_SIZE_PX = 9;

/**
 * Thickness of the band along each edge.
 *
 * Wide enough to hold a three-digit label without it spilling onto the page
 * content the band is meant to sit in front of.
 *
 * Exported because `guides-view.ts` has to keep a guide's chip clear of it: both
 * canvases share a z-index and the rulers view is appended last (deliberately,
 * so a guide line does not cut the band), so anything the chip has in common with
 * this number it must derive from it rather than restate — a hardcoded 16 is how
 * the chip ended up painted over.
 */
export const BAND_PX = 20;

/**
 * A near-opaque strip behind the ticks and numbers, not a thin tint.
 *
 * Every other translucent fill in this overlay (the box-model bands, a
 * guide's chip) is meant to read as an addition over the page. A ruler's job
 * is the opposite — the numbers have to be legible against *whatever* the
 * page underneath happens to be — so unlike those, this band is dark enough
 * on its own to guarantee the light tick colour reads, the same guarantee
 * `draw.ts`'s halo pair gives the selection ring, achieved here by owning the
 * background instead of flanking the stroke.
 */
const BAND_FILL = 'rgba(0, 0, 0, 0.75)';

export interface RulerViewport {
	width: number;
	height: number;
}

/**
 * Draws pixel rulers along the top and left edges of the viewport.
 *
 * Ticks every `MINOR_STEP_PX`, a taller tick and a label every
 * `MAJOR_STEP_PX` — DevTools' own ruler cadence, chosen because anyone
 * reaching for this tool already reads that convention.
 */
export const drawRulers = (ctx: CanvasRenderingContext2D, view: RulerViewport): void => {
	ctx.save();

	ctx.fillStyle = BAND_FILL;
	ctx.fillRect(0, 0, view.width, BAND_PX);
	ctx.fillRect(0, 0, BAND_PX, view.height);

	ctx.strokeStyle = HALO_LIGHT;
	ctx.lineWidth = 1;
	ctx.beginPath();
	for (let x = 0; x < view.width; x += MINOR_STEP_PX) {
		const length = x % MAJOR_STEP_PX === 0 ? MAJOR_TICK_PX : MINOR_TICK_PX;
		ctx.moveTo(x, BAND_PX);
		ctx.lineTo(x, BAND_PX - length);
	}
	for (let y = 0; y < view.height; y += MINOR_STEP_PX) {
		const length = y % MAJOR_STEP_PX === 0 ? MAJOR_TICK_PX : MINOR_TICK_PX;
		ctx.moveTo(BAND_PX, y);
		ctx.lineTo(BAND_PX - length, y);
	}
	ctx.stroke();

	ctx.fillStyle = HALO_LIGHT;
	ctx.font = `${FONT_SIZE_PX}px ${scale.fontFamily.mono}`;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'top';
	for (let x = MAJOR_STEP_PX; x < view.width; x += MAJOR_STEP_PX) {
		ctx.fillText(String(x), x + 2, 2);
	}
	ctx.textAlign = 'right';
	ctx.textBaseline = 'middle';
	for (let y = MAJOR_STEP_PX; y < view.height; y += MAJOR_STEP_PX) {
		ctx.fillText(String(y), BAND_PX - 2, y);
	}

	ctx.restore();
};

export interface RulersSource {
	rulers: Accessor<boolean>;
}

/**
 * Mounts the rulers canvas and keeps it painted from the store.
 *
 * A canvas of its own, same reasoning as `createGuidesView`: rulers describe
 * the viewport, not any element on the page, so nothing about them changes on
 * scroll — only a resize (or the toggle itself) is worth repainting for.
 */
export const createRulersView = (source: RulersSource, root: ShadowRoot): void => {
	const schedulePaint = createCanvasLayer(root, (ctx, view) => {
		// Toggled off still paints: the layer clears itself before calling this,
		// so returning here is what erases the bands the last paint left behind.
		if (!source.rulers()) return;
		drawRulers(ctx, view);
	});

	createEffect(() => {
		source.rulers();
		schedulePaint();
	});
};
