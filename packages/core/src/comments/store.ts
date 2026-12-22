import { createSignal } from 'solid-js';
import { resolveAnchor } from './anchor.js';
import type { AnchoredComment, Attachment, Comment, CommentStatus } from './types.js';

/**
 * Resolving, and letting go of the images at the same time.
 *
 * Nothing in this package reads a resolved comment — `visible()` filters them
 * out and no other view asks for them — so from the instant it is resolved its
 * screenshot and attachments are pure cost. With attachments that cost is
 * megabytes against a 10 MB extension quota, not the kilobytes it used to be.
 * The text and the source location stay: they are what makes the record worth
 * keeping at all.
 */
const released = (comment: Comment, now: number): Comment => ({
	...comment,
	status: 'resolved',
	updatedAt: now,
	screenshot: null,
	attachments: [],
});

/** How long a resolved comment survives before it is dropped entirely. */
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Where comments live between reloads, and how they reach the agent.
 *
 * Both are injected so the store stays testable without a browser extension,
 * and so the npm path can supply a different pair without the store knowing
 * which one it is running under.
 */
export interface CommentPersistence {
	load(): Promise<Comment[]>;
	save(comments: Comment[]): Promise<void>;
}

export interface CommentTransport {
	/** Best-effort push to the local agent daemon. Never throws. */
	sync(comments: Comment[]): void;
}

const noTransport: CommentTransport = { sync: () => {} };

/** Same page, ignoring the hash: an anchor change is not a different page. */
export const samePage = (a: string, b: string): boolean => {
	const strip = (value: string) => {
		try {
			const url = new URL(value);
			return `${url.origin}${url.pathname}${url.search}`;
		} catch {
			return value;
		}
	};
	return strip(a) === strip(b);
};

export const createCommentStore = (
	persistence: CommentPersistence,
	transport: CommentTransport = noTransport,
) => {
	const [comments, setComments] = createSignal<Comment[]>([]);
	const [anchors, setAnchors] = createSignal<Map<string, Element>>(new Map());
	const [loaded, setLoaded] = createSignal(false);

	/**
	 * Persist and push on every mutation.
	 *
	 * Storage is the source of truth precisely because the daemon may not be
	 * running: pins have to come back after a reload whether or not an agent is
	 * listening. The push is the mirror, and it is allowed to fail.
	 */
	const commit = (next: Comment[]): void => {
		setComments(next);
		void persistence.save(next);
		transport.sync(next.filter((comment) => comment.status === 'open'));
	};

	/**
	 * Re-runs anchoring for every comment on this page.
	 *
	 * Called after load and after the host app re-renders. Comments whose
	 * selector no longer resolves keep their entry and lose their element, which
	 * is what makes an orphaned pin visible rather than silently dropped.
	 *
	 * `live` are elements already known by reference. One with a change being tried
	 * on it may read or sit differently from what its comment recorded.
	 */
	const reanchor = (
		url: string = location.href,
		live: ReadonlyMap<string, Element> = new Map(),
	): void => {
		const found = new Map<string, Element>();
		for (const comment of comments()) {
			if (!samePage(comment.url, url)) continue;
			const known = live.get(comment.id);
			const element = known?.isConnected
				? known
				: resolveAnchor(comment.selector, comment.preview);
			if (element) found.set(comment.id, element);
		}

		// A mutation observer drives this on every frame the host app renders.
		// Publishing an equal-but-new Map each time would repaint every pin
		// continuously, on someone else's page, for no change at all.
		const current = anchors();
		if (current.size === found.size) {
			let identical = true;
			for (const [id, element] of found) {
				if (current.get(id) !== element) {
					identical = false;
					break;
				}
			}
			if (identical) return;
		}

		setAnchors(found);
	};

	/**
	 * Loads, and takes out the resolved comments nobody will ever read again.
	 *
	 * Keeping a short tail is what stops resolving from being destructive without
	 * warning — deleting has a confirmation modal, resolving does not. Keeping it
	 * forever is the leak this closes.
	 */
	const load = async (url: string = location.href, now: number = Date.now()): Promise<void> => {
		const stored = await persistence.load();
		const kept = stored.filter(
			(comment) => comment.status === 'open' || now - comment.updatedAt < RETENTION_MS,
		);
		setComments(kept);
		setLoaded(true);
		reanchor(url);
		if (kept.length !== stored.length) void persistence.save(kept);
		transport.sync(kept.filter((comment) => comment.status === 'open'));
	};

	const add = (comment: Comment, element: Element | null): void => {
		commit([...comments(), comment]);
		if (element) {
			setAnchors(new Map(anchors()).set(comment.id, element));
		}
	};

	/**
	 * `attachments` is optional so that omitting it leaves them alone: a caller
	 * that only knows about the body must not silently wipe the images.
	 */
	const edit = (id: string, body: string, now: number, attachments?: Attachment[]): void => {
		commit(
			comments().map((comment) =>
				comment.id === id
					? { ...comment, body, updatedAt: now, ...(attachments ? { attachments } : {}) }
					: comment,
			),
		);
	};

	const setStatus = (id: string, status: CommentStatus, now: number): void => {
		commit(
			comments().map((comment) =>
				comment.id !== id
					? comment
					: status === 'resolved'
						? released(comment, now)
						: { ...comment, status, updatedAt: now },
			),
		);
	};

	/**
	 * Applies resolutions the agent made on its side.
	 *
	 * Guarded to a no-op when nothing actually changes: this runs in the reply to
	 * a sync, and a commit that changes nothing would push again, get the same
	 * answer back, and never stop.
	 */
	const resolveMany = (ids: string[], now: number): void => {
		const wanted = new Set(ids);
		if (!comments().some((comment) => wanted.has(comment.id) && comment.status === 'open')) {
			return;
		}
		commit(
			comments().map((comment) =>
				wanted.has(comment.id) && comment.status === 'open'
					? released(comment, now)
					: comment,
			),
		);
	};

	const remove = (id: string): void => {
		commit(comments().filter((comment) => comment.id !== id));
		const next = new Map(anchors());
		next.delete(id);
		setAnchors(next);
	};

	/**
	 * What the overlay draws: open comments for this page, numbered in creation
	 * order, each with its element or null when orphaned.
	 */
	const visible = (url: string = location.href): AnchoredComment[] => {
		const map = anchors();
		return comments()
			.filter((comment) => comment.status === 'open' && samePage(comment.url, url))
			.sort((a, b) => a.createdAt - b.createdAt)
			.map((comment, position) => ({
				comment,
				element: map.get(comment.id) ?? null,
				index: position + 1,
			}));
	};

	const byId = (id: string): Comment | null =>
		comments().find((comment) => comment.id === id) ?? null;

	const openCount = (): number =>
		comments().filter((comment) => comment.status === 'open').length;

	return {
		comments,
		loaded,
		load,
		reanchor,
		add,
		edit,
		setStatus,
		resolveMany,
		remove,
		visible,
		byId,
		openCount,
	};
};

export type CommentStore = ReturnType<typeof createCommentStore>;
