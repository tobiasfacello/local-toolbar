import type { Alignment, Edge, Gap, Rect, Relation } from './types.js';

/**
 * How far apart two edges can be and still count as a failed alignment.
 *
 * Past this they are not misaligned, they are simply in different places, and
 * reporting that is noise. See the spec: the signal is in the near-miss.
 */
export const DEFAULT_TOLERANCE = 4;

const right = (rect: Rect): number => rect.left + rect.width;
const bottom = (rect: Rect): number => rect.top + rect.height;
const centerX = (rect: Rect): number => rect.left + rect.width / 2;
const centerY = (rect: Rect): number => rect.top + rect.height / 2;

const EDGES: Array<{ edge: Edge; of: (rect: Rect) => number }> = [
	{ edge: 'left', of: (rect) => rect.left },
	{ edge: 'right', of: right },
	{ edge: 'center-x', of: centerX },
	{ edge: 'top', of: (rect) => rect.top },
	{ edge: 'bottom', of: bottom },
	{ edge: 'center-y', of: centerY },
];

/**
 * The gap on one axis, or null when the rects overlap along it.
 *
 * Written once and used for both axes: the arithmetic is identical, only the
 * accessors differ, and two copies of it drift.
 */
const gapAlong = (
	axis: Gap['axis'],
	aStart: number,
	aEnd: number,
	bStart: number,
	bEnd: number,
	at: number,
): Gap | null => {
	if (aEnd <= bStart) return { axis, value: bStart - aEnd, from: aEnd, to: bStart, at };
	if (bEnd <= aStart) return { axis, value: aStart - bEnd, from: bEnd, to: aStart, at };
	return null;
};

export const relate = (a: Rect, b: Rect, tolerance = DEFAULT_TOLERANCE): Relation => {
	const horizontal = gapAlong('horizontal', a.left, right(a), b.left, right(b), centerY(a));
	const vertical = gapAlong('vertical', a.top, bottom(a), b.top, bottom(b), centerX(a));

	const alignments: Alignment[] = [];
	for (const { edge, of } of EDGES) {
		const offBy = Math.abs(of(a) - of(b));
		if (offBy <= tolerance) alignments.push({ edge, offBy: Math.round(offBy * 100) / 100 });
	}

	return {
		horizontal,
		vertical,
		overlapping: horizontal === null && vertical === null,
		alignments,
	};
};
