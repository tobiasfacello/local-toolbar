import { describe, expect, it } from 'vitest';
import { MAX_SYNC_BYTES, trimForSync } from '../src/comments/transport.js';
import type { Comment } from '../src/comments/types.js';

const comment = (id: string, createdAt: number, dataLength: number): Comment => ({
	id,
	body: 'b',
	status: 'open',
	createdAt,
	updatedAt: createdAt,
	url: 'http://x/',
	selector: 'div',
	rect: { x: 0, y: 0, width: 1, height: 1 },
	viewport: { width: 1, height: 1 },
	location: null,
	preview: '<div>',
	screenshot: null,
	attachments: [
		{
			id: `${id}-a`,
			name: null,
			mime: 'image/webp',
			width: 1,
			height: 1,
			data: 'd'.repeat(dataLength),
		},
	],
});

/** Two of these together are over the ceiling; one alone is not. */
const heavy = Math.ceil(MAX_SYNC_BYTES * 0.6);

describe('pushing more than the daemon accepts', () => {
	it('leaves a payload that already fits completely alone', () => {
		const comments = [comment('a', 1, 100), comment('b', 2, 100)];
		expect(trimForSync(comments)).toEqual(comments);
	});

	it('sheds image bytes instead of dropping comments', () => {
		// The daemon refuses an oversized body outright, which would take every
		// comment with it. Losing pixels beats the agent going blind.
		const trimmed = trimForSync([comment('old', 1, heavy), comment('new', 2, heavy)]);
		expect(trimmed).toHaveLength(2);
		expect(trimmed.map((entry) => entry.id)).toEqual(['old', 'new']);
	});

	it('sheds from the oldest first', () => {
		// The newest comment is the one the user is looking at right now.
		const trimmed = trimForSync([comment('old', 1, heavy), comment('new', 2, heavy)]);
		expect(trimmed.find((entry) => entry.id === 'old')?.attachments).toEqual([]);
		expect(trimmed.find((entry) => entry.id === 'new')?.attachments).toHaveLength(1);
	});

	it('sheds by age, not by the order it was handed', () => {
		// visible() sorts, but nothing guarantees the caller does.
		const trimmed = trimForSync([comment('new', 2, heavy), comment('old', 1, heavy)]);
		expect(trimmed.find((entry) => entry.id === 'old')?.attachments).toEqual([]);
		expect(trimmed.find((entry) => entry.id === 'new')?.attachments).toHaveLength(1);
	});

	it('stops shedding the moment it fits', () => {
		// Exactly at the ceiling still fits, so stripping the older one is enough
		// and the newer one keeps its images.
		const trimmed = trimForSync([comment('old', 1, MAX_SYNC_BYTES), comment('new', 2, MAX_SYNC_BYTES)]);
		expect(trimmed.find((entry) => entry.id === 'new')?.attachments).toHaveLength(1);
	});

	it('keeps shedding until it fits, even if that means all of them', () => {
		// One comment on its own over the ceiling: nothing short of stripping every
		// one of them gets the payload under it.
		const trimmed = trimForSync([
			comment('a', 1, MAX_SYNC_BYTES + 1),
			comment('b', 2, MAX_SYNC_BYTES + 1),
		]);
		expect(trimmed.every((entry) => entry.attachments.length === 0)).toBe(true);
		expect(trimmed).toHaveLength(2);
	});

	it('counts the screenshot too, not only the attachments', () => {
		// The automatic screenshot is a data URI on the same payload; ignoring it
		// would let the push sail past the ceiling it exists to respect.
		const one = { ...comment('a', 1, 0), attachments: [], screenshot: 'd'.repeat(heavy) };
		const two = { ...comment('b', 2, 0), attachments: [], screenshot: 'd'.repeat(heavy) };
		const trimmed = trimForSync([one, two]);
		expect(trimmed.find((entry) => entry.id === 'a')?.screenshot).toBeNull();
	});
});
