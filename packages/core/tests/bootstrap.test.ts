import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('bippy', () => ({
	getFiberFromHostInstance: () => null,
	getDisplayName: () => null,
	isCompositeFiber: () => false,
	isInstrumentationActive: () => true,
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

afterEach(() => {
	while (disposers.length > 0) disposers.pop()?.();
	document.body.innerHTML = '';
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
