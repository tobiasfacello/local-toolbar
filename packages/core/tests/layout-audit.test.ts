import { beforeEach, describe, expect, it } from 'vitest';
import {
	createLayoutTool,
	inconsistentGaps,
	MAX_COMPARED,
	nearMissAlignments,
	type OffScale,
	offScaleValues,
} from '../src/diagnostics/layout.js';
import type { Finding } from '../src/diagnostics/types.js';
import { readTokens, type TokenIndex } from '../src/measure/tokens.js';
import type { EdgeSizes, Rect } from '../src/measure/types.js';

const rect = (left: number, top: number, width = 100, height = 40): Rect => ({
	left,
	top,
	width,
	height,
});

describe('nearMissAlignments', () => {
	it('reports siblings that miss an alignment by a little', () => {
		const found = nearMissAlignments([rect(0, 0), rect(3, 60)]);

		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({ edge: 'left', offBy: 3, indexA: 0, indexB: 1 });
	});

	it('stops comparing past MAX_COMPARED siblings', () => {
		// Uncapped this is O(n²) `relate` calls in one synchronous scan: a 500-row
		// table is 124,750 of them, enough to block the main thread until
		// `run_audit` answers that the tab is "still working". Every rect here
		// near-misses every other on `left`, so an uncapped pass reports one pair per
		// combination and a capped one reports only the combinations it looked at.
		const many = Array.from({ length: MAX_COMPARED + 8 }, (_, index) => rect(index % 2 === 0 ? 0 : 3, index * 60));

		// Only the pairs whose lefts differ near-miss — two rects at the same left
		// align exactly — so a pass over the first n reports (n/2)² of them. Capped
		// that is 256 against the 400 an uncapped pass over all 40 would report.
		const found = nearMissAlignments(many);

		expect(found).toHaveLength((MAX_COMPARED / 2) ** 2);
		expect(found.every((miss) => miss.indexB < MAX_COMPARED)).toBe(true);
	});

	it('says nothing about an exact alignment', () => {
		expect(nearMissAlignments([rect(0, 0), rect(0, 60)])).toEqual([]);
	});

	it('says nothing when they are simply in different places', () => {
		expect(nearMissAlignments([rect(0, 0), rect(60, 60)])).toEqual([]);
	});

	it('ignores a sub-pixel difference, which is a rounding artefact', () => {
		expect(nearMissAlignments([rect(0, 0), rect(0.3, 60)])).toEqual([]);
	});

	it('reports both axes when a pair near-misses on each independently', () => {
		// Different-sized elements sharing a row origin (left, offBy 2) plus an
		// unrelated vertical margin bug (top, offBy 3) — two real problems, not
		// one restated twice, and collapsing to a single axis group would lose
		// whichever one `relate` lists second.
		const found = nearMissAlignments([rect(0, 0, 100, 40), rect(2, 3, 300, 90)]);

		expect(found).toHaveLength(2);
		expect(found).toContainEqual({ edge: 'left', offBy: 2, indexA: 0, indexB: 1 });
		expect(found).toContainEqual({ edge: 'top', offBy: 3, indexA: 0, indexB: 1 });
	});

	it('reports nothing just below MIN_OFFSET and one finding right at it', () => {
		expect(nearMissAlignments([rect(0, 0), rect(0.49, 60)])).toEqual([]);

		const atThreshold = nearMissAlignments([rect(0, 0), rect(0.5, 60)]);
		expect(atThreshold).toHaveLength(1);
		expect(atThreshold[0]).toMatchObject({ edge: 'left', offBy: 0.5 });
	});

	it('reports a finding right at MAX_OFFSET and nothing just past it', () => {
		const atThreshold = nearMissAlignments([rect(0, 0), rect(4, 60)]);
		expect(atThreshold).toHaveLength(1);
		expect(atThreshold[0]).toMatchObject({ edge: 'left', offBy: 4 });

		expect(nearMissAlignments([rect(0, 0), rect(4.01, 60)])).toEqual([]);
	});
});

