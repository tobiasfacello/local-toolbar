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
