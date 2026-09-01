import type { Rect } from './types.js';

export interface ContainerGaps {
	container: Rect;
	top: number;
	right: number;
	bottom: number;
	left: number;
}

const toRect = (element: Element): Rect => {
	const measured = element.getBoundingClientRect();
	return {
		left: measured.left,
		top: measured.top,
		width: measured.width,
		height: measured.height,
	};
};

/**
 * How much room the element has on each side of whatever contains it.
 *
 * The body and the root element are treated as the viewport rather than as
 * containers: their rect is the whole document, so the "space to the bottom
 * edge" would be the distance to the end of the page, which answers a question
 * nobody asked.
 */
export const containerGaps = (element: Element, view: Window = window): ContainerGaps | null => {
	const parent = element.parentElement;
	if (!parent) return null;

	const container =
		parent === element.ownerDocument.body || parent === element.ownerDocument.documentElement
			? { left: 0, top: 0, width: view.innerWidth, height: view.innerHeight }
			: toRect(parent);

	const rect = toRect(element);
	return {
		container,
		top: rect.top - container.top,
		left: rect.left - container.left,
		right: container.left + container.width - (rect.left + rect.width),
		bottom: container.top + container.height - (rect.top + rect.height),
	};
};
