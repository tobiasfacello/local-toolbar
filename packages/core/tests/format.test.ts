import { describe, expect, it } from 'vitest';
import { formatContext, formatContexts } from '../src/engine/format.js';
import { previewElement } from '../src/engine/preview.js';
import type { ResolvedContext } from '../src/engine/types.js';

const context = (overrides: Partial<ResolvedContext> = {}): ResolvedContext => ({
	element: document.createElement('a'),
	preview: '<a class="ml-auto inline-block text-sm" href="#">Forgot your password?</a>',
	componentName: 'LoginForm',
	source: { fileName: 'components/login-form.tsx', lineNumber: 46, columnNumber: 19 },
	stack: [],
	listItemKey: null,
	degraded: false,
	...overrides,
});

describe('previewElement', () => {
	it('renders the opening tag with its attributes and text', () => {
		const element = document.createElement('a');
		element.className = 'ml-auto';
		element.setAttribute('href', '#');
		element.textContent = 'Forgot your password?';
		expect(previewElement(element)).toBe(
			'<a class="ml-auto" href="#">Forgot your password?</a>',
		);
	});

	it('truncates long text so the label stays readable', () => {
		const element = document.createElement('p');
		element.textContent = 'x'.repeat(200);
		const preview = previewElement(element);
		expect(preview.length).toBeLessThan(160);
		expect(preview).toContain('…');
	});

	it('self-closes elements without children', () => {
		const element = document.createElement('input');
		element.setAttribute('name', 'email');
		expect(previewElement(element)).toBe('<input name="email" />');
	});
});

describe('formatContext', () => {
	it('matches the reference output format', () => {
		expect(formatContext(context())).toBe(
			'[<a class="ml-auto inline-block text-sm" href="#">Forgot your password?</a> in LoginForm (at components/login-form.tsx:46:19)]',
		);
	});

	it('includes the list key so siblings from a .map() are distinguishable', () => {
		expect(
			formatContext(context({ componentName: 'ListItem', listItemKey: 'b' })),
		).toContain('in ListItem (key="b")');
	});

	it('omits the column when only a line is known', () => {
		const source = { fileName: 'src/App.tsx', lineNumber: 12 };
		expect(formatContext(context({ source }))).toContain('(at src/App.tsx:12)');
	});

	it('states the degraded case instead of implying a source it does not have', () => {
		const output = formatContext(
			context({ source: null, componentName: null, degraded: true }),
		);
		expect(output).toContain('no React source available');
		expect(output).not.toContain('(at ');
	});

	it('joins a multi-selection into one block, one entry per line', () => {
		const output = formatContexts([context(), context({ componentName: 'ListItem' })]);
		expect(output.split('\n')).toHaveLength(2);
	});
});

describe('formatFinding', () => {
	const base = {
		id: 'a11y:image-alt:img',
		kind: 'a11y' as const,
		title: 'image-alt: Images must have alternate text',
		detail: '',
		element: null,
		preview: '<img class="hero">',
		context: null,
		severity: 'critical' as const,
		magnitude: null,
		data: null,
	};

	it('hangs the finding off the same location line a plain pick produces', async () => {
		const { formatFinding } = await import('../src/engine/format.js');
		expect(
			formatFinding({
				...base,
				context: {
					preview: '<img class="hero">',
					componentName: 'Hero',
					source: { fileName: 'src/Hero.tsx', lineNumber: 24, columnNumber: 6 },
					listItemKey: null,
				} as never,
			}),
		).toBe(
			'[<img class="hero"> in Hero (at src/Hero.tsx:24:6)]\n' +
				'  a11y critical — image-alt: Images must have alternate text',
		);
	});

	it('falls back to the captured preview when the context never resolved', async () => {
		// A finding whose element unmounted is still worth reporting. Inventing a
		// location for it would be worse than admitting there is none.
		const { formatFinding } = await import('../src/engine/format.js');
		expect(formatFinding(base)).toBe(
			'[<img class="hero"> — no React source available]\n' +
				'  a11y critical — image-alt: Images must have alternate text',
		);
	});

	it('omits the severity for findings that do not have one', async () => {
		const { formatFinding } = await import('../src/engine/format.js');
		const line = formatFinding({
			...base,
			kind: 'layout-shift',
			severity: null,
			magnitude: 0.14,
			title: 'score 0.14, grew 120px taller',
		});
		expect(line).toContain('  layout-shift — score 0.14');
		expect(line).not.toContain('null');
	});

	it('carries the detail, which is the half that says what to do about it', async () => {
		// Pinned against apps/bridge/tests/bridge.test.ts's own `formatFinding`
		// tests, byte for byte, the same way the location line already is.
		const { formatFinding } = await import('../src/engine/format.js');
		expect(
			formatFinding({ ...base, detail: 'Images must have alternate text (WCAG 2.1 AA)' }),
		).toBe(
			'[<img class="hero"> — no React source available]\n' +
				'  a11y critical — image-alt: Images must have alternate text\n' +
				'  detail — Images must have alternate text (WCAG 2.1 AA)',
		);
	});

	it('indents a detail that runs to a second line, like a comment body', async () => {
		// axe's own detail carries a newline before its guideline link, and an
		// unindented second line reads as the start of the next finding.
		const { formatFinding } = await import('../src/engine/format.js');
		expect(
			formatFinding({ ...base, detail: 'Ensure buttons have discernible text\nhttps://dequeuniversity.com/x' }),
		).toContain('  detail — Ensure buttons have discernible text\n  https://dequeuniversity.com/x');
	});

	it('emits one block per finding', async () => {
		const { formatFindings } = await import('../src/engine/format.js');
		expect(formatFindings([base, { ...base, id: 'b' }]).split('\n')).toHaveLength(4);
	});
});

