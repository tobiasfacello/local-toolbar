import { HALO_DARK, HALO_LIGHT, SELECTION } from '@local-toolbar/tokens';
import { describe, expect, it, vi } from 'vitest';
import { drawHighlight } from '../src/ui/draw.js';

const fakeContext = () => {
	const strokes: Array<{ color: string; width: number; rect: number[] }> = [];
	let current = { color: '', width: 0, rect: [0, 0, 0, 0] };
	return {
		strokes,
		ctx: {
			set strokeStyle(value: string) {
				current.color = value;
			},
			set lineWidth(value: number) {
				current.width = value;
			},
			beginPath: vi.fn(() => {
				current = { ...current, rect: [0, 0, 0, 0] };
			}),
			roundRect: vi.fn((x: number, y: number, w: number, h: number) => {
				current.rect = [x, y, w, h];
			}),
			stroke: vi.fn(() => strokes.push({ ...current, rect: [...current.rect] })),
		} as unknown as CanvasRenderingContext2D,
	};
};

const rect = new DOMRect(100, 200, 300, 50);

describe('drawHighlight', () => {
	it('strokes three concentric rings: dark halo, selection, light halo', () => {
		const { ctx, strokes } = fakeContext();
		drawHighlight(ctx, rect, 8);
		expect(strokes.map((stroke) => stroke.color)).toEqual([
			HALO_DARK,
			SELECTION,
			HALO_LIGHT,
		]);
	});

	it('offsets the halos outward and inward so both edges are visible', () => {
		const { ctx, strokes } = fakeContext();
		drawHighlight(ctx, rect, 8);
		const [dark, selection, light] = strokes.map((stroke) => stroke.rect[0]);
		// Dark sits outermost, light innermost — whichever side meets the host
		// background, one of them contrasts against it.
		expect(dark).toBeLessThan(selection);
		expect(selection).toBeLessThan(light);
	});

	it('never draws a negative-sized rect for very small elements', () => {
		const { ctx, strokes } = fakeContext();
		drawHighlight(ctx, new DOMRect(10, 10, 2, 2), 0);
		for (const stroke of strokes) {
			expect(stroke.rect[2]).toBeGreaterThanOrEqual(0);
			expect(stroke.rect[3]).toBeGreaterThanOrEqual(0);
		}
	});
});
