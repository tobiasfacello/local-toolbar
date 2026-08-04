import { describe, expect, it, vi } from 'vitest';
import { createCommentStore, type CommentPersistence } from '../src/comments/store.js';
import type { Comment } from '../src/comments/types.js';

const PAGE = 'http://localhost:5173/about';

const comment = (id: string): Comment => ({
	id,
	body: id,
	status: 'open',
	createdAt: 1,
	updatedAt: 1,
	url: PAGE,
	selector: 'body > p:nth-of-type(1)',
	rect: { x: 0, y: 0, width: 1, height: 1 },
	viewport: { width: 100, height: 100 },
	location: null,
	preview: '<p>x</p>',
	screenshot: null,
	attachments: [],
});

const memory = (seed: Comment[] = []): CommentPersistence => ({
	load: async () => seed,
	save: async () => {},
});

describe('agent-side resolutions', () => {
	it('marks the comments the agent finished', () => {
		const store = createCommentStore(memory());
		store.add(comment('a'), null);
		store.add(comment('b'), null);

		store.resolveMany(['a'], 99);

		expect(store.byId('a')?.status).toBe('resolved');
		expect(store.byId('b')?.status).toBe('open');
		expect(store.visible(PAGE).map((item) => item.comment.id)).toEqual(['b']);
	});

	it('does not push again when nothing changed', () => {
		// This runs inside the reply to a sync. A commit that changes nothing
		// would push, get the same answer back, and never terminate.
		const sync = vi.fn();
		const store = createCommentStore(memory(), { sync });
		store.add(comment('a'), null);
		store.resolveMany(['a'], 2);
		sync.mockClear();

		store.resolveMany(['a'], 3);
		expect(sync).not.toHaveBeenCalled();
	});

	it('ignores ids it has never heard of', () => {
		const sync = vi.fn();
		const store = createCommentStore(memory(), { sync });
		store.add(comment('a'), null);
		sync.mockClear();

		store.resolveMany(['ghost'], 2);
		expect(sync).not.toHaveBeenCalled();
		expect(store.byId('a')?.status).toBe('open');
	});

	it('applies a whole batch at once', () => {
		const store = createCommentStore(memory());
		store.add(comment('a'), null);
		store.add(comment('b'), null);

		store.resolveMany(['a', 'b'], 5);
		expect(store.openCount()).toBe(0);
	});
});
