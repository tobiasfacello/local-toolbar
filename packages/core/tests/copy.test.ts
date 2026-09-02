import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyContexts, copyGuide } from '../src/actions/copy.js';
import type { ResolvedContext } from '../src/engine/types.js';

const context: ResolvedContext = {
	element: document.createElement('div'),
	preview: '<div>A</div>',
	componentName: 'App',
	source: { fileName: 'src/App.tsx', lineNumber: 1, columnNumber: 2 },
	stack: [],
	listItemKey: null,
	degraded: false,
};

// jsdom does not implement execCommand, so it has to be defined before a test
// can control what it returns.
const stubExecCommand = (result: boolean) => {
	Object.defineProperty(document, 'execCommand', {
		value: () => result,
		writable: true,
		configurable: true,
	});
};

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('copyContexts', () => {
	it('uses the async clipboard API when available', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		expect(await copyContexts([context])).toBe('clipboard');
		expect(writeText).toHaveBeenCalledWith(expect.stringContaining('src/App.tsx:1:2'));
	});

	it('falls back to execCommand when the clipboard API rejects', async () => {
		// navigator.clipboard throws without a secure context or permission, which
		// is common on LAN dev servers accessed over plain http.
		vi.stubGlobal('navigator', {
			clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
		});
		stubExecCommand(true);
		expect(await copyContexts([context])).toBe('exec-command');
	});

	it('reports manual when every strategy fails', async () => {
		vi.stubGlobal('navigator', {
			clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
		});
		stubExecCommand(false);
		expect(await copyContexts([context])).toBe('manual');
	});

	it('returns manual for an empty selection without touching the clipboard', async () => {
		const writeText = vi.fn();
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		expect(await copyContexts([])).toBe('manual');
		expect(writeText).not.toHaveBeenCalled();
	});
});

describe('copyGuide', () => {
	const guide = { id: 'a', orientation: 'vertical' as const, position: 240 };
	const along = [
		{
			location: {
				preview: '<button class="cta">',
				componentName: 'Hero',
				source: { fileName: 'src/Hero.tsx', lineNumber: 42 },
				listItemKey: null,
			},
			offBy: 4,
		},
	];

	it('copies formatGuide\'s own text through the clipboard', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		expect(await copyGuide(guide, along)).toBe('clipboard');
		expect(writeText).toHaveBeenCalledWith(expect.stringContaining('guide vertical @ 240px'));
		expect(writeText).toHaveBeenCalledWith(expect.stringContaining('está a 4px'));
	});

	it('returns manual for a guide with nothing near it, without touching the clipboard', async () => {
		const writeText = vi.fn();
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		expect(await copyGuide(guide, [])).toBe('manual');
		expect(writeText).not.toHaveBeenCalled();
	});
});
