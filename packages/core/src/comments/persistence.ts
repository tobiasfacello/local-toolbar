import { requestViaBridge } from '../bridge.js';
import type { CommentPersistence } from './store.js';
import type { Comment } from './types.js';

const KEY = 'local-toolbar:comments';
const CHANNEL = 'local-toolbar:storage';

const isComment = (value: unknown): value is Comment => {
	const candidate = value as Partial<Comment> | null;
	return (
		typeof candidate?.id === 'string' &&
		typeof candidate.body === 'string' &&
		typeof candidate.selector === 'string' &&
		typeof candidate.url === 'string'
	);
};

/**
 * Drops entries that do not look like comments instead of trusting storage.
 *
 * Storage outlives the code that wrote it. An older release, a half-finished
 * migration or a user editing the value by hand all produce shapes this version
 * cannot render, and a single bad record must not take out every pin on the
 * page.
 */
/**
 * Storage predates `attachments`, so it is repaired rather than required.
 *
 * `isComment` deliberately does not check for it: every comment written before
 * this version lacks the field, and rejecting those would silently delete every
 * pin the user already had.
 */
const withAttachments = (comment: Comment): Comment => ({
	...comment,
	attachments: Array.isArray(comment.attachments) ? comment.attachments : [],
});

const parse = (raw: string | null): Comment[] => {
	if (!raw) return [];
	try {
		const value: unknown = JSON.parse(raw);
		return Array.isArray(value) ? value.filter(isComment).map(withAttachments) : [];
	} catch {
		return [];
	}
};

/**
 * `chrome.storage.local` through the bridge, falling back to `localStorage`.
 *
 * The extension's storage is the right home when it exists: it is scoped to the
 * extension rather than the origin, survives the host app clearing its own, and
 * has room for screenshots. `localStorage` covers the npm path, where 5 MB is
 * enough as long as screenshots are absent — which they are, since only the
 * extension can capture them.
 */
export const createPersistence = (): CommentPersistence => ({
	load: async (): Promise<Comment[]> => {
		try {
			return parse(await requestViaBridge<string | null>(CHANNEL, { action: 'get', key: KEY }));
		} catch {
			try {
				return parse(localStorage.getItem(KEY));
			} catch {
				return [];
			}
		}
	},

	save: async (comments: Comment[]): Promise<void> => {
		const raw = JSON.stringify(comments);
		try {
			await requestViaBridge(CHANNEL, { action: 'set', key: KEY, value: raw });
			return;
		} catch {
			try {
				localStorage.setItem(KEY, raw);
			} catch (error) {
				// A quota failure here means the comment exists only in memory. Say
				// so: the user is about to lose it on reload and nothing else will
				// tell them.
				console.warn('[local-toolbar] could not persist comments', error);
			}
		}
	},
});
