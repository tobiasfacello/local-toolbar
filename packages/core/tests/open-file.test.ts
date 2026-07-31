import { describe, expect, it, vi } from 'vitest';
import { openInEditor } from '../src/actions/open-file.js';

const source = { fileName: '/src/App.tsx?t=123', lineNumber: 46, columnNumber: 19 };

describe('openInEditor', () => {
	it('prefers the dev server endpoint and strips Vite query strings', async () => {
		const fetchFn = vi.fn().mockResolvedValue({ ok: true });
		const openUrl = vi.fn();
		expect(await openInEditor(source, { fetchFn, openUrl })).toBe('dev-server');
		expect(fetchFn).toHaveBeenCalledWith(
			'/__open-in-editor?file=%2Fsrc%2FApp.tsx%3A46%3A19',
		);
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('falls back to the vscode:// protocol when the endpoint is absent', async () => {
		const fetchFn = vi.fn().mockResolvedValue({ ok: false });
		const openUrl = vi.fn();
		expect(await openInEditor(source, { fetchFn, openUrl })).toBe('protocol');
		expect(openUrl).toHaveBeenCalledWith('vscode://file/src/App.tsx:46:19');
	});

	it('falls back when the endpoint request rejects outright', async () => {
		const openUrl = vi.fn();
		const fetchFn = vi.fn().mockRejectedValue(new Error('network'));
		expect(await openInEditor(source, { fetchFn, openUrl })).toBe('protocol');
		expect(openUrl).toHaveBeenCalled();
	});

	it('reports failure when opening the protocol URL throws', async () => {
		const fetchFn = vi.fn().mockResolvedValue({ ok: false });
		const openUrl = vi.fn(() => {
			throw new Error('blocked');
		});
		expect(await openInEditor(source, { fetchFn, openUrl })).toBe('failed');
	});
});
