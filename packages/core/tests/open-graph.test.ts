import { beforeEach, describe, expect, it } from 'vitest';
import {
	createOpenGraphTool,
	isAbsolute,
	readCard,
	__RULES,
	__toFindings,
} from '../src/diagnostics/open-graph.js';

const head = (html: string): ParentNode => {
	const root = document.implementation.createHTMLDocument('t');
	root.head.innerHTML = html;
	return root;
};

const complete = `
	<meta property="og:title" content="Un título corto">
	<meta property="og:description" content="Una descripción breve y suficiente.">
	<meta property="og:image" content="https://example.com/card.png">
	<meta property="og:url" content="https://example.com/">
	<meta name="twitter:card" content="summary_large_image">
`;

beforeEach(() => {
	document.head.innerHTML = '';
});

describe('readCard', () => {
	it('reads og: properties and twitter: names alike', () => {
		// og:* uses `property`, twitter:* uses `name`. A reader that only knew one
		// would silently report the other as missing.
		const card = readCard(head(complete));
		expect(card.title).toBe('Un título corto');
		expect(card.twitterCard).toBe('summary_large_image');
	});

	it('treats a whitespace-only tag as absent', () => {
		expect(readCard(head('<meta property="og:title" content="   ">')).title).toBe(null);
	});

	it('reports nothing rather than throwing on an empty head', () => {
		const card = readCard(head(''));
		expect(card.title).toBe(null);
		expect(card.image).toBe(null);
	});
});

describe('isAbsolute', () => {
	it('accepts http, https and protocol-relative', () => {
		expect(isAbsolute('https://x/a.png')).toBe(true);
		expect(isAbsolute('http://x/a.png')).toBe(true);
		expect(isAbsolute('//x/a.png')).toBe(true);
	});

	it('rejects the paths that only work on your machine', () => {
		expect(isAbsolute('/og.png')).toBe(false);
		expect(isAbsolute('./og.png')).toBe(false);
		expect(isAbsolute('og.png')).toBe(false);
	});
});

describe('open graph findings', () => {
	it('says nothing when the card is complete', () => {
		const root = head(complete);
		expect(__toFindings(readCard(root), root)).toEqual([]);
	});

	it('flags a relative og:image as the most severe problem', () => {
		// The one mistake that is invisible locally: it resolves in your browser
		// and not at all for a scraper that has no idea what your origin is.
		const root = head('<meta property="og:image" content="/og.png">');
		const found = __toFindings(readCard(root), root);
		const relative = found.find((finding) => finding.id === 'open-graph:og-image-relative');

		expect(relative?.severity).toBe('critical');
	});

	it('does not also report the image as missing when it is merely relative', () => {
		const root = head('<meta property="og:image" content="/og.png">');
		const ids = __toFindings(readCard(root), root).map((finding) => finding.id);
		expect(ids).not.toContain('open-graph:og-image-missing');
	});

	it('names the absent tag when there is no element to preview', () => {
		const root = head('');
		const found = __toFindings(readCard(root), root);
		const missing = found.find((finding) => finding.id === 'open-graph:og-title-missing');

		expect(missing?.element).toBe(null);
		expect(missing?.preview).toContain('og:title');
		expect(missing?.preview).toContain('ausente');
	});

	it('points at the real meta element when one exists, so it can resolve', () => {
		const root = head('<meta property="og:image" content="/og.png">');
		const found = __toFindings(readCard(root), root);
		const relative = found.find((finding) => finding.id === 'open-graph:og-image-relative');

		expect(relative?.element).not.toBe(null);
	});

	it('only asks for twitter:card when there is an image to enlarge', () => {
		const withoutImage = head('<meta property="og:title" content="t">');
		const ids = __toFindings(readCard(withoutImage), withoutImage).map((f) => f.id);
		expect(ids).not.toContain('open-graph:twitter-card-missing');
	});

	it('flags a title nobody will see the end of', () => {
		const root = head(`<meta property="og:title" content="${'x'.repeat(80)}">`);
		const ids = __toFindings(readCard(root), root).map((finding) => finding.id);
		expect(ids).toContain('open-graph:og-title-long');
	});

	it('gives every finding a stable id, so a re-scan replaces rather than duplicates', () => {
		const root = head('');
		const first = __toFindings(readCard(root), root).map((finding) => finding.id);
		const second = __toFindings(readCard(root), root).map((finding) => finding.id);
		expect(first).toEqual(second);
		expect(new Set(first).size).toBe(first.length);
	});

	it('carries a severity and no magnitude: these rank by impact, not size', () => {
		const root = head('');
		for (const finding of __toFindings(readCard(root), root)) {
			expect(finding.severity).not.toBe(null);
			expect(finding.magnitude).toBe(null);
		}
	});

	it('explains every rule it can report', () => {
		// A finding that only names the tag leaves the reader to guess why it
		// matters, which is the difference between a linter and a useful one.
		for (const rule of __RULES) {
			expect(rule.detail.length).toBeGreaterThan(20);
		}
	});
});

describe('open graph tool', () => {
	it('emits on start and needs no teardown', async () => {
		document.head.innerHTML = '<meta property="og:image" content="/og.png">';
		const batches: unknown[][] = [];
		const tool = createOpenGraphTool();
		const stop = await tool.start((batch) => batches.push(batch));

		expect(batches).toHaveLength(1);
		expect(batches[0]?.length).toBeGreaterThan(0);
		expect(() => stop()).not.toThrow();
	});

	it('resolves lazily, like the other tools with many stable targets', () => {
		expect(createOpenGraphTool().resolution).toBe('lazy');
	});
});