describe('inconsistentGaps', () => {
	it('reports a gap that nearly matches its neighbours', () => {
		// Gaps of 24, 22, 24 down a column.
		const found = inconsistentGaps([rect(0, 0), rect(0, 64), rect(0, 126), rect(0, 190)]);

		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({ axis: 'vertical', value: 22, expected: 24 });
	});

	it('says nothing when every gap is equal', () => {
		expect(inconsistentGaps([rect(0, 0), rect(0, 64), rect(0, 128)])).toEqual([]);
	});

	it('says nothing about a deliberate hierarchy', () => {
		// 24 then 80: nobody typed 80 meaning 24.
		expect(inconsistentGaps([rect(0, 0), rect(0, 64), rect(0, 184)])).toEqual([]);
	});

	it('needs three children before a gap has neighbours to disagree with', () => {
		expect(inconsistentGaps([rect(0, 0), rect(0, 64)])).toEqual([]);
	});

	it('reports an outlier just under MAX_GAP_DIFFERENCE', () => {
		// Gaps of 24, 24, 31: the mode (24) has frequency 2, so the short-circuit
		// on a single-occurrence mode never triggers, and the outlier's
		// difference from it (7) is what actually reaches the ceiling check.
		const found = inconsistentGaps([rect(0, 0), rect(0, 64), rect(0, 128), rect(0, 199)]);

		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({ axis: 'vertical', value: 31, expected: 24 });
	});

	it('says nothing about a grid whose two axes are deliberately different', () => {
		// `gap: 24px 20px` on a wrapped two-column grid: 20 across every row, 24
		// down between them. A mode drawn from both axes at once picks 20 (the more
		// numerous), and every 24 then reports as a 4px break — a `serious` finding
		// on one of the most ordinary layouts there is.
		const wrapped = [
			rect(0, 0),
			rect(120, 0),
			rect(0, 64),
			rect(120, 64),
			rect(0, 128),
			rect(120, 128),
		];

		expect(inconsistentGaps(wrapped)).toEqual([]);
	});

	it('reports a break on one axis while the other stays uniform', () => {
		// Same wrapped shape with a fourth row 4px too far down: 20/20/20/20 across
		// is silent, 24/24/28 down carries the one real break.
		const wrapped = [
			rect(0, 0),
			rect(120, 0),
			rect(0, 64),
			rect(120, 64),
			rect(0, 128),
			rect(120, 128),
			rect(0, 196),
			rect(120, 196),
		];

		const found = inconsistentGaps(wrapped);

		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({ axis: 'vertical', value: 28, expected: 24 });
	});

	it('says nothing about an outlier right at MAX_GAP_DIFFERENCE', () => {
		// Same run, but the last gap is 32: a difference of 8 from the mode,
		// exactly the ceiling, which the auditor treats as a decision, not a typo.
		const found = inconsistentGaps([rect(0, 0), rect(0, 64), rect(0, 128), rect(0, 200)]);

		expect(found).toEqual([]);
	});
});

