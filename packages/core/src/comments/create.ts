import type { ResolvedContext } from '../engine/types.js';
import { previewElement } from '../engine/preview.js';
import { buildSelector } from './anchor.js';
import { flattenContext, type Attachment, type Comment, type CommentRect } from './types.js';

export interface DraftInput {
	body: string;
	element: Element;
	context: ResolvedContext | null;
	screenshot: string | null;
	attachments: Attachment[];
	url: string;
	now: number;
	id: string;
}

/**
 * Bounds in document space.
 *
 * `getBoundingClientRect` is viewport-relative, so storing it directly would
 * place the pin wherever the page happened to be scrolled when the comment was
 * written. Adding the scroll offset makes the rect mean the same thing in the
 * next session.
 */
export const documentRect = (element: Element): CommentRect => {
	const bounds = element.getBoundingClientRect();
	return {
		x: bounds.x + window.scrollX,
		y: bounds.y + window.scrollY,
		width: bounds.width,
		height: bounds.height,
	};
};

export const createComment = (input: DraftInput): Comment => ({
	id: input.id,
	body: input.body,
	status: 'open',
	createdAt: input.now,
	updatedAt: input.now,
	url: input.url,
	selector: buildSelector(input.element),
	rect: documentRect(input.element),
	viewport: { width: window.innerWidth, height: window.innerHeight },
	location: flattenContext(input.context),
	preview: previewElement(input.element),
	screenshot: input.screenshot,
	attachments: input.attachments,
});
