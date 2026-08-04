import type { Attachment } from './types.js';

/** Four fit a 2×2 grid under the textarea. More than that is an album. */
export const MAX_ATTACHMENTS = 4;
/** A UI mockup stays legible here; the screenshot's own 1200 loses small text. */
export const MAX_EDGE = 1600;
export const ENCODE_MIME = 'image/webp';
export const ENCODE_QUALITY = 0.85;
export const MAX_COMMENT_BYTES = 2 * 1024 * 1024;

/**
 * The pixel work, behind an interface.
 *
 * jsdom has neither `createImageBitmap` nor `OffscreenCanvas`, and the decisions
 * this module makes — pass through, resize, refuse — are exactly what must not
 * go untested. The real codec is verified by hand in a browser; every branch
 * around it is driven by a fake.
 */
export interface ImageCodec {
	decode(blob: Blob): Promise<{ width: number; height: number; source: CanvasImageSource }>;
	encode(
		source: CanvasImageSource,
		width: number,
		height: number,
		mime: string,
		quality: number,
	): Promise<Blob>;
}

export const browserCodec: ImageCodec = {
	decode: async (blob) => {
		const bitmap = await createImageBitmap(blob);
		return { width: bitmap.width, height: bitmap.height, source: bitmap };
	},
	encode: async (source, width, height, mime, quality) => {
		const canvas = new OffscreenCanvas(width, height);
		const context = canvas.getContext('2d');
		if (!context) throw new Error('no 2d context');
		context.drawImage(source, 0, 0, width, height);
		return canvas.convertToBlob({ type: mime, quality });
	},
};

const toDataUrl = (blob: Blob): Promise<string> =>
	new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error ?? new Error('unreadable'));
		reader.readAsDataURL(blob);
	});

/** What a list costs in storage and on the wire: the data URIs themselves. */
export const attachmentBytes = (list: Attachment[]): number =>
	list.reduce((total, item) => total + item.data.length, 0);

/** Scales the longer side down to MAX_EDGE, keeping the aspect ratio. */
const fit = (width: number, height: number) => {
	const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale)),
	};
};

const kilobytes = (bytes: number) => `${Math.ceil(bytes / 1024)} KB`;

/**
 * Turns dropped or pasted files into attachments, or says why it will not.
 *
 * Never throws, and never gives up on the rest of a batch because one file was
 * bad: the caller gets the ones that fit plus a message per rejection. Writing a
 * comment has to stay possible no matter what was dropped on it.
 *
 * An image that already fits passes through untouched. Re-encoding everything
 * would flatten an animated GIF and discard a PNG's alpha to buy nothing.
 */
export const acceptImages = async (
	files: File[],
	existing: Attachment[],
	codec: ImageCodec = browserCodec,
	id: () => string = () => crypto.randomUUID(),
): Promise<{ accepted: Attachment[]; rejected: string[] }> => {
	const accepted: Attachment[] = [];
	const rejected: string[] = [];
	let used = attachmentBytes(existing);

	for (const file of files) {
		if (existing.length + accepted.length >= MAX_ATTACHMENTS) {
			rejected.push(`No entran más de ${MAX_ATTACHMENTS} imágenes por comentario.`);
			continue;
		}

		let decoded: { width: number; height: number; source: CanvasImageSource };
		try {
			decoded = await codec.decode(file);
		} catch {
			rejected.push(`No se pudo leer ${file.name || 'la imagen'}.`);
			continue;
		}

		const target = fit(decoded.width, decoded.height);
		const oversized = target.width !== decoded.width || target.height !== decoded.height;

		let data: string;
		let mime = file.type;
		let width = decoded.width;
		let height = decoded.height;

		try {
			if (oversized) {
				const blob = await codec.encode(
					decoded.source,
					target.width,
					target.height,
					ENCODE_MIME,
					ENCODE_QUALITY,
				);
				data = await toDataUrl(blob);
				mime = ENCODE_MIME;
				width = target.width;
				height = target.height;
			} else {
				data = await toDataUrl(file);
			}
		} catch {
			rejected.push(`No se pudo procesar ${file.name || 'la imagen'}.`);
			continue;
		}

		if (used + data.length > MAX_COMMENT_BYTES) {
			rejected.push(
				`${file.name || 'La imagen'} pesa ${kilobytes(data.length)} y quedan ` +
					`${kilobytes(Math.max(0, MAX_COMMENT_BYTES - used))}.`,
			);
			continue;
		}

		used += data.length;
		accepted.push({ id: id(), name: file.name || null, mime, width, height, data });
	}

	return { accepted, rejected };
};
