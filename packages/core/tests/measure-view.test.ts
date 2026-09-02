import { HALO_DARK, HALO_LIGHT, SELECTION } from '@local-toolbar/tokens';
import { describe, expect, it, vi } from 'vitest';
import { readBoxModel } from '../src/measure/box-model.js';
import type { Rect } from '../src/measure/types.js';
import { drawBoxModel, drawGap, drawXray } from '../src/ui/measure-view.js';

const context = () => ({
	fillRect: vi.fn(),
	strokeRect: vi.fn(),
	beginPath: vi.fn(),
	moveTo: vi.fn(),
	lineTo: vi.fn(),
	stroke: vi.fn(),
	fillText: vi.fn(),
	measureText: vi.fn(() => ({ width: 20 })),
	save: vi.fn(),
	restore: vi.fn(),
	fillStyle: '',
	strokeStyle: '',
	lineWidth: 0,
	font: '',
	textAlign: '' as CanvasTextAlign,
	textBaseline: '' as CanvasTextBaseline,
});

const box = {
	margin: { left: 0, top: 0, width: 200, height: 140 },
	border: { left: 10, top: 20, width: 180, height: 100 },
	padding: { left: 12, top: 22, width: 176, height: 96 },
	content: { left: 24, top: 34, width: 152, height: 72 },
	edges: {
		margin: { top: 20, right: 10, bottom: 20, left: 10 },
		border: { top: 2, right: 2, bottom: 2, left: 2 },
		padding: { top: 12, right: 12, bottom: 12, left: 12 },
	},
};

// SELECTION's own channels, decoded the same way the implementation does, so
// a test can check a fillStyle traces back to the token instead of a literal
// invented in measure-view.ts.
const [SELECTION_R, SELECTION_G, SELECTION_B] = [1, 3, 5].map((start) =>
	Number.parseInt(SELECTION.slice(start, start + 2), 16),
);

/**
 * `context()`'s `fillStyle` is a plain property: by the time a test reads it,
 * every band has already overwritten it with the next one's colour, so a
 * per-call colour assertion against it would be vacuous. This wraps `fillRect`
 * to snapshot `fillStyle` at the moment each call happens.
 */
const recordingContext = () => {
	const ctx = context();
	const fills: string[] = [];
	ctx.fillRect = vi.fn((..._args: number[]) => {
		fills.push(ctx.fillStyle);
	});
	return { ctx, fills };
};

