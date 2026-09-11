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

/**
 * Below this an offset reads as "flush", not "a rounding artefact away".
 *
 * Matches `diagnostics/layout.ts`'s own `MIN_OFFSET` for the identical
 * reason: `getBoundingClientRect()` returns floats shaped by transforms,
 * flex distribution and zoom, so an element visually flush with a guide
 * almost never lands on an exact integer. Without this, `formatGuide`'s
 * `offBy === 0` check would call every genuinely aligned element a miss.
 */
export const OFFSET_TOLERANCE = 0.5;

/**
 * How far a rect's nearest edge or centre sits from a guide, signed, snapped to
 * zero within `tolerance`.
 *
 * Reuses `candidatesOf` — the same three points `snapPosition` snaps to — so
 * "how far off is this element" and "what would this element snap to" can
 * never quietly disagree about which point on the rect counts as its edge.
 * The snap-to-zero happens here, once, rather than in every caller: a caller
 * that forgot to round would report an agent-facing "está a 0.3px", which
 * reads as a real problem instead of the sub-pixel noise it is.
 *
 * Signed rather than a magnitude, because the sign is the actionable half: an
 * element 3px before the line and one 3px after it read identically as `3`, so
 * the report told an agent how far to move something without telling it which
 * way. Negative is before the line on the guide's own axis — left of a vertical
 * guide, above a horizontal one — which is also the direction `formatGuide`
 * names.
 */
export const guideOffset = (guide: Guide, rect: Rect, tolerance = OFFSET_TOLERANCE): number => {
	let nearest = 0;
	let distance = Number.POSITIVE_INFINITY;
	for (const candidate of candidatesOf(guide.orientation, rect)) {
		const offset = candidate - guide.position;
		if (Math.abs(offset) < distance) {
			distance = Math.abs(offset);
			nearest = offset;
		}
	}
	return distance <= tolerance ? 0 : nearest;
};

/**
 * Indices of the rects sitting within `tolerance` of a guide's line, on the
 * guide's own axis.
 *
 * Proximity, not span containment. Asking whether the guide's position falls
 * anywhere *between* a rect's two edges answered yes, for a vertical guide at
 * x=500, for `<body>`, `<main>`, every full-width `<section>`, wrapper and
 * paragraph — 150+ elements on an ordinary page, none of which say anything
 * about alignment, and every one of them costing a source-map lookup in the
 * report. What a guide asserts is that an element's edge or centre sits *on* the
 * line, so the test is the distance `guideOffset` already measures, against the
 * three candidates `snapPosition` already snaps to. `SNAP_DISTANCE`'s meaning is
 * untouched: it is still "how close counts as related to a guide".
 */
export const elementsAlong = (guide: Guide, rects: Rect[], tolerance = 0): number[] => {
	const indices: number[] = [];
	rects.forEach((rect, index) => {
		const near = candidatesOf(guide.orientation, rect).some(
			(candidate) => Math.abs(candidate - guide.position) <= tolerance,
		);
		if (near) indices.push(index);
	});
	return indices;
};
