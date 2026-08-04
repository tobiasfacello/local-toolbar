import { beforeEach, describe, expect, it } from 'vitest';
import { createPersistence } from '../src/comments/persistence.js';

const store = (comments: unknown[]) =>
	localStorage.setItem('local-toolbar:comments', JSON.stringify(comments));

const base = { id: 'a', body: 'hi', selector: 'div', url: 'http://x/' };

beforeEach(() => localStorage.clear());

describe('loading comments written by an older version', () => {
	it('gives a comment with no attachments field an empty list', async () => {
		// Storage outlives the code that wrote it. Every comment on disk right now
		// predates this field, and reading one must not hand `undefined` to the
		// views that iterate it.
		store([base]);
		const [comment] = await createPersistence().load();
		expect(comment.attachments).toEqual([]);
	});

	it('keeps attachments that are already there', async () => {
		const attachment = {
			id: 'z',
			name: null,
			mime: 'image/webp',
			width: 2,
			height: 2,
			data: 'data:,',
		};
		store([{ ...base, attachments: [attachment] }]);
		const [comment] = await createPersistence().load();
		expect(comment.attachments).toEqual([attachment]);
	});

	it('drops an attachments value that is not a list', async () => {
		store([{ ...base, attachments: 'broken' }]);
		const [comment] = await createPersistence().load();
		expect(comment.attachments).toEqual([]);
	});
});