describe('drawBoxModel', () => {
	it('paints margin, padding and content as separate bands', () => {
		const ctx = context();

		drawBoxModel(ctx as unknown as CanvasRenderingContext2D, box);

		// Three bands, each drawn as four rects around the next box in.
		expect(ctx.fillRect.mock.calls.length).toBeGreaterThanOrEqual(8);
	});

	it('never paints a band for an edge set that is all zero', () => {
		const ctx = context();
		const flat = {
			...box,
			edges: { ...box.edges, margin: { top: 0, right: 0, bottom: 0, left: 0 } },
		};

		drawBoxModel(ctx as unknown as CanvasRenderingContext2D, flat);
		const withMargin = context();
		drawBoxModel(withMargin as unknown as CanvasRenderingContext2D, box);

		expect(ctx.fillRect.mock.calls.length).toBeLessThan(withMargin.fillRect.mock.calls.length);
	});

	// Sharper than the two above: pins the exact geometry a wrong-but-plausible
	// implementation could still slip past a call-count check with (e.g. drawing
	// the border band twice, or offsetting a rect by one edge width).
	it('decomposes the margin band into the exact four rects around the border box', () => {
		const ctx = context();

		drawBoxModel(ctx as unknown as CanvasRenderingContext2D, box);

		const rects = ctx.fillRect.mock.calls.map(([left, top, width, height]) => ({
			left,
			top,
			width,
			height,
		}));
		// margin {0,0,200,140} framing border {10,20,180,100} by edges {20,10,20,10}.
		expect(rects).toEqual(
			expect.arrayContaining([
				{ left: 0, top: 0, width: 200, height: 20 }, // top
				{ left: 0, top: 120, width: 200, height: 20 }, // bottom
				{ left: 0, top: 20, width: 10, height: 100 }, // left
				{ left: 190, top: 20, width: 10, height: 100 }, // right
			]),
		);
	});

	// Only the margin band had an exact-geometry test above; the "13 total
	// rects" / "9 after flattening margin" counts do not distinguish border and
	// padding rects from each other at all. A `paintBand(ctx, box.padding,
	// box.edges.border, BORDER_FILL)` swap — framing the wrong outer box while
	// still using the right edge set — produces four correctly *shaped* rects,
	// just at the wrong position, and would pass every other test in this file.
	it('decomposes the border band into the exact four rects around the padding box', () => {
		const ctx = context();

		drawBoxModel(ctx as unknown as CanvasRenderingContext2D, box);

		const rects = ctx.fillRect.mock.calls.map(([left, top, width, height]) => ({
			left,
			top,
			width,
			height,
		}));
		// border {10,20,180,100} framing padding {12,22,176,96} by edges {2,2,2,2}.
		expect(rects).toEqual(
			expect.arrayContaining([
				{ left: 10, top: 20, width: 180, height: 2 }, // top
				{ left: 10, top: 118, width: 180, height: 2 }, // bottom
				{ left: 10, top: 22, width: 2, height: 96 }, // left
				{ left: 188, top: 22, width: 2, height: 96 }, // right
			]),
		);
	});

	it('decomposes the padding band into the exact four rects around the content box', () => {
		const ctx = context();

		drawBoxModel(ctx as unknown as CanvasRenderingContext2D, box);

		const rects = ctx.fillRect.mock.calls.map(([left, top, width, height]) => ({
			left,
			top,
			width,
			height,
		}));
		// padding {12,22,176,96} framing content {24,34,152,72} by edges {12,12,12,12}.
		expect(rects).toEqual(
			expect.arrayContaining([
				{ left: 12, top: 22, width: 176, height: 12 }, // top
				{ left: 12, top: 106, width: 176, height: 12 }, // bottom
				{ left: 12, top: 34, width: 12, height: 72 }, // left
				{ left: 176, top: 34, width: 12, height: 72 }, // right
			]),
		);
	});

	it('fills the content box itself, not just the three bands around it', () => {
		const ctx = context();

		drawBoxModel(ctx as unknown as CanvasRenderingContext2D, box);

		const rects = ctx.fillRect.mock.calls.map(([left, top, width, height]) => ({
			left,
			top,
			width,
			height,
		}));
		expect(rects).toContainEqual({ left: 24, top: 34, width: 152, height: 72 });
	});

	it('draws exactly 13 rects for a box whose three edge sets are all non-zero (3 bands x 4 + content)', () => {
		const ctx = context();

		drawBoxModel(ctx as unknown as CanvasRenderingContext2D, box);

		expect(ctx.fillRect.mock.calls.length).toBe(13);
	});

	it('drops exactly the four margin rects — not a different band — when only margin is flat', () => {
		const ctx = context();
		const flat = {
			...box,
			edges: { ...box.edges, margin: { top: 0, right: 0, bottom: 0, left: 0 } },
		};

		drawBoxModel(ctx as unknown as CanvasRenderingContext2D, flat);

		// border band, padding band and content are unaffected: 4 + 4 + 1.
		expect(ctx.fillRect.mock.calls.length).toBe(9);
	});

	// The file's own header comment claims a specific design — one hue, depth
	// standing in for the hue DevTools has and this system does not — and
	// nothing above pins it: a regression that fills every band with the same
	// colour, or that hardcodes a new literal instead of reading SELECTION,
	// passes every test above unchanged.
	it('gives each of the four regions a different fillStyle', () => {
		const { ctx, fills } = recordingContext();

		drawBoxModel(ctx as unknown as CanvasRenderingContext2D, box);

		// 13 calls collapse into 4 groups — margin x4, border x4, padding x4,
		// content x1 — and every group must use its own colour.
		expect(new Set(fills).size).toBe(4);
	});

	it('derives every band fillStyle from the SELECTION token, growing stronger from margin to content', () => {
		const { ctx, fills } = recordingContext();

		drawBoxModel(ctx as unknown as CanvasRenderingContext2D, box);

		// Call order is margin(4), border(4), padding(4), content(1); one
		// representative fillStyle per group is enough once distinctness is
		// already covered above.
		const [marginFill, borderFill, paddingFill, contentFill] = [fills[0], fills[4], fills[8], fills[12]];
		const alphaOf = (style: string): number => Number(style.match(/,\s*([\d.]+)\)$/)?.[1]);

		for (const style of [marginFill, borderFill, paddingFill, contentFill]) {
			// Traces back to SELECTION's own channels, not a colour invented here.
			expect(style).toContain(`rgba(${SELECTION_R}, ${SELECTION_G}, ${SELECTION_B},`);
		}
		expect(alphaOf(marginFill)).toBeLessThan(alphaOf(borderFill));
		expect(alphaOf(borderFill)).toBeLessThan(alphaOf(paddingFill));
		expect(alphaOf(paddingFill)).toBeLessThan(alphaOf(contentFill));
	});

	// Every fixture above is hand-built with `box.margin` and `box.edges.margin`
	// already consistent with each other, which is exactly what a real negative
	// margin breaks: `box.margin` is inflated by the *magnitude*, but
	// `box.edges.margin` still carries the true signed value. Feeding both
	// straight into `frame()` — which takes edges as literal picture-frame
	// thicknesses — without reconciling them produces a negative-height rect
	// that `fillRect` silently renders as a detached band floating outside
	// `box.margin` instead of framing the border box. Only a real
	// `readBoxModel` output exercises this; a hand-built fixture cannot be
	// inconsistent by accident the way the real function's two derived fields
	// can drift apart.
	it('draws a real negative-margin box as a band enclosing the border, never a detached negative-dimension rect', () => {
		const element = document.createElement('div');
		element.style.setProperty('margin-top', '-20px');
		document.body.append(element);
		element.getBoundingClientRect = () =>
			({ x: 10, y: 20, left: 10, top: 20, width: 200, height: 100, right: 210, bottom: 120 }) as DOMRect;

		const negative = readBoxModel(element);
		const ctx = context();

		drawBoxModel(ctx as unknown as CanvasRenderingContext2D, negative);

		const rects = ctx.fillRect.mock.calls.map(([left, top, width, height]) => ({ left, top, width, height }));
		for (const rect of rects) {
			expect(rect.width).toBeGreaterThanOrEqual(0);
			expect(rect.height).toBeGreaterThanOrEqual(0);
		}
		// The margin band's top strip: the 20px gap between box.margin.top (0)
		// and border.top (20) — not a rect floating above box.margin entirely.
		expect(rects).toContainEqual({ left: 10, top: 0, width: 200, height: 20 });
	});
});

