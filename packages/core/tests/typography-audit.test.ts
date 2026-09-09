import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTypographyTool, familySprawl, nearMissSizes } from '../src/diagnostics/typography-audit.js';
import type { Finding } from '../src/diagnostics/types.js';

describe('nearMissSizes', () => {
	it('reports two sizes a pixel apart', () => {
		expect(nearMissSizes([16, 15])).toEqual([{ a: 15, b: 16 }]);
	});

	it('says nothing about a real step in the scale', () => {
		expect(nearMissSizes([16, 24])).toEqual([]);
	});

	it('says nothing about the adjacent steps of a real type scale', () => {
		// Tailwind's small end, text-xs through text-xl: every adjacent pair
		// differs by exactly 2, so an inclusive comparison called a deliberate
		// scale four defects — on Bootstrap and Material's 14/16 too.
		expect(nearMissSizes([12, 14, 16, 18, 20])).toEqual([]);
	});

	it('pins the boundary from both sides', () => {
		// A threshold no test can move is not a threshold: 2px is the smallest
		// step a real scale takes, 1px is the typo.
		expect(nearMissSizes([16, 18])).toEqual([]);
		expect(nearMissSizes([16, 17])).toEqual([{ a: 16, b: 17 }]);
	});

	it('says nothing about the same size twice', () => {
		expect(nearMissSizes([16, 16])).toEqual([]);
	});

	it('scales the threshold with the page\'s own rem basis', () => {
		// `html { font-size: 62.5% }` makes 1rem 10px, so Tailwind's small end
		// computes to 7.5 / 8.75 / 10 / 11.25 — a correct scale whose adjacent pairs
		// are 1.25px apart. Against an absolute 2px every one of them was a clash:
		// four findings on a page with no defect in it.
		expect(nearMissSizes([7.5, 8.75, 10, 11.25], 10)).toEqual([]);
		// And the clash the auditor exists for is still a clash at that root: an
		// eighth of 10px is 1.25, so 0.6 apart is inside it.
		expect(nearMissSizes([10, 10.6], 10)).toEqual([{ a: 10, b: 10.6 }]);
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

const styleSheet = (css: string): void => {
	const style = document.createElement('style');
	style.textContent = css;
	document.head.append(style);
};

/** jsdom computes no layout, so anything meant to read as rendered says its own size. */
const stubRect = (element: Element, width: number, height: number): void => {
	element.getBoundingClientRect = () => ({ left: 0, top: 0, width, height }) as DOMRect;
};

/** One typography scan of `document.body`, with the overlay host outside the tree. */
const scan = async (): Promise<Finding[]> => {
	const excludeHost = document.createElement('div');
	const emitted: Finding[] = [];
	await createTypographyTool({ excludeHost }).start((batch) => emitted.push(...batch));
	return emitted;
};

describe('createTypographyTool — what counts as typography', () => {
	beforeEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
		// `*` rather than an inherited declaration, because jsdom does not inherit
		// font-size through `getComputedStyle` — and because it gives the script and
		// the hidden paragraph a matching size too, so each of them really would
		// produce a finding if the walk still reached it. A literal, so `via` stays
		// null and the token is reported as one the CSS did not use.
		styleSheet(':root { --text-base: 16px; } * { font-size: 16px; }');
	});

	it('audits visible text and neither script source nor a hidden subtree', async () => {
		// One page, three elements, one expected finding. Reported together because
		// each on its own is indistinguishable from a dead auditor: jsdom lays
		// nothing out, so "no finding" is the default answer for everything.
		const source = document.createElement('script');
		// Shaped like Next.js's flight payload but harmless: jsdom evaluates an
		// appended inline script, and what is under test is the text it carries.
		source.textContent = 'var __flight = [1, "a:I[123,[],\\"\\"]"];';
		// Rendered on purpose: a docs page that writes `script { display: block }`
		// shows its own source, and the text is still JavaScript.
		stubRect(source, 400, 20);

		const hidden = document.createElement('div');
		hidden.style.display = 'none';
		const buried = document.createElement('p');
		buried.textContent = 'Nadie ve esto';
		hidden.append(buried);

		const visible = document.createElement('p');
		visible.textContent = 'Texto que se ve';
		stubRect(visible, 400, 20);

		document.body.append(source, hidden, visible);

		const findings = await scan();
		const tokens = findings.filter((finding) => finding.id.startsWith('type:token:'));

		expect(tokens).toHaveLength(1);
		expect(tokens[0].element).toBe(visible);
		expect(tokens[0].preview).not.toContain('__next_f');
	});

	it('keys a finding on the element, so identical text in two places is two findings', async () => {
		// Header and footer nav links with the same label serialise identically, so
		// a content-derived id collapsed them onto one row pointing at the last one.
		const [header, footer] = ['header', 'footer'].map((tag) => {
			const region = document.createElement(tag);
			const link = document.createElement('a');
			link.textContent = 'Contacto';
			stubRect(link, 80, 20);
			region.append(link);
			return region;
		});
		document.body.append(header, footer);

		const first = await scan();
		const ids = first.filter((finding) => finding.id.startsWith('type:token:')).map((finding) => finding.id);

		expect(ids).toHaveLength(2);
		expect(new Set(ids).size).toBe(2);

		// And the other half of the `Finding.id` contract: a re-scan of a page
		// nothing changed on has to produce the same ids, or every scan doubles the
		// list instead of updating it.
		const second = await scan();
		const again = second.filter((finding) => finding.id.startsWith('type:token:')).map((finding) => finding.id);

		expect(again).toEqual(ids);
	});
});
