import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeRequest } from '../src/comments/requests.js';
import type { LocationParts } from '../src/engine/format.js';

/** jsdom computes no layout, so the rect is stubbed and everything else is real. */
const elementWith = (rect: Partial<DOMRect> = {}, id?: string) => {
	const element = document.createElement('div');
	if (id) element.id = id;
	document.body.append(element);
	element.getBoundingClientRect = () =>
		({ x: 0, y: 0, left: 0, top: 0, width: 100, height: 40, right: 100, bottom: 40, ...rect }) as DOMRect;
	return element;
};

afterEach(() => {
	document.body.innerHTML = '';
});

describe('executeRequest', () => {
	it('runs the audit the agent asked for', async () => {
		const runAudit = vi.fn().mockResolvedValue([{ id: 'a11y:one', title: 'algo' }]);

		const result = await executeRequest({ id: '1', kind: 'audit', params: {} }, { runAudit });

		expect(runAudit).toHaveBeenCalled();
		// The page rides on every answer: requests are claimed per origin, so with two
		// routes open the answer came from whichever tab polled first and nothing in it
		// said which.
		expect(result).toEqual({
			findings: [{ id: 'a11y:one', title: 'algo' }],
			page: location.href,
		});
	});

	it('reports a selector that matches nothing rather than throwing', async () => {
		const result = await executeRequest(
			{ id: '1', kind: 'inspect', params: { selector: '.nope' } },
			{ runAudit: vi.fn() },
		);

		expect(result).toEqual({ error: 'Ningún elemento coincide con .nope', page: location.href });
	});

	it('refuses a kind it does not know', async () => {
		const result = await executeRequest(
			{ id: '1', kind: 'teleport', params: {} } as never,
			{ runAudit: vi.fn() },
		);

		expect(result).toMatchObject({ error: expect.stringContaining('teleport') });
	});
});

describe('inspecting an element', () => {
	it('reports the size, degrading the location when nothing can resolve it', async () => {
		elementWith({ width: 148, height: 40 }, 'target');

		const result = await executeRequest(
			{ id: '1', kind: 'inspect', params: { selector: '#target' } },
			{ runAudit: vi.fn() },
		);

		const measurement = (result as { measurement: string }).measurement;
		expect(measurement).toContain('148×40');
		// The degraded branch `formatContext` already falls back to for a hover
		// pick with no React source — an inspect request with no resolver wired
		// gets the identical line, not a different failure mode.
		expect(measurement).toContain('no React source available');
	});

	it('uses the resolver when one is wired, instead of degrading', async () => {
		const element = elementWith({}, 'target');
		const location: LocationParts = {
			preview: '<div id="target">',
			componentName: 'Hero',
			source: { fileName: 'src/Hero.tsx', lineNumber: 10, columnNumber: 2 },
			listItemKey: null,
		};
		const resolveLocation = vi.fn().mockResolvedValue(location);

		const result = await executeRequest(
			{ id: '1', kind: 'inspect', params: { selector: '#target' } },
			{ runAudit: vi.fn(), resolveLocation },
		);

		expect(resolveLocation).toHaveBeenCalledWith(element);
		expect((result as { measurement: string }).measurement).toContain(
			'in Hero (at src/Hero.tsx:10:2)',
		);
	});

	it('reports a missing selector instead of letting querySelector coerce undefined to a string', async () => {
		const result = await executeRequest(
			{ id: '1', kind: 'inspect', params: {} },
			{ runAudit: vi.fn() },
		);

		expect(result).toEqual({ error: 'Falta el selector.', page: location.href });
	});

	it('reports an invalid selector rather than letting querySelector throw', async () => {
		const result = await executeRequest(
			{ id: '1', kind: 'inspect', params: { selector: ':::not-a-selector' } },
			{ runAudit: vi.fn() },
		);

		expect(result).toEqual({ error: 'Selector inválido: :::not-a-selector', page: location.href });
	});
});

describe('measuring the gap between two elements', () => {
	it('relates two elements and names the gap between them', async () => {
		elementWith({ left: 0, top: 0, width: 100, height: 40, right: 100, bottom: 40 }, 'from');
		elementWith({ left: 0, top: 60, width: 100, height: 40, right: 100, bottom: 100 }, 'to');

		const result = await executeRequest(
			{ id: '1', kind: 'measure', params: { selector: '#from', to: '#to' } },
			{ runAudit: vi.fn() },
		);

		// Vertical, because the two overlap horizontally (both span 0..100) and
		// are only separated top to bottom — 60 - 40 = 20.
		expect((result as { measurement: string }).measurement).toContain('gap — 20px a');
	});

	it('reports the first selector failing before even considering the second', async () => {
		const result = await executeRequest(
			{ id: '1', kind: 'measure', params: { selector: '.nope', to: '.also-nope' } },
			{ runAudit: vi.fn() },
		);

		expect(result).toEqual({ error: 'Ningún elemento coincide con .nope', page: location.href });
	});

	it('names the second selector, not the first, when it is the one that fails', async () => {
		elementWith({}, 'from');

		const result = await executeRequest(
			{ id: '1', kind: 'measure', params: { selector: '#from', to: '.nope' } },
			{ runAudit: vi.fn() },
		);

		expect(result).toEqual({ error: 'Ningún elemento coincide con .nope', page: location.href });
	});
});

describe('never rejecting, only answering badly', () => {
	it('still answers when the audit handler throws', async () => {
		const runAudit = vi.fn().mockRejectedValue(new Error('axe boom'));

		const result = await executeRequest({ id: '1', kind: 'audit', params: {} }, { runAudit });

		expect(result).toEqual({ error: 'axe boom', page: location.href });
	});

	it('still answers when the location resolver rejects', async () => {
		elementWith({}, 'target');
		const resolveLocation = vi.fn().mockRejectedValue(new Error('bippy boom'));

		const result = await executeRequest(
			{ id: '1', kind: 'inspect', params: { selector: '#target' } },
			{ runAudit: vi.fn(), resolveLocation },
		);

		expect(result).toEqual({ error: 'bippy boom', page: location.href });
	});
});
