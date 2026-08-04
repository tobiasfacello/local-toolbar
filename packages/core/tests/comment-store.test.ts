import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createComment } from '../src/comments/create.js';
import { createCommentStore, samePage, type CommentPersistence } from '../src/comments/store.js';
import type { Comment } from '../src/comments/types.js';

const PAGE = 'http://localhost:5173/about';

const memory = (seed: Comment[] = []): CommentPersistence & { saved: Comment[][] } => {
	const saved: Comment[][] = [];
	return {
		saved,
		load: async () => seed,
		save: async (comments) => {
			saved.push(comments);
		},
	};
};

const draft = (body: string, element: Element, id: string, now: number): Comment =>
	createComment({
		body,
		element,
		context: {
			componentName: 'About',
			source: { fileName: 'src/About.tsx', lineNumber: 24, columnNumber: 6 },
			listItemKey: null,
		} as never,
		screenshot: null,
		attachments: [],
		url: PAGE,
		now,
		id,
	});

const mount = (html: string): Element => {
	document.body.innerHTML = html;
	return document.querySelector('[data-target]') as Element;
};

describe('samePage', () => {
	it('ignores the hash, which is not a different page', () => {
		expect(samePage('http://x/a#one', 'http://x/a#two')).toBe(true);
	});

	it('treats a different query as a different page', () => {
		expect(samePage('http://x/a?id=1', 'http://x/a?id=2')).toBe(false);
	});
});

describe('comment store', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	it('persists on every mutation, because storage is the source of truth', async () => {
		// Pins have to come back after a reload whether or not an agent is running.
		const store = memory();
		const comments = createCommentStore(store);
		const element = mount('<div id="r"><p data-target>hi</p></div>');

		comments.add(draft('first', element, 'a', 1), element);
		expect(store.saved).toHaveLength(1);
		comments.edit('a', 'second', 2);
		expect(store.saved).toHaveLength(2);
		expect(store.saved[1]?.[0]?.body).toBe('second');
	});

	it('pushes only open comments to the agent', () => {
		const sync = vi.fn();
		const comments = createCommentStore(memory(), { sync });
		const element = mount('<div id="r"><p data-target>hi</p></div>');

		comments.add(draft('do this', element, 'a', 1), element);
		comments.setStatus('a', 'resolved', 2);

		expect(sync.mock.calls.at(-1)?.[0]).toEqual([]);
	});

	it('numbers pins in creation order, not storage order', () => {
		const comments = createCommentStore(memory());
		const element = mount('<div id="r"><p data-target>hi</p></div>');
		comments.add(draft('later', element, 'b', 200), element);
		comments.add(draft('earlier', element, 'a', 100), element);

		expect(comments.visible(PAGE).map((item) => [item.index, item.comment.id])).toEqual([
			[1, 'a'],
			[2, 'b'],
		]);
	});

	it('hides comments left on another page but keeps counting them', () => {
		const comments = createCommentStore(memory());
		const element = mount('<div id="r"><p data-target>hi</p></div>');
		const other = { ...draft('elsewhere', element, 'x', 1), url: 'http://localhost:5173/work' };
		comments.add(other, null);

		expect(comments.visible(PAGE)).toHaveLength(0);
		expect(comments.openCount()).toBe(1);
	});

	it('keeps a comment whose element vanished, marked orphaned', async () => {
		// Dropping it would lose the user's work. The pin falls back to its stored
		// rect so it is still reachable.
		const element = mount('<div id="r"><p data-target>hi</p></div>');
		const stored = draft('still wanted', element, 'a', 1);
		const comments = createCommentStore(memory([stored]));

		document.body.innerHTML = '<div id="r"></div>';
		await comments.load(PAGE);

		const [entry] = comments.visible(PAGE);
		expect(entry?.comment.id).toBe('a');
		expect(entry?.element).toBe(null);
	});

	it('re-anchors a comment whose element came back', async () => {
		const element = mount('<div id="r"><p data-target>Original text</p></div>');
		const stored = draft('x', element, 'a', 1);
		const comments = createCommentStore(memory([stored]));

		await comments.load(PAGE);
		expect(comments.visible(PAGE)[0]?.element).not.toBe(null);
	});

	it('drops the anchor along with the comment on delete', () => {
		const comments = createCommentStore(memory());
		const element = mount('<div id="r"><p data-target>hi</p></div>');
		comments.add(draft('x', element, 'a', 1), element);
		comments.remove('a');

		expect(comments.visible(PAGE)).toHaveLength(0);
		expect(comments.byId('a')).toBe(null);
	});

	it('resolving hides the pin without deleting the record', () => {
		const comments = createCommentStore(memory());
		const element = mount('<div id="r"><p data-target>hi</p></div>');
		comments.add(draft('x', element, 'a', 1), element);
		comments.setStatus('a', 'resolved', 2);

		expect(comments.visible(PAGE)).toHaveLength(0);
		expect(comments.byId('a')?.status).toBe('resolved');
	});

	it('syncs the full open set on load so the agent never sees a partial state', async () => {
		const sync = vi.fn();
		const element = mount('<div id="r"><p data-target>hi</p></div>');
		const seed = [draft('a', element, 'a', 1), draft('b', element, 'b', 2)];
		const comments = createCommentStore(memory(seed), { sync });

		await comments.load(PAGE);
		expect(sync.mock.calls[0]?.[0]).toHaveLength(2);
	});
});

