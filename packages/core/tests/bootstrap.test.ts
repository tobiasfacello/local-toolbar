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

const press = (key: string, modifiers: Partial<KeyboardEventInit> = {}) =>
	document.dispatchEvent(new KeyboardEvent('keydown', { key, ...modifiers }));

beforeEach(() => {
	instrumentation.active = true;
	localStorage.clear();
	sessionStorage.clear();
});

afterEach(() => {
	while (disposers.length > 0) disposers.pop()?.();
	document.body.innerHTML = '';
	localStorage.clear();
	sessionStorage.clear();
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

	it('ignores every shortcut once disabled for the origin', () => {
		localStorage.setItem('local-toolbar:off-origin', '1');
		mount();

		press('c');
		// Comment mode changes the cursor through this attribute; nothing else does.
		expect(document.documentElement.hasAttribute('data-local-toolbar-commenting')).toBe(false);
	});

	it('answers Alt+Shift+L even while disabled, so it is never a one-way door', () => {
		// The flag lives in storage the user has no reason to know about. Without a
		// way back that does not depend on the toolbar being awake, "disable on
		// this origin" would be unrecoverable from the page.
		localStorage.setItem('local-toolbar:off-origin', '1');
		mount();

		press('L', { altKey: true, shiftKey: true });
		expect(localStorage.getItem('local-toolbar:off-origin')).toBe(null);

		press('c');
		expect(document.documentElement.hasAttribute('data-local-toolbar-commenting')).toBe(true);
	});

	it('clears both disable scopes when woken, not just the one in effect', () => {
		sessionStorage.setItem('local-toolbar:off', '1');
		localStorage.setItem('local-toolbar:off-origin', '1');
		mount();

		press('L', { altKey: true, shiftKey: true });
		expect(sessionStorage.getItem('local-toolbar:off')).toBe(null);
		expect(localStorage.getItem('local-toolbar:off-origin')).toBe(null);
	});

	it('hides the chrome without disabling the shortcuts', () => {
		mount();
		press('.', { metaKey: true });

		expect(localStorage.getItem('local-toolbar:hidden')).toBe('1');
		// Still listening: asking for comment mode brings the toolbar back rather
		// than leaving a changed cursor with nothing on screen to explain it.
		press('c');
		expect(localStorage.getItem('local-toolbar:hidden')).toBe(null);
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

describe('the command palette', () => {
	it('opens with ⌘K when the caret is not in a field', () => {
		mount();
		press('k', { metaKey: true });
		// The shadow root is closed, so the palette is not reachable from a test.
		// What is observable is that the key was claimed.
		const event = new KeyboardEvent('keydown', {
			key: 'k',
			metaKey: true,
			cancelable: true,
		});
		document.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
	});

	it('leaves ⌘K to the page while the caret is in a field', () => {
		// The host app's own search box is exactly this case, and taking its
		// shortcut would break the app we are supposed to be helping with.
		mount();
		const input = document.createElement('input');
		document.body.append(input);
		const event = new KeyboardEvent('keydown', {
			key: 'k',
			metaKey: true,
			bubbles: true,
			cancelable: true,
		});
		input.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});
});
