import type { ResolvedContext, SourceLocation } from '../engine/types.js';

export type CommentStatus = 'open' | 'resolved';

/** Bounds in document coordinates, so they survive a scroll between sessions. */
export interface CommentRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/**
 * What a comment carries once it leaves the browser.
 *
 * `context` is flattened rather than holding a `ResolvedContext`, which keeps a
 * live `Element` reference and cannot be serialised. This is the shape that
 * goes into storage and over the wire to the agent.
 */
export interface CommentLocation {
	componentName: string | null;
	source: SourceLocation | null;
	listItemKey: string | null;
}

/**
 * An image the user attached to a comment.
 *
 * `data` is a data URI because the browser is the source of truth and has to
 * render this with no daemon running. The daemon writes it to disk on sync and
 * keeps a path instead, which is what the agent ends up reading.
 */
export interface Attachment {
	id: string;
	/** Original filename. Null when pasted: the clipboard carries no name. */
	name: string | null;
	mime: string;
	width: number;
	height: number;
	data: string;
}

export interface Comment {
	id: string;
	body: string;
	status: CommentStatus;
	createdAt: number;
	updatedAt: number;

	/** `location.href` when the comment was left. */
	url: string;
	/** CSS path used to re-anchor after a reload. */
	selector: string;
	rect: CommentRect;
	viewport: { width: number; height: number };

	/**
	 * Where the element was written. Null is a real, expected value — the same
	 * rule `Finding` follows. A guessed path is worse than an admitted gap
	 * because the agent edits the wrong file with confidence.
	 */
	location: CommentLocation | null;
	/** Markup captured on creation. Also the evidence used to detect re-anchor drift. */
	preview: string;

	/** Data URI. Null on the npm path, where there is no way to capture one. */
	screenshot: string | null;

	/** Images the user added. Empty is the normal case. */
	attachments: Attachment[];
}

/** A comment plus whatever the current page can tell us about it right now. */
export interface AnchoredComment {
	comment: Comment;
	/** Null when the selector no longer matches anything on this page. */
	element: Element | null;
	/** 1-based, in creation order, for the pin badge. */
	index: number;
}

export const flattenContext = (context: ResolvedContext | null): CommentLocation | null =>
	context
		? {
				componentName: context.componentName,
				source: context.source,
				listItemKey: context.listItemKey,
			}
		: null;
