/** A viewport-relative rectangle. Plain data, unlike `DOMRect`, so it survives structuredClone. */
export interface Rect {
	left: number;
	top: number;
	width: number;
	height: number;
}

export interface EdgeSizes {
	top: number;
	right: number;
	bottom: number;
	left: number;
}

/**
 * The four boxes CSS defines, outermost first.
 *
 * mesurer models three and treats the border as part of the padding box, which
 * makes its "content" wrong by the border width on any element that has one.
 */
export interface BoxModel {
	margin: Rect;
	border: Rect;
	padding: Rect;
	content: Rect;
	edges: { margin: EdgeSizes; border: EdgeSizes; padding: EdgeSizes };
}

export interface Gap {
	axis: 'horizontal' | 'vertical';
	value: number;
	/** The two coordinates the gap spans, for drawing it. */
	from: number;
	to: number;
	/** Where on the perpendicular axis the measuring line sits. */
	at: number;
}

export type Edge = 'left' | 'right' | 'top' | 'bottom' | 'center-x' | 'center-y';

export interface Alignment {
	edge: Edge;
	/** Zero when they line up exactly. Everything interesting is between 0 and the tolerance. */
	offBy: number;
}

export interface Relation {
	horizontal: Gap | null;
	vertical: Gap | null;
	/** They overlap on both axes: there is no gap to measure. */
	overlapping: boolean;
	alignments: Alignment[];
}