describe('formatComment', () => {
	const comment = {
		id: 'c1',
		body: 'Reemplazar el tamaño del font-size',
		status: 'open' as const,
		createdAt: 1,
		updatedAt: 1,
		url: 'http://localhost:5173/about',
		selector: '#main > h2:nth-of-type(1)',
		rect: { x: 0, y: 0, width: 10, height: 10 },
		viewport: { width: 1440, height: 900 },
		location: {
			componentName: 'About',
			source: { fileName: 'src/About.tsx', lineNumber: 24, columnNumber: 6 },
			listItemKey: null,
		},
		preview: '<h2 class="title">Sobre mí</h2>',
		screenshot: null,
		attachments: [],
	};

	it('renders the same location line a pick and a finding produce', async () => {
		// One line shape for all three, so an agent parses one format regardless
		// of which surface produced it. The bridge holds a copy of this, pinned by
		// its own test.
		const { formatComment } = await import('../src/engine/format.js');
		expect(formatComment(comment)).toBe(
			'[<h2 class="title">Sobre mí</h2> in About (at src/About.tsx:24:6)]\n' +
				'  comment — Reemplazar el tamaño del font-size',
		);
	});

	it('admits a missing source rather than inventing one', async () => {
		const { formatComment } = await import('../src/engine/format.js');
		expect(formatComment({ ...comment, location: null })).toContain(
			'no React source available',
		);
	});

	it('indents continuation lines so a multi-line body stays one entry', async () => {
		const { formatComment } = await import('../src/engine/format.js');
		expect(formatComment({ ...comment, body: 'first\nsecond' })).toBe(
			'[<h2 class="title">Sobre mí</h2> in About (at src/About.tsx:24:6)]\n' +
				'  comment — first\n  second',
		);
	});

	it('keeps the list key when the element came from a map', async () => {
		const { formatComment } = await import('../src/engine/format.js');
		const keyed = { ...comment, location: { ...comment.location, listItemKey: 'b' } };
		expect(formatComment(keyed)).toContain('in About (key="b")');
	});
});

describe('a comment carrying attachments', () => {
	const withImages = {
		id: 'c1',
		body: 'Usá este mockup',
		status: 'open' as const,
		createdAt: 1,
		updatedAt: 1,
		url: 'http://localhost:5173/about',
		selector: '#main > h2:nth-of-type(1)',
		rect: { x: 0, y: 0, width: 10, height: 10 },
		viewport: { width: 1440, height: 900 },
		location: {
			componentName: 'About',
			source: { fileName: 'src/About.tsx', lineNumber: 24, columnNumber: 6 },
			listItemKey: null,
		},
		preview: '<h2 class="title">Sobre mí</h2>',
		screenshot: null,
		attachments: [
			{ id: 'a', name: null, mime: 'image/webp', width: 1, height: 1, data: 'data:x' },
			{ id: 'b', name: null, mime: 'image/webp', width: 1, height: 1, data: 'data:y' },
		],
	};

	it('counts them on their own line', async () => {
		// The bridge holds a copy of this format and pins it with its own test. Two
		// line shapes for one kind of record is exactly what that pairing exists to
		// prevent.
		const { formatComment } = await import('../src/engine/format.js');
		expect(formatComment(withImages)).toBe(
			'[<h2 class="title">Sobre mí</h2> in About (at src/About.tsx:24:6)]\n' +
				'  comment — Usá este mockup\n' +
				'  attachments — 2',
		);
	});

	it('says nothing at all when there are none', async () => {
		const { formatComment } = await import('../src/engine/format.js');
		expect(formatComment({ ...withImages, attachments: [] })).not.toContain('attachments');
	});
});

