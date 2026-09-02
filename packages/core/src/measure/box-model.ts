import type { BoxModel, EdgeSizes, Rect } from './types.js';

/** A missing or `auto` value reads as zero: both mean "no explicit size here". */
const size = (value: string): number => Number.parseFloat(value) || 0;

const edges = (style: CSSStyleDeclaration, prefix: string, suffix = ''): EdgeSizes => ({
	top: size(style.getPropertyValue(`${prefix}-top${suffix}`)),
	right: size(style.getPropertyValue(`${prefix}-right${suffix}`)),
	bottom: size(style.getPropertyValue(`${prefix}-bottom${suffix}`)),
	left: size(style.getPropertyValue(`${prefix}-left${suffix}`)),
});

/** Shrinks a rect by an edge set, clamped so an over-padded box reports zero rather than negative. */
const deflate = (rect: Rect, by: EdgeSizes): Rect => ({
	left: rect.left + by.left,
	top: rect.top + by.top,
	width: Math.max(0, rect.width - by.left - by.right),
	height: Math.max(0, rect.height - by.top - by.bottom),
});

const inflate = (rect: Rect, by: EdgeSizes): Rect => ({
	left: rect.left - by.left,
	top: rect.top - by.top,
	width: rect.width + by.left + by.right,
	height: rect.height + by.top + by.bottom,
});

/**
 * A negative margin pulls the border box over its neighbour; it does not
 * shrink the border box itself. Feeding the raw signed value straight into
 * `inflate` — the box model's textbook formula — moves the margin edge past
 * the border edge instead (`margin-top: -20px` puts `margin.top` 20px
 * *below* `border.top`), so `box.margin` stops enclosing `box.border` and the
 * band `ui/measure-view.ts` paints from it lands inside the element instead
 * of around it.
 *
 * Drawing the *magnitude* outward keeps every band the same size it would be
 * for the equivalent positive margin, in the position a margin band always
 * occupies, so `box.margin` always encloses `box.border`. `box.edges.margin`
 * still carries the true signed values below, so `formatMeasurement` and the
 * inspect panel — the two places precise enough to say "this is negative, not
 * reserved space" — are not lied to; only the rect this feeds stops inverting
 * over it.
 *
 * Exported because `box.margin` is not the only thing this bites: `ui/
 * measure-view.ts`'s `drawBoxModel` decomposes `box.margin` into a picture
 * frame using `box.edges.margin` as literal thicknesses, and that
 * decomposition is only correct when the edges it receives agree with how
 * the outer rect was inflated. Passing it the raw signed edges instead —
 * easy to do, since both are sitting right there on the same `box` object —
 * reopens this exact bug one file downstream: a detached, negative-dimension
 * rect, framed against an outer box that no longer matches it. `drawBoxModel`
 * re-applies `outward()` to `box.edges.margin` immediately before painting
 * for exactly that reason.
 */
export const outward = (by: EdgeSizes): EdgeSizes => ({
	top: Math.abs(by.top),
	right: Math.abs(by.right),
	bottom: Math.abs(by.bottom),
	left: Math.abs(by.left),
});

export const readBoxModel = (element: Element, view: Window = window): BoxModel => {
	const measured = element.getBoundingClientRect();
	const style = view.getComputedStyle(element);
	const border = {
		left: measured.left,
		top: measured.top,
		width: measured.width,
		height: measured.height,
	};
	const marginEdges = edges(style, 'margin');
	const borderEdges = edges(style, 'border', '-width');
	const paddingEdges = edges(style, 'padding');
	const padding = deflate(border, borderEdges);

	return {
		margin: inflate(border, outward(marginEdges)),
		border,
		padding,
		content: deflate(padding, paddingEdges),
		edges: { margin: marginEdges, border: borderEdges, padding: paddingEdges },
	};
};
