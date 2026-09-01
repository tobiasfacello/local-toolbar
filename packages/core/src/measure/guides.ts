import type { Rect } from './types.js';

/**
 * `snapPosition` is ported from mesurer's `core/guides.ts`'s
 * `getSnapGuidePosition` (https://github.com/ibelick/mesurer, MIT, © Julien
 * Thibeaut), minus its DOM walk: the caller supplies the candidate rects,
 * which keeps this testable and keeps the one DOM walk in a single place.
 */

export type Orientation = 'vertical' | 'horizontal';

export interface Guide {
	id: string;
	orientation: Orientation;
	position: number;
}

/** Matches mesurer's `GUIDE_SNAP_DISTANCE`, so a ported workflow keeps the same feel. */
export const SNAP_DISTANCE = 10;

const candidatesOf = (orientation: Orientation, rect: Rect): number[] =>
	orientation === 'vertical'
		? [rect.left, rect.left + rect.width, rect.left + rect.width / 2]
		: [rect.top, rect.top + rect.height, rect.top + rect.height / 2];

/**
 * Snaps a dragged guide position to the nearest edge, centre or other guide.
 *
 * A guide's own position is only a candidate for a guide of the same
 * orientation — a vertical position (an x-coordinate) has nothing meaningful
 * to say about a horizontal guide's y-coordinate, so cross-orientation guides
 * are excluded rather than ported as a spurious match.
 */
export const snapPosition = (
	orientation: Orientation,
	position: number,
	candidates: Rect[],
	guides: Guide[],
	tolerance = SNAP_DISTANCE,
): number => {
	let best = position;
	let bestDistance = tolerance;

	for (const rect of candidates) {
		for (const candidate of candidatesOf(orientation, rect)) {
			const distance = Math.abs(candidate - position);
			if (distance < bestDistance) {
				best = candidate;
				bestDistance = distance;
			}
		}
	}

	for (const guide of guides) {
		if (guide.orientation !== orientation) continue;
		const distance = Math.abs(guide.position - position);
		if (distance < bestDistance) {
			best = guide.position;
			bestDistance = distance;
		}
	}

	return best;
};

/** Indices of the rects a guide passes through, for reporting which elements honour it. */
export const elementsAlong = (guide: Guide, rects: Rect[], tolerance = 0): number[] => {
	const indices: number[] = [];
	rects.forEach((rect, index) => {
		const [start, end] =
			guide.orientation === 'vertical'
				? [rect.left, rect.left + rect.width]
				: [rect.top, rect.top + rect.height];
		if (guide.position >= start - tolerance && guide.position <= end + tolerance) indices.push(index);
	});
	return indices;
};
