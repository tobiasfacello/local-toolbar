import { describe, expect, it, vi } from 'vitest';
import { drawGuides, nearestGuide } from '../src/ui/guides-view.js';
import type { Guide } from '../src/measure/guides.js';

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

/**
 * `stroke` is the moment each guide's line is committed, so wrapping it to
 * snapshot `lineWidth` is what lets a test tell a selected guide's thicker
 * stroke apart from an unselected one's — reading `ctx.lineWidth` after the
 * fact would only ever see the last guide drawn, the same trap
 * `measure-view.test.ts`'s `recordingContext` documents for `fillStyle`.
 */
const recordingContext = () => {
	const ctx = context();
	const widths: number[] = [];
	ctx.stroke = vi.fn(() => widths.push(ctx.lineWidth));
	return { ctx, widths };
};

const vertical: Guide = { id: 'v', orientation: 'vertical', position: 240 };
const horizontal: Guide = { id: 'h', orientation: 'horizontal', position: 80 };

describe('drawGuides', () => {
	it('draws a vertical guide as a line spanning the full viewport height', () => {
		const ctx = context();

		drawGuides(ctx as unknown as CanvasRenderingContext2D, [vertical], new Set(), {
			width: 400,
			height: 300,
		});

		expect(ctx.moveTo).toHaveBeenCalledWith(240, 0);
		expect(ctx.lineTo).toHaveBeenCalledWith(240, 300);
	});

	it('draws a horizontal guide as a line spanning the full viewport width', () => {
		const ctx = context();

		drawGuides(ctx as unknown as CanvasRenderingContext2D, [horizontal], new Set(), {
			width: 400,
			height: 300,
		});

		expect(ctx.moveTo).toHaveBeenCalledWith(0, 80);
		expect(ctx.lineTo).toHaveBeenCalledWith(400, 80);
	});

	it('strokes a selected guide thicker than an unselected one', () => {
		const { ctx, widths } = recordingContext();

		drawGuides(
			ctx as unknown as CanvasRenderingContext2D,
			[vertical, horizontal],
			new Set(['h']),
			{ width: 400, height: 300 },
		);

		// vertical (unselected) drawn before horizontal (selected), in list order.
		expect(widths).toHaveLength(2);
		expect(widths[1]).toBeGreaterThan(widths[0]);
	});

	it('labels every guide with its position in pixels', () => {
		const ctx = context();

		drawGuides(ctx as unknown as CanvasRenderingContext2D, [vertical, horizontal], new Set(), {
			width: 400,
			height: 300,
		});

		const labels = ctx.fillText.mock.calls.map((call) => call[0]);
		expect(labels).toContain('240px');
		expect(labels).toContain('80px');
	});

	it('draws nothing for an empty guide list', () => {
		const ctx = context();

		drawGuides(ctx as unknown as CanvasRenderingContext2D, [], new Set(), {
			width: 400,
			height: 300,
		});

		expect(ctx.stroke).not.toHaveBeenCalled();
		expect(ctx.fillText).not.toHaveBeenCalled();
	});
});

describe('nearestGuide', () => {
	it('finds a guide within the threshold', () => {
		expect(nearestGuide([vertical], { x: 244, y: 0 })).toBe(vertical);
	});

	it('returns null when nothing is close enough', () => {
		expect(nearestGuide([vertical], { x: 300, y: 0 })).toBe(null);
	});

	// The discriminating case: a vertical guide's hit test must read only x. A
	// wrong implementation that also checked y — or checked distance to the
	// point instead of to the line — would miss this even though the guide's
	// own axis is a perfect match.
	it('measures only the axis a guide\'s own orientation cares about', () => {
		expect(nearestGuide([vertical], { x: 240, y: 5000 })).toBe(vertical);
		expect(nearestGuide([horizontal], { x: 5000, y: 80 })).toBe(horizontal);
	});

	it('prefers whichever candidate is closest', () => {
		const near: Guide = { id: 'near', orientation: 'vertical', position: 101 };
		const far: Guide = { id: 'far', orientation: 'vertical', position: 105 };

		expect(nearestGuide([far, near], { x: 100, y: 0 })).toBe(near);
	});

	it('honours a custom threshold instead of the default', () => {
		expect(nearestGuide([vertical], { x: 249, y: 0 }, 10)).toBe(vertical);
		expect(nearestGuide([vertical], { x: 249, y: 0 }, 5)).toBe(null);
	});
});
