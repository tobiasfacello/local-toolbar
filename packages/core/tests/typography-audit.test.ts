import { describe, expect, it, vi } from 'vitest';
import { createTypographyTool, familySprawl, nearMissSizes } from '../src/diagnostics/typography-audit.js';

describe('nearMissSizes', () => {
	it('reports two sizes a pixel or two apart', () => {
		expect(nearMissSizes([16, 15])).toEqual([{ a: 15, b: 16 }]);
	});

	it('says nothing about a real step in the scale', () => {
		expect(nearMissSizes([16, 24])).toEqual([]);
	});

	it('says nothing about the same size twice', () => {
		expect(nearMissSizes([16, 16])).toEqual([]);
	});

	it('reports one finding when several elements repeat the same clashing pair', () => {
		// Sorting groups repeats together with a difference of zero, which the
		// `difference > 0` guard skips on its own — proving the pair collapses
		// to one entry regardless of how many elements repeat each size, with
		// no separate dedup step required.
		expect(nearMissSizes([16, 15, 16, 15])).toEqual([{ a: 15, b: 16 }]);
	});
});

describe('familySprawl', () => {
	it('says nothing about three families', () => {
		expect(familySprawl(['Inter', 'Georgia', 'monospace'])).toEqual([]);
	});

	it('reports every family once past the limit', () => {
		const found = familySprawl(['Inter', 'Georgia', 'monospace', 'Comic Sans', 'Inter']);

		expect(found).toEqual(['Inter', 'Georgia', 'monospace', 'Comic Sans']);
	});
});

describe('createTypographyTool', () => {
	/**
	 * Every stylesheet read goes through the `styleSheets` getter, so counting
	 * calls to it during a scan is a proxy for how many times the scan
	 * re-flattens the page's CSS. If that cost scaled with the number of
	 * scanned elements, this count would grow between the two runs below; a
	 * scan that flattens once up front produces the same count regardless of
	 * how many elements it walks.
	 */
	const scanAndCountStyleSheetReads = async (elementCount: number): Promise<number> => {
		document.head.replaceChildren();
		document.body.replaceChildren();

		const style = document.createElement('style');
		style.textContent = ':root { --text-lg: 18px; } p { font-size: 16px; }';
		document.head.append(style);

		for (let index = 0; index < elementCount; index += 1) {
			const paragraph = document.createElement('p');
			paragraph.textContent = `Párrafo ${index}`;
			document.body.append(paragraph);
		}

		// Not appended to the document, so it excludes nothing — its only job
		// here is to satisfy the required option.
		const excludeHost = document.createElement('div');
		const spy = vi.spyOn(document, 'styleSheets', 'get');

		await createTypographyTool({ excludeHost }).start(() => {});

		const reads = spy.mock.calls.length;
		spy.mockRestore();
		return reads;
	};

	it('flattens the stylesheet once per scan, not once per scanned element', async () => {
		const few = await scanAndCountStyleSheetReads(3);
		const many = await scanAndCountStyleSheetReads(60);

		expect(many).toBe(few);
	});
});