describe('offScaleValues', () => {
	const index = { byName: new Map(), byValue: new Map([['24px', ['--space-3']]]), usedWith: new Map() };

	/**
	 * `offScaleValues` as it reads on an element that typed every edge out by
	 * hand — the only shape it has anything to say about. What the cascade
	 * answers instead (nothing at all, a token, a keyword) is the subject of the
	 * three tests below this block.
	 */
	const offScale = (
		edges: EdgeSizes,
		property: 'padding' | 'margin',
		tokens: TokenIndex = index,
	): OffScale[] =>
		offScaleValues(
			edges,
			property,
			tokens,
			new Map(
				(['top', 'right', 'bottom', 'left'] as const).map((side) => [
					`${property}-${side}`,
					{ token: null, value: `${edges[side]}px` },
				]),
			),
		);

	it('reports a padding that matches no token', () => {
		const found = offScale({ top: 22, right: 0, bottom: 0, left: 0 }, 'padding');

		expect(found).toEqual([{ side: 'top', property: 'padding', value: '22px' }]);
	});

	it('says nothing about a value that is a token', () => {
		expect(offScale({ top: 24, right: 0, bottom: 0, left: 0 }, 'padding')).toEqual([]);
	});

	it('says nothing about zero, which is never a token violation', () => {
		expect(offScale({ top: 0, right: 0, bottom: 0, left: 0 }, 'padding')).toEqual([]);
	});

	it('says nothing about the 1px and 2px padding a user agent gives a form control', () => {
		// Thirteen of the fourteen false positives one playground page produced
		// were this: values the browser supplies, measured against a scale they
		// were never meant to be on.
		expect(offScale({ top: 2, right: 1, bottom: 2, left: 1 }, 'padding')).toEqual([]);
	});

	it('pins the floor from both sides', () => {
		// 4px is `p-1` on Tailwind — a real step somebody chose. 3px is not a
		// step in any scale.
		expect(offScale({ top: 4, right: 0, bottom: 0, left: 0 }, 'padding')).toEqual([
			{ side: 'top', property: 'padding', value: '4px' },
		]);
		expect(offScale({ top: 3, right: 0, bottom: 0, left: 0 }, 'padding')).toEqual([]);
	});

	it('measures the floor against the magnitude, so a negative margin still counts', () => {
		// A negative margin is as deliberate as a positive one; only its size
		// says whether anybody chose it.
		expect(offScale({ top: -20, right: 0, bottom: 0, left: 0 }, 'margin')).toEqual([
			{ side: 'top', property: 'margin', value: '-20px' },
		]);
	});

	it('finds the token for a negative margin whose magnitude is on the scale', () => {
		// A pulled-up card, a negative gutter, a bleed grid: `-24px` was queried
		// against a `byValue` that holds `24px`, matched nothing, and was reported
		// off-scale — contradicting the policy the comment two lines above it states
		// verbatim, and doing it even where the token *is* indexed.
		expect(offScale({ top: 0, right: 0, bottom: 0, left: -24 }, 'margin')).toEqual([]);
	});

	it('still reports a negative margin that is genuinely off the scale', () => {
		// The other half: making the lookup unsigned must not silence the finding,
		// and the value the reader is shown stays the one the CSS says.
		expect(offScale({ top: 0, right: 0, bottom: 0, left: -13 }, 'margin')).toEqual([
			{ side: 'left', property: 'margin', value: '-13px' },
		]);
	});

	it('says nothing at all when the page declares no tokens', () => {
		const empty = { byName: new Map(), byValue: new Map(), usedWith: new Map() };

		expect(offScale({ top: 22, right: 0, bottom: 0, left: 0 }, 'padding', empty)).toEqual([]);
	});

	it('says nothing about a rem-declared scale used correctly', () => {
		// A correct `p-4` on Tailwind v4: the scale is authored in rem, the edges
		// arrive from `readBoxModel` as computed px. While the index kept the
		// authored unit this was four findings on a perfectly correct element,
		// and so was every other padded element on the page.
		document.head.replaceChildren();
		styleSheet(':root { --space-4: 1rem; --space-6: 1.5rem; }');

		const rem = readTokens();

		expect(offScale({ top: 16, right: 16, bottom: 16, left: 16 }, 'padding', rem)).toEqual([]);
		expect(offScale({ top: 24, right: 0, bottom: 24, left: 0 }, 'margin', rem)).toEqual([]);
	});

	it('says nothing about an edge that came through a token', () => {
		// A value the cascade says came through a token is on the page's scale by
		// construction, whatever the number is and whether or not the index can
		// enumerate the scale it came from. This is what a generated scale looks
		// like from here: `calc(var(--spacing) * 4)` resolves to 16px that no
		// `--space-4` will ever match.
		expect(
			offScaleValues(
				{ top: 16, right: 0, bottom: 0, left: 0 },
				'padding',
				index,
				new Map([['padding-top', { token: '--spacing', value: 'calc(var(--spacing) * 4)' }]]),
			),
		).toEqual([]);
	});

	it('says nothing about an edge nothing on this element declares', () => {
		expect(offScaleValues({ top: 22, right: 0, bottom: 0, left: 0 }, 'padding', index, new Map())).toEqual(
			[],
		);
	});

	it('says nothing about a margin the page declared as auto', () => {
		// `margin: 0 auto` computes to half the leftover space — 70px on one
		// viewport, 192px on another — and measuring that against a spacing scale
		// measures the window.
		expect(
			offScaleValues(
				{ top: 0, right: 70, bottom: 0, left: 70 },
				'margin',
				index,
				new Map([
					['margin-right', { token: null, value: 'auto' }],
					['margin-left', { token: null, value: 'auto' }],
				]),
			),
		).toEqual([]);
	});

	it('reports a margin whose matching value is a token used only for a different kind of property', () => {
		// The false-positive guard fixture's own bug (Task 23, Part 3): a
		// spacing check must not be satisfied by a token it can prove is a
		// type token — that is silently *not guarding* anything.
		const typeIndex = {
			byName: new Map(),
			byValue: new Map([['18px', ['--text-lg']]]),
			usedWith: new Map([['--text-lg', new Set(['font-size'])]]),
			spaceBase: null,
		};

		const found = offScale({ top: 0, right: 18, bottom: 0, left: 0 }, 'margin', typeIndex);

		expect(found).toEqual([{ side: 'right', property: 'margin', value: '18px' }]);
	});
});

