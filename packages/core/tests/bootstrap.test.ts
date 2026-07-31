import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Flipped per-test to model "React got there first" vs "we got there first". */
const instrumentation = { active: true };

vi.mock('bippy', () => ({
	getFiberFromHostInstance: () => null,
	getDisplayName: () => null,
	isCompositeFiber: () => false,
	isInstrumentationActive: () => instrumentation.active,
	safelyInstallRDTHook: vi.fn(),
}));

vi.mock('bippy/source', () => ({
	getSource: async () => null,
	getOwnerStack: async () => [],
}));

const { mountOverlay } = await import('../src/bootstrap.js');

const disposers: Array<() => void> = [];
const mount = () => {
	const dispose = mountOverlay();
	disposers.push(dispose);
	return dispose;
};

beforeEach(() => {
	instrumentation.active = true;
});

afterEach(() => {
	while (disposers.length > 0) disposers.pop()?.();
	document.body.innerHTML = '';
	vi.restoreAllMocks();
});

describe('mountOverlay', () => {
	it('mounts a closed shadow root so host CSS cannot reach the overlay', () => {
		mount();
		const host = document.querySelector('[data-local-toolbar]');
		expect(host).not.toBe(null);
		// Closed mode means the host app cannot even read our subtree.
		expect(host?.shadowRoot).toBe(null);
	});

	it('removes every trace of itself when disposed', () => {
		const dispose = mount();
		dispose();
		expect(document.querySelector('[data-local-toolbar]')).toBe(null);
	});

	it('does not mount twice', () => {
		mount();
		mount();
		expect(document.querySelectorAll('[data-local-toolbar]')).toHaveLength(1);
	});

	it('stays inert until activated, then swallows host clicks', () => {
		mount();
		const onClick = vi.fn();
		const target = document.createElement('button');
		target.addEventListener('click', onClick);
		document.body.append(target);

		// Inactive: the host keeps receiving its own clicks.
		target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		expect(onClick).toHaveBeenCalledTimes(1);

		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', altKey: true }));
		target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		expect(onClick).toHaveBeenCalledTimes(1);
	});

	it('waits for the parser when loaded from the document head', () => {
		// Regression: loading before React — the recommended ordering, and the
		// reason the IIFE build exists — means running while <body> is still null.
		// Reaching for document.body there threw, so nothing ever mounted.
		const body = document.body;
		Object.defineProperty(document, 'body', { value: null, configurable: true });

		expect(() => mount()).not.toThrow();

		Object.defineProperty(document, 'body', { value: body, configurable: true });
		expect(document.querySelector('[data-local-toolbar]')).toBe(null);

		document.dispatchEvent(new Event('DOMContentLoaded'));
		expect(document.querySelector('[data-local-toolbar]')).not.toBe(null);
	});

	it('warns about ordering only when React registered first', () => {
		const info = vi.spyOn(console, 'info').mockImplementation(() => {});

		instrumentation.active = false; // we installed the hook: we arrived first
		mount();
		expect(info).not.toHaveBeenCalled();

		disposers.pop()?.();
		instrumentation.active = true; // a renderer was already registered
		mount();
		expect(info).toHaveBeenCalledOnce();
	});

	it('never lets a listener error escape into the host page', () => {
		mount();
		for (const event of [
			new KeyboardEvent('keydown', { key: 'Escape' }),
			new KeyboardEvent('keydown', { key: 'ArrowUp' }),
			new MouseEvent('click', { bubbles: true }),
		]) {
			expect(() => document.dispatchEvent(event)).not.toThrow();
		}
	});
});
