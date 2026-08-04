import { describe, expect, it } from 'vitest';
import {
	acceptImages,
	attachmentBytes,
	MAX_ATTACHMENTS,
	MAX_COMMENT_BYTES,
	type ImageCodec,
} from '../src/comments/attachments.js';
import type { Attachment } from '../src/comments/types.js';

/**
 * jsdom has neither createImageBitmap nor OffscreenCanvas. The decisions are the
 * point, so the pixels go behind an interface and the tests drive it with a fake.
 */
const fakeCodec = (width: number, height: number, encodedBytes = 100): ImageCodec => ({
	decode: async () => ({ width, height, source: {} as CanvasImageSource }),
	encode: async () => new Blob([new Uint8Array(encodedBytes)], { type: 'image/webp' }),
});

const file = (type = 'image/png', bytes = 10) =>
	new File([new Uint8Array(bytes)], 'a.png', { type });

const existing = (count: number, dataLength = 10): Attachment[] =>
	Array.from({ length: count }, (_, index) => ({
		id: `e${index}`,
		name: null,
		mime: 'image/webp',
		width: 1,
		height: 1,
		data: 'd'.repeat(dataLength),
	}));

let counter = 0;
const ids = () => `id-${counter++}`;

describe('accepting an image', () => {
	it('passes a small image through without re-encoding it', async () => {
		// Re-encoding everything would flatten an animated GIF and drop a PNG's
		// alpha for no gain. Only what breaks the budget gets touched.
		const { accepted } = await acceptImages([file('image/gif')], [], fakeCodec(200, 100), ids);
		expect(accepted).toHaveLength(1);
		expect(accepted[0].mime).toBe('image/gif');
		expect(accepted[0].width).toBe(200);
	});

	it('resizes and re-encodes an image past the edge limit', async () => {
		const { accepted } = await acceptImages([file()], [], fakeCodec(3200, 1600), ids);
		expect(accepted[0].mime).toBe('image/webp');
		expect(accepted[0].width).toBe(1600);
		// The aspect ratio has to survive, or every wide mockup arrives squashed.
		expect(accepted[0].height).toBe(800);
	});

	it('refuses the fifth image', async () => {
		const { accepted, rejected } = await acceptImages(
			[file()],
			existing(MAX_ATTACHMENTS),
			fakeCodec(10, 10),
			ids,
		);
		expect(accepted).toEqual([]);
		expect(rejected[0]).toContain(String(MAX_ATTACHMENTS));
	});

	it('counts what is already attached against the byte budget', async () => {
		// The budget is per comment, not per image: images that each fit on their
		// own can still be too much together.
		const nearlyFull = existing(1, MAX_COMMENT_BYTES - 50);
		const { accepted, rejected } = await acceptImages(
			[file()],
			nearlyFull,
			fakeCodec(4000, 4000, MAX_COMMENT_BYTES),
			ids,
		);
		expect(accepted).toEqual([]);
		expect(rejected).toHaveLength(1);
	});

	it('rejects one unreadable file without losing the others', async () => {
		const codec: ImageCodec = {
			decode: async (blob) => {
				if (blob.type === 'image/broken') throw new Error('nope');
				return { width: 10, height: 10, source: {} as CanvasImageSource };
			},
			encode: async () => new Blob([new Uint8Array(10)], { type: 'image/webp' }),
		};
		const { accepted, rejected } = await acceptImages(
			[file('image/broken'), file('image/png')],
			[],
			codec,
			ids,
		);
		expect(accepted).toHaveLength(1);
		expect(rejected).toHaveLength(1);
	});

	it('measures a list by the length of its data URIs', () => {
		expect(attachmentBytes(existing(2, 5))).toBe(10);
	});
});