describe('drawGap', () => {
	const gap = { axis: 'vertical' as const, value: 24, from: 100, to: 124, at: 50 };

	it('draws the measuring line and its label', () => {
		const ctx = context();

		drawGap(ctx as unknown as CanvasRenderingContext2D, gap);

		expect(ctx.stroke).toHaveBeenCalled();
		expect(ctx.fillText).toHaveBeenCalledWith('24px', expect.any(Number), expect.any(Number));
	});

	it('draws a vertical gap as a line at "at" spanning exactly from -> to', () => {
		const ctx = context();

		drawGap(ctx as unknown as CanvasRenderingContext2D, gap);

		// The very first segment traced must be the measuring line itself, at the
		// exact coordinates the gap describes — a wrong axis mix-up (e.g. using
		// `at` as a y for a horizontal gap) would still pass a bare "was stroke
		// called" check.
		expect(ctx.moveTo).toHaveBeenCalledWith(50, 100);
		expect(ctx.lineTo).toHaveBeenCalledWith(50, 124);
	});

	it('draws a horizontal gap as a line at "at" spanning exactly from -> to', () => {
		const ctx = context();

		drawGap(ctx as unknown as CanvasRenderingContext2D, {
			axis: 'horizontal',
			value: 18,
			from: 40,
			to: 58,
			at: 200,
		});

		expect(ctx.moveTo).toHaveBeenCalledWith(40, 200);
		expect(ctx.lineTo).toHaveBeenCalledWith(58, 200);
		expect(ctx.fillText).toHaveBeenCalledWith('18px', expect.any(Number), expect.any(Number));
	});

	it('centres the label at the midpoint of the span', () => {
		const ctx = context();

		drawGap(ctx as unknown as CanvasRenderingContext2D, gap);

		// from=100, to=124 -> midpoint 112; at=50 stays constant on the other axis.
		expect(ctx.fillText).toHaveBeenCalledWith('24px', 50, 112);
	});

	it('paints a background chip behind the label before drawing the text, so it is legible over any page', () => {
		const ctx = context();

		drawGap(ctx as unknown as CanvasRenderingContext2D, gap);

		const fillRectOrder = ctx.fillRect.mock.invocationCallOrder[0];
		const fillTextOrder = ctx.fillText.mock.invocationCallOrder[0];
		expect(ctx.fillRect).toHaveBeenCalled();
		expect(fillRectOrder).toBeLessThan(fillTextOrder);

		// The chip has to actually sit under the text, not just exist somewhere.
		const [chipLeft, chipTop, chipWidth, chipHeight] = ctx.fillRect.mock.calls[0];
		expect(chipLeft).toBeLessThanOrEqual(50);
		expect(chipLeft + chipWidth).toBeGreaterThanOrEqual(50);
		expect(chipTop).toBeLessThanOrEqual(112);
		expect(chipTop + chipHeight).toBeGreaterThanOrEqual(112);
	});
});

