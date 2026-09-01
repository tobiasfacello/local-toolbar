import { describe, expect, it, vi } from 'vitest';
import { drawBoxModel, drawGap } from '../src/ui/measure-view.js';

const context = () => ({
	fillRect: vi.fn(),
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
