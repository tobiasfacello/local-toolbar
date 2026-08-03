/**
 * Where the pill sits, and how that survives a reload.
 *
 * Eight anchors instead of free positioning: the pill covers content, and a
 * pill parked in the middle of the viewport covers exactly what you were about
 * to inspect. Snapping to an edge keeps it out of the way while still letting
 * you move it when it lands on top of what you need.
 */
export type PillAnchor =
	| 'top-left'
	| 'top'
	| 'top-right'
	| 'right'
	| 'bottom-right'
	| 'bottom'
	| 'bottom-left'
	| 'left';

export const PILL_ANCHORS: readonly PillAnchor[] = [
	'top-left',
	'top',
	'top-right',
	'right',
	'bottom-right',
	'bottom',
	'bottom-left',
	'left',
];

export const DEFAULT_ANCHOR: PillAnchor = 'bottom-right';

const ANCHOR_KEY = 'local-toolbar:pill';

export interface Viewport {
	width: number;
	height: number;
}

/** Row-major, matching the thirds of the viewport. The centre is decided separately. */
const GRID: readonly (PillAnchor | null)[][] = [
	['top-left', 'top', 'top-right'],
	['left', null, 'right'],
	['bottom-left', 'bottom', 'bottom-right'],
];

const third = (value: number, total: number): 0 | 1 | 2 => {
	if (value < total / 3) return 0;
	if (value < (total * 2) / 3) return 1;
	return 2;
};

const clamp = (value: number, max: number): number => Math.min(Math.max(value, 0), max);

/**
 * The anchor a drop at (x, y) belongs to.
 *
 * A third-by-third grid, except the middle cell: there is no "centre" anchor, so
 * a drop there goes to the closer of the two sides. Deliberately not the closest
 * of all four edges — see the comment on the fallback for why top and bottom are
 * not candidates.
 */
export const nearestAnchor = (x: number, y: number, viewport: Viewport): PillAnchor => {
	const px = clamp(x, viewport.width);
	const py = clamp(y, viewport.height);
	const cell = GRID[third(py, viewport.height)][third(px, viewport.width)];
	if (cell) return cell;

	// The dead centre never produces `top` or `bottom`. The pill is vertical, so
	// a side is the shape it already has, and the bottom edge is shared with the
	// toast and the multi-selection bar — landing there by accident, from a drop
	// nowhere near it, is the one outcome worth ruling out. A tie goes left.
	return px <= viewport.width - px ? 'left' : 'right';
};

const isAnchor = (value: string | null): value is PillAnchor =>
	value !== null && (PILL_ANCHORS as readonly string[]).includes(value);

/**
 * Reads the stored anchor, treating anything unrecognised as unset.
 *
 * A value from an older build would position the pill with CSS that no longer
 * exists, which reads as the pill having disappeared. The default is always a
 * place it can actually be.
 */
export const readAnchor = (): PillAnchor => {
	try {
		const stored = localStorage.getItem(ANCHOR_KEY);
		return isAnchor(stored) ? stored : DEFAULT_ANCHOR;
	} catch {
		return DEFAULT_ANCHOR;
	}
};

export const writeAnchor = (anchor: PillAnchor): void => {
	try {
		localStorage.setItem(ANCHOR_KEY, anchor);
	} catch {
		// Preference lost for this session. Not worth interrupting anyone over.
	}
};
