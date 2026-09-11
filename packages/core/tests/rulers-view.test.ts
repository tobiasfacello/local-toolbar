import { describe, expect, it, vi } from 'vitest';
import { drawRulers } from '../src/ui/rulers-view.js';

const context = () => ({
	fillRect: vi.fn(),
	beginPath: vi.fn(),
	moveTo: vi.fn(),
	lineTo: vi.fn(),
	stroke: vi.fn(),
	fillText: vi.fn(),
	save: vi.fn(),
	restore: vi.fn(),
	fillStyle: '',
	strokeStyle: '',
	lineWidth: 0,
	font: '',
	textAlign: '' as CanvasTextAlign,
	textBaseline: '' as CanvasTextBaseline,
});

describe('drawRulers', () => {
	it('labels every hundred pixels along both edges', () => {
		const ctx = context();

		drawRulers(ctx as unknown as CanvasRenderingContext2D, { width: 400, height: 300 });

		const labels = ctx.fillText.mock.calls.map((call) => call[0]);
		expect(labels).toContain('100');
		expect(labels).toContain('300');
		// 100, 200, 300 across; 100, 200 down.
		expect(labels).toHaveLength(5);
	});

	it('ticks more often than it labels', () => {
		const ctx = context();

		drawRulers(ctx as unknown as CanvasRenderingContext2D, { width: 400, height: 300 });

		expect(ctx.moveTo.mock.calls.length).toBeGreaterThan(ctx.fillText.mock.calls.length);
	});
});