const styleSheet = (css: string): void => {
	const style = document.createElement('style');
	style.textContent = css;
	document.head.append(style);
};

/**
 * A view that reports the given edge value for every padding and margin of the
 * elements named, and answers for the rest as jsdom does.
 *
 * jsdom computes nothing a declaration did not write, and resolves no `var()`
 * at all, so neither a value the *browser* supplies — a list's `40px`, a
 * button's `6px` — nor one a token resolves to can exist here without standing
 * in for the engine that produces it.
 */
const computing = (edges: Map<Element, string>): Window =>
	({
		document,
		getComputedStyle: (element: Element) => {
			const edge = edges.get(element);
			return edge === undefined
				? window.getComputedStyle(element)
				: {
						justifyContent: '',
						getPropertyValue: (property: string) =>
							property.startsWith('padding-') || property.startsWith('margin-') ? edge : '',
					};
		},
	}) as unknown as Window;

/** jsdom computes no layout, so every element's rect is stubbed directly. */
const stubRect = (element: HTMLElement, box: { left: number; top: number; width: number; height: number }): void => {
	element.getBoundingClientRect = () =>
		({
			left: box.left,
			top: box.top,
			width: box.width,
			height: box.height,
			right: box.left + box.width,
			bottom: box.top + box.height,
			x: box.left,
			y: box.top,
		}) as DOMRect;
};

