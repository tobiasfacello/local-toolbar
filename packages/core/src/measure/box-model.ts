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
		margin: inflate(border, marginEdges),
		border,
		padding,
		content: deflate(padding, paddingEdges),
		edges: { margin: marginEdges, border: borderEdges, padding: paddingEdges },
	};
};