/**
 * `context()`'s `strokeStyle` is a plain property, same trap as `fillStyle`
 * above: wrapping `strokeRect` is what lets a test see which colour was live
 * at the moment each ring was actually stroked.
 */
const recordingStrokeContext = () => {
	const ctx = context();
	const strokes: Array<{ style: string; rect: number[] }> = [];
	ctx.strokeRect = vi.fn((...rect: number[]) => {
		strokes.push({ style: ctx.strokeStyle as string, rect });
	});
	return { ctx, strokes };
};

describe('drawXray', () => {
	const rect: Rect = { left: 10, top: 20, width: 100, height: 50 };

	it('draws nothing for an empty list of rects', () => {
		const ctx = context();

		drawXray(ctx as unknown as CanvasRenderingContext2D, []);

		expect(ctx.strokeRect).not.toHaveBeenCalled();
	});

	it('strokes each rect twice, once per halo colour', () => {
		const { ctx, strokes } = recordingStrokeContext();

		drawXray(ctx as unknown as CanvasRenderingContext2D, [rect, { ...rect, left: 200 }]);

		expect(strokes).toHaveLength(4);
	});

	// The accent is reserved for an actual selection — x-ray puts potentially
	// thousands of rects on screen at once, and painting all of them with the
	// one hue this design system treats as meaningful would make everything
	// read as "selected". A flat single-colour implementation, or one that
	// reached for SELECTION instead of the halo pair, passes the count test
	// above unchanged but fails this one.
	it('uses exactly the halo pair, never the accent colour or a single flat stroke', () => {
		const { ctx, strokes } = recordingStrokeContext();

		drawXray(ctx as unknown as CanvasRenderingContext2D, [rect]);

		const styles = new Set(strokes.map((entry) => entry.style));
		expect(styles).toEqual(new Set([HALO_DARK, HALO_LIGHT]));
	});

	// Sharper than the count test: an implementation that strokes the same
	// rect twice with two colours but never actually offsets either ring
	// would still pass every assertion above.
	it('flanks the rect with one ring drawn inside it and one drawn outside it', () => {
		const { ctx, strokes } = recordingStrokeContext();

		drawXray(ctx as unknown as CanvasRenderingContext2D, [rect]);

		const dark = strokes.find((entry) => entry.style === HALO_DARK)?.rect;
		const light = strokes.find((entry) => entry.style === HALO_LIGHT)?.rect;
		expect(dark).toBeDefined();
		expect(light).toBeDefined();

		// The dark ring sits inside the rect's own edges...
		expect(dark?.[0]).toBeGreaterThan(rect.left);
		expect(dark?.[1]).toBeGreaterThan(rect.top);
		// ...the light ring sits outside them.
		expect(light?.[0]).toBeLessThan(rect.left);
		expect(light?.[1]).toBeLessThan(rect.top);
	});
});