describe('createLayoutTool', () => {
	beforeEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
	});

	it('gives distinct ids to two identical near-miss pairs in one container', async () => {
		// Four structurally identical tiles (same tag, same class, no text) —
		// previewElement returns the same string for all of them, so an id built
		// from content alone cannot tell pair (0,1) apart from pair (2,3).
		const container = document.createElement('div');
		container.className = 'row';
		const tiles = [0, 1, 2, 3].map(() => {
			const tile = document.createElement('div');
			tile.className = 'tile';
			return tile;
		});
		stubRect(tiles[0], { left: 0, top: 0, width: 50, height: 50 });
		stubRect(tiles[1], { left: 3, top: 60, width: 50, height: 50 });
		stubRect(tiles[2], { left: 200, top: 0, width: 50, height: 50 });
		stubRect(tiles[3], { left: 203, top: 60, width: 50, height: 50 });
		container.append(...tiles);
		document.body.append(container);

		const excludeHost = document.createElement('div');
		const emitted: Finding[] = [];
		await createLayoutTool({ excludeHost }).start((batch) => emitted.push(...batch));

		const aligns = emitted.filter((finding) => finding.id.startsWith('layout:align:'));
		expect(aligns).toHaveLength(2);
		expect(aligns[0].id).not.toBe(aligns[1].id);
	});

	it('gives distinct ids to off-scale findings on identical siblings', async () => {
		// Two structurally identical thumbnails, same content-derived preview —
		// the collision the review named directly ("six identical <div
		// class=\"thumb\">... in a grid").
		styleSheet(':root { --space-3: 24px; }');

		const container = document.createElement('div');
		const thumbs = [0, 200].map((left) => {
			const thumb = document.createElement('div');
			thumb.className = 'thumb';
			thumb.style.paddingTop = '22px';
			stubRect(thumb, { left, top: 0, width: 50, height: 20 });
			return thumb;
		});
		container.append(...thumbs);
		document.body.append(container);

		const excludeHost = document.createElement('div');
		const emitted: Finding[] = [];
		await createLayoutTool({ excludeHost }).start((batch) => emitted.push(...batch));

		const scales = emitted.filter((finding) => finding.id.startsWith('layout:scale:'));
		expect(scales).toHaveLength(2);
		expect(scales[0].id).not.toBe(scales[1].id);
	});

	/** Two 13px paddings on a page whose CSS is `css`, audited end to end. */
	const auditThirteen = async (
		css: string[],
	): Promise<{ scale: Finding[]; skipped: string[] }> => {
		for (const sheet of css) styleSheet(sheet);

		const container = document.createElement('div');
		const cards = [0, 200].map((left) => {
			const card = document.createElement('div');
			card.className = 'card';
			card.style.paddingTop = '13px';
			stubRect(card, { left, top: 0, width: 50, height: 20 });
			return card;
		});
		container.append(...cards);
		document.body.append(container);

		const excludeHost = document.createElement('div');
		const emitted: Finding[] = [];
		const skipped: string[] = [];
		await createLayoutTool({ excludeHost, onSuppressed: (reason) => skipped.push(reason) }).start(
			(batch) => emitted.push(...batch),
		);

		return { scale: emitted.filter((finding) => finding.id.startsWith('layout:scale:')), skipped };
	};

	it('gives distinct ids to two identical containers, and the same ids on a re-scan', async () => {
		// Two sibling icon grids, structurally identical: `previewElement` answers
		// `<div class="row" />` for both, so a content-derived id collapsed the two
		// real problems onto one row whose `element` pointed at the last container —
		// clicking it scrolled to the wrong instance.
		styleSheet(':root { --space-3: 24px; }');

		const grids = [0, 400].map((offset) => {
			const row = document.createElement('div');
			row.className = 'row';
			for (const left of [0, 60]) {
				const box = document.createElement('div');
				box.className = 'box';
				box.style.paddingTop = '22px';
				stubRect(box, { left: offset + left, top: 0, width: 50, height: 50 });
				row.append(box);
			}
			stubRect(row, { left: offset, top: 0, width: 110, height: 50 });
			return row;
		});
		document.body.append(...grids);

		const excludeHost = document.createElement('div');
		const run = async (): Promise<string[]> => {
			const emitted: Finding[] = [];
			await createLayoutTool({ excludeHost }).start((batch) => emitted.push(...batch));
			return emitted.filter((finding) => finding.id.startsWith('layout:scale:')).map((finding) => finding.id);
		};

		const first = await run();

		expect(first).toHaveLength(4);
		expect(new Set(first).size).toBe(4);
		// The other half of the `Finding.id` contract: nothing changed, so the ids
		// must not either, or `merge` appends a second copy of every finding.
		expect(await run()).toEqual(first);
	});

	it('measures the spacing of an only child and of a small element', async () => {
		// Nested inside the sibling-pair loop, `children.length < 2` and
		// `MIN_SIZE >= 8` excluded both of these from what is meant to be a
		// per-element check — silently, with no note saying the check had not run.
		styleSheet(':root { --space-3: 24px; }');

		const alone = document.createElement('aside');
		alone.style.paddingLeft = '22px';
		stubRect(alone, { left: 0, top: 0, width: 200, height: 40 });
		const only = document.createElement('p');
		stubRect(only, { left: 0, top: 0, width: 200, height: 40 });
		alone.append(only);

		const hairline = document.createElement('div');
		hairline.style.marginTop = '22px';
		stubRect(hairline, { left: 0, top: 80, width: 200, height: 2 });

		document.body.append(alone, hairline);

		const excludeHost = document.createElement('div');
		const emitted: Finding[] = [];
		await createLayoutTool({ excludeHost }).start((batch) => emitted.push(...batch));
		const scales = emitted.filter((finding) => finding.id.startsWith('layout:scale:'));

		expect(scales.map((finding) => finding.element)).toContain(alone);
		expect(scales.map((finding) => finding.element)).toContain(hairline);
	});

	it('says it only compared the first MAX_COMPARED siblings, rather than going quiet', async () => {
		const container = document.createElement('div');
		for (let index = 0; index < MAX_COMPARED + 4; index += 1) {
			const child = document.createElement('div');
			stubRect(child, { left: 0, top: index * 60, width: 50, height: 50 });
			container.append(child);
		}
		document.body.append(container);

		const excludeHost = document.createElement('div');
		const skipped: string[] = [];
		await createLayoutTool({ excludeHost, onSuppressed: (reason) => skipped.push(reason) }).start(
			() => {},
		);

		expect(skipped).toHaveLength(1);
		expect(skipped[0]).toContain(`${MAX_COMPARED}`);
	});

	it('reports the scale on a page that enumerates one and multiplies something else', async () => {
		// Bootstrap 5's `.row` on a page with a scale of its own. Suppressing here
		// hid two true findings *and* told the user the page's scale is generated,
		// which on this page is false — the blocker this round exists for.
		const { scale, skipped } = await auditThirteen([
			':root { --space-4: 16px; --space-6: 24px; }',
			'.row { --bs-gutter-y: 8px; margin-top: calc(var(--bs-gutter-y) * -1); }',
			'.card { padding: var(--space-4); }',
		]);

		expect(scale).toHaveLength(2);
		expect(skipped).toEqual([]);
	});

	it('reports the scale on a page that enumerates one and multiplies nothing', async () => {
		const { scale, skipped } = await auditThirteen([
			':root { --space-4: 16px; }',
			'.card { padding: var(--space-4); }',
		]);

		expect(scale).toHaveLength(2);
		expect(skipped).toEqual([]);
	});

	it('reports the padding a rule set and says nothing about one nothing set', async () => {
		// Two elements the engine reports the same 22px padding on, one of them
		// because a rule says so and the other because the user agent does — the
		// `40px` on a list, the `6px` on a button, the class of finding that is true
		// and useless because there is no declaration on the element to change.
		//
		// The pair is one test because each half alone is passed by a wrong
		// implementation: today's reports both, and one that asked only
		// `getPropertyValue('padding-top')` would report neither, since a shorthand
		// does not expand into its longhands until `var()` substitution is done —
		// and in jsdom, not even then.
		styleSheet(':root { --space-3: 24px; } .note { padding: 22px; }');

		const declared = document.createElement('div');
		declared.className = 'note';
		const supplied = document.createElement('div');
		for (const element of [declared, supplied]) {
			stubRect(element, { left: 0, top: 0, width: 200, height: 40 });
			document.body.append(element);
		}

		const excludeHost = document.createElement('div');
		const emitted: Finding[] = [];
		const view = computing(
			new Map([
				[declared, '22px'],
				[supplied, '22px'],
			]),
		);
		await createLayoutTool({ excludeHost, view }).start((batch) => emitted.push(...batch));
		const scales = emitted.filter((finding) => finding.id.startsWith('layout:scale:'));

		expect(scales.filter((finding) => finding.element === declared)).toHaveLength(4);
		expect(scales.filter((finding) => finding.element === supplied)).toEqual([]);
	});

	it('says nothing about a padding that came through a token the index lost', async () => {
		// Bootstrap 5.3.3's `.btn`, in shape: the token is redefined in a narrower
		// scope, so the document-global index holds `.btn-sm`'s 4px and the 6px on
		// screen matches nothing in it. Six false findings on a real page, and the
		// declaration says plainly where the value came from.
		styleSheet(':root { --space-4: 16px; }');
		styleSheet('.btn { --btn-padding-y: 0.375rem; padding: var(--btn-padding-y); }');
		styleSheet('.btn-sm { --btn-padding-y: 0.25rem; }');

		const button = document.createElement('button');
		button.className = 'btn';
		stubRect(button, { left: 0, top: 0, width: 80, height: 32 });
		document.body.append(button);

		const excludeHost = document.createElement('div');
		const emitted: Finding[] = [];
		await createLayoutTool({ excludeHost, view: computing(new Map([[button, '6px']])) }).start(
			(batch) => emitted.push(...batch),
		);

		expect(emitted.filter((finding) => finding.id.startsWith('layout:scale:'))).toEqual([]);
	});

	it('says nothing about the margin an auto declaration resolves to', async () => {
		// An `auto` margin computes to half the leftover space — 70px on a Bootstrap
		// container at one width, 192px on a centred Tailwind `main` at another — so
		// what this used to report was the viewport, on the most ordinary centring
		// idiom there is. Spelled the way `mx-auto` compiles; Bootstrap writes the
		// same thing as two longhands.
		styleSheet(':root { --space-4: 16px; }');
		styleSheet('.container { margin-inline: auto; }');

		const centred = document.createElement('div');
		centred.className = 'container';
		stubRect(centred, { left: 70, top: 0, width: 500, height: 200 });
		document.body.append(centred);

		const excludeHost = document.createElement('div');
		const emitted: Finding[] = [];
		await createLayoutTool({ excludeHost, view: computing(new Map([[centred, '70px']])) }).start(
			(batch) => emitted.push(...batch),
		);

		expect(emitted.filter((finding) => finding.id.startsWith('layout:scale:'))).toEqual([]);
	});

	it('measures a generated scale instead of going quiet about it', async () => {
		// Tailwind v4's shape: one `--spacing` multiplied per utility, so there is
		// no `--space-4` for 16px to match and the reverse index answers nothing
		// for a padding that is perfectly on scale. This auditor used to suppress
		// its whole space group on such a page and say so through `onSuppressed` —
		// correct about what it could not enumerate, and blind to the one element
		// here that is genuinely off any scale.
		styleSheet(':root { --spacing: 0.25rem; }');
		styleSheet('.p-4 { padding: calc(var(--spacing) * 4); }');
		styleSheet('.p-13 { padding: 13px; }');

		const container = document.createElement('div');
		const generated = document.createElement('div');
		generated.className = 'p-4';
		const arbitrary = document.createElement('div');
		arbitrary.className = 'p-13';
		for (const [left, element] of [
			[0, generated],
			[200, arbitrary],
		] as const) {
			stubRect(element, { left, top: 0, width: 50, height: 20 });
			container.append(element);
		}
		document.body.append(container);

		const excludeHost = document.createElement('div');
		const emitted: Finding[] = [];
		const skipped: string[] = [];
		const view = computing(
			new Map([
				[generated, '16px'],
				[arbitrary, '13px'],
			]),
		);
		await createLayoutTool({ excludeHost, view, onSuppressed: (reason) => skipped.push(reason) }).start(
			(batch) => emitted.push(...batch),
		);
		const scales = emitted.filter((finding) => finding.id.startsWith('layout:scale:'));

		expect(scales.filter((finding) => finding.element === generated)).toEqual([]);
		expect(scales.filter((finding) => finding.element === arbitrary)).toHaveLength(4);
		// And nothing to explain, because nothing went unmeasured.
		expect(skipped).toEqual([]);
	});
});