describe('what resolving costs', () => {
	const withImages = (id: string, status: 'open' | 'resolved', updatedAt: number): Comment => ({
		id,
		body: 'b',
		status,
		createdAt: 1,
		updatedAt,
		url: PAGE,
		selector: 'div',
		rect: { x: 0, y: 0, width: 1, height: 1 },
		viewport: { width: 1, height: 1 },
		location: null,
		preview: '<div>',
		screenshot: 'data:image/png;base64,AAAA',
		attachments: [
			{ id: 'a1', name: null, mime: 'image/webp', width: 1, height: 1, data: 'data:huge' },
		],
	});

	it('drops the images the moment a comment is resolved', async () => {
		// Nothing in the package reads a resolved comment, so its images are dead
		// weight from that instant on — and with attachments that dead weight is
		// megabytes, not kilobytes.
		const comments = createCommentStore(memory([withImages('a', 'open', 10)]));
		await comments.load(PAGE);
		comments.setStatus('a', 'resolved', 20);

		expect(comments.byId('a')?.attachments).toEqual([]);
		expect(comments.byId('a')?.screenshot).toBeNull();
		// The text and the location are the whole point of keeping the record.
		expect(comments.byId('a')?.body).toBe('b');
	});

	it('drops them just the same when the agent is the one resolving', async () => {
		const comments = createCommentStore(memory([withImages('a', 'open', 10)]));
		await comments.load(PAGE);
		comments.resolveMany(['a'], 20);

		expect(comments.byId('a')?.attachments).toEqual([]);
		expect(comments.byId('a')?.screenshot).toBeNull();
	});

	it('purges resolved comments past the retention window at load', async () => {
		const now = 1_000_000_000;
		const week = 7 * 24 * 60 * 60 * 1000;
		const comments = createCommentStore(
			memory([
				withImages('old', 'resolved', now - week - 1),
				withImages('recent', 'resolved', now - 1000),
				withImages('open', 'open', now - week - 1),
			]),
		);

		await comments.load(PAGE, now);

		expect(comments.byId('old')).toBeNull();
		expect(comments.byId('recent')).not.toBeNull();
		// An open comment is never purged, however old it is.
		expect(comments.byId('open')).not.toBeNull();
	});

	it('writes the purge back so it is not redone on every load', async () => {
		const now = 1_000_000_000;
		const store = memory([
			withImages('old', 'resolved', now - 8 * 24 * 60 * 60 * 1000),
			withImages('open', 'open', 1),
		]);
		const comments = createCommentStore(store);

		await comments.load(PAGE, now);

		expect(store.saved.at(-1)?.map((entry) => entry.id)).toEqual(['open']);
	});

	it('does not rewrite storage when there was nothing to purge', async () => {
		// load runs on every page view. A save on each one would rewrite the whole
		// comment set for no change at all.
		const store = memory([withImages('open', 'open', 1)]);
		const comments = createCommentStore(store);

		await comments.load(PAGE, 1000);

		expect(store.saved).toHaveLength(0);
	});
});
