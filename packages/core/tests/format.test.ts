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