import { formatMeasurement } from '../src/engine/format.js';

describe('formatMeasurement', () => {
	const location = {
		preview: '<button class="cta">',
		componentName: 'Hero',
		source: { fileName: 'src/Hero.tsx', lineNumber: 42, columnNumber: 6 },
		listItemKey: null,
	};

	const box = {
		margin: { left: 0, top: 0, width: 148, height: 72 },
		border: { left: 0, top: 16, width: 148, height: 40 },
		padding: { left: 0, top: 16, width: 148, height: 40 },
		content: { left: 24, top: 28, width: 100, height: 16 },
		edges: {
			margin: { top: 16, right: 0, bottom: 16, left: 0 },
			border: { top: 0, right: 0, bottom: 0, left: 0 },
			padding: { top: 12, right: 24, bottom: 12, left: 24 },
		},
	};

	it('leads with the same location line as every other output', () => {
		const text = formatMeasurement({ location, box, typography: null, color: null, relation: null });

		expect(text.split('\n')[0]).toBe('[<button class="cta"> in Hero (at src/Hero.tsx:42:6)]');
	});

	it('reports the size and the edges that have a value', () => {
		const text = formatMeasurement({ location, box, typography: null, color: null, relation: null });

		expect(text).toContain('box — 148×40, padding 12px 24px, margin-top 16px, margin-bottom 16px');
	});

	it('flags a negative margin as overlap, not reserved space', () => {
		// The box model reports the true signed value (Task 23, Part 2) — the
		// text output is where "this is negative" has to actually be said,
		// since the drawn band alone cannot tell reserved space from overlap.
		const overlapping = {
			...box,
			edges: { ...box.edges, margin: { top: -20, right: 0, bottom: 0, left: 0 } },
		};

		const text = formatMeasurement({
			location,
			box: overlapping,
			typography: null,
			color: null,
			relation: null,
		});

		expect(text).toContain('margin-top -20px (se superpone)');
	});

	it('does not flag a positive margin as overlap', () => {
		const text = formatMeasurement({ location, box, typography: null, color: null, relation: null });

		expect(text).not.toContain('se superpone');
	});

	it('names the token behind a typographic value', () => {
		const typography = {
			fontFamily: { value: 'Inter', via: null, matches: null },
			fontSize: { value: '16px', via: '--text-base', matches: null },
			fontWeight: { value: '600', via: null, matches: null },
			lineHeight: { value: '24px', via: null, matches: null },
			letterSpacing: { value: 'normal', via: null, matches: null },
			sample: 'Empezar',
		};

		const text = formatMeasurement({ location, box, typography, color: null, relation: null });

		expect(text).toContain('type — Inter 16px/24px 600 (var(--text-base))');
	});

	it('flags a hardcoded value that a token already covers', () => {
		const typography = {
			fontFamily: { value: 'Inter', via: null, matches: null },
			fontSize: { value: '18px', via: null, matches: '--text-lg' },
			fontWeight: { value: '400', via: null, matches: null },
			lineHeight: { value: 'normal', via: null, matches: null },
			letterSpacing: { value: 'normal', via: null, matches: null },
			sample: 'Hola',
		};

		const text = formatMeasurement({ location, box, typography, color: null, relation: null });

		expect(text).toContain('18px está hardcodeado; existe var(--text-lg)');
	});

	it('reports colour with its contrast ratio', () => {
		const color = { foreground: '#000000', background: '#ffffff', contrast: 21, unresolved: null };

		const text = formatMeasurement({ location, box, typography: null, color, relation: null });

		expect(text).toContain('color — #000000 sobre #ffffff (21:1)');
	});

	it('says a contrast is missing and why, instead of printing a ratio it does not have', () => {
		// The gradient hero: the foreground is known, the background is not, and a
		// `(1:1)` here is what sent an agent to fix a failure that does not exist.
		const color = {
			foreground: '#ffffff',
			background: null,
			contrast: null,
			unresolved: 'el fondo es una imagen o un degradado',
		};

		const text = formatMeasurement({ location, box, typography: null, color, relation: null });

		expect(text).toContain('color — sin contraste: el fondo es una imagen o un degradado');
		expect(text).toContain('texto #ffffff');
		expect(text).not.toMatch(/\(\d+(\.\d+)?:1\)/);
	});
});

