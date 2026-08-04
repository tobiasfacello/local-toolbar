import { describe, expect, it } from 'vitest';
import { hasFiles, imagesFrom } from '../src/comments/drop.js';

const transfer = (files: File[], types: string[] = ['Files']) =>
	({ files, types, items: [] }) as unknown as DataTransfer;

const file = (name: string, type: string) => new File(['x'], name, { type });

describe('reading a drop or a paste', () => {
	it('keeps images and drops everything else', () => {
		const png = file('a.png', 'image/png');
		const found = imagesFrom(transfer([png, file('notes.pdf', 'application/pdf')]));
		expect(found).toEqual([png]);
	});

	it('survives an empty transfer', () => {
		expect(imagesFrom(transfer([]))).toEqual([]);
		expect(imagesFrom(null)).toEqual([]);
	});

	it('recognises a file drag and ignores a drag of page text', () => {
		// A user dragging a selection inside the host app must not light up the
		// drop zone. `types` is the only thing that says which kind of drag this
		// is — `files` is empty during a dragover either way, because the browser
		// withholds the contents until the drop actually happens.
		expect(hasFiles(transfer([], ['Files']))).toBe(true);
		expect(hasFiles(transfer([], ['text/plain']))).toBe(false);
		expect(hasFiles(null)).toBe(false);
	});
});