import { formatGuide } from '../src/engine/format.js';

describe('formatGuide', () => {
	const hero = {
		preview: '<h1>',
		componentName: 'Hero',
		source: { fileName: 'src/Hero.tsx', lineNumber: 12 },
		listItemKey: null,
	};
	const cta = {
		preview: '<button class="cta">',
		componentName: 'Hero',
		source: { fileName: 'src/Hero.tsx', lineNumber: 42 },
		listItemKey: null,
	};

	it('names the elements that miss the guide, not the ones that meet it', () => {
		const text = formatGuide(
			{ id: 'a', orientation: 'vertical', position: 240 },
			[
				{ location: hero, offBy: 0 },
				{ location: cta, offBy: 4 },
			],
		);

		expect(text).toContain('guide vertical @ 240px');
		expect(text).toContain('1 elemento alinea');
		expect(text).toContain('<button class="cta"> in Hero (at src/Hero.tsx:42) está a 4px');
	});

	it('says so plainly when everything aligns', () => {
		const text = formatGuide({ id: 'a', orientation: 'vertical', position: 240 }, [
			{ location: hero, offBy: 0 },
		]);

		expect(text).toContain('1 elemento alinea');
		expect(text).not.toContain('está a');
	});

	// The brief's own two tests both happen to align exactly one element, so a
	// formatGuide that always prints "1 elemento alinea" regardless of `along`
	// would pass both. This pins the count itself: 2 aligned, not 1 or 3, and a
	// plural "elementos alinean" rather than a hardcoded singular.
	it('counts every aligned element, not just whether there was one', () => {
		const text = formatGuide({ id: 'a', orientation: 'horizontal', position: 80 }, [
			{ location: hero, offBy: 0 },
			{ location: cta, offBy: 0 },
			{ location: { ...cta, source: { fileName: 'src/Hero.tsx', lineNumber: 50 } }, offBy: 6 },
		]);

		expect(text).toContain('guide horizontal @ 80px');
		expect(text).toContain('2 elementos alinean');
		expect(text).not.toContain('1 elemento');
	});

	it('lists every element that misses, each on its own line', () => {
		const text = formatGuide({ id: 'a', orientation: 'vertical', position: 240 }, [
			{ location: cta, offBy: 4 },
			{ location: { ...hero, source: { fileName: 'src/Hero.tsx', lineNumber: 8 } }, offBy: 12 },
		]);

		expect(text).toContain('<button class="cta"> in Hero (at src/Hero.tsx:42) está a 4px');
		expect(text).toContain('<h1> in Hero (at src/Hero.tsx:8) está a 12px');
	});

	it('names which side of the line the element is on, not only how far', () => {
		// `guideOffset` signs its answer; a report that dropped the sign told an
		// agent to move something 4px without saying towards what, which is half an
		// instruction. The distance itself stays unsigned in the text — the word
		// carries the direction.
		const vertical = formatGuide({ id: 'a', orientation: 'vertical', position: 240 }, [
			{ location: cta, offBy: -4 },
			{ location: hero, offBy: 12 },
		]);

		expect(vertical).toContain('está a 4px a la izquierda]');
		expect(vertical).toContain('está a 12px a la derecha]');
		expect(vertical).not.toContain('-4px');

		// The words follow the guide's own axis, so a horizontal guide reads as
		// above/below rather than left/right.
		const horizontal = formatGuide({ id: 'a', orientation: 'horizontal', position: 80 }, [
			{ location: cta, offBy: -6 },
			{ location: hero, offBy: 6 },
		]);

		expect(horizontal).toContain('está a 6px arriba]');
		expect(horizontal).toContain('está a 6px abajo]');
	});
});
