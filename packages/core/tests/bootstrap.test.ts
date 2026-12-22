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

/**
 * Forces every shadow root attached for the rest of the test to open mode.
 *
 * The ledger used to record the keyboard handler as untestable with the caret
 * inside the shadow root, because `mountUi` always attaches it closed. It does
 * not have to be: `attachShadow`'s `mode` is just an argument, and jsdom does
 * not enforce anything a closed root's spec claims to hide from a caller who
 * controls `Element.prototype` itself. Scoped with `vi.spyOn` rather than a
 * permanent monkey-patch, so it only affects tests that opt in, and
 * `afterEach`'s `vi.restoreAllMocks()` already undoes it — the "closed shadow
 * root" test elsewhere in this file is unaffected.
 */
const openShadow = (): void => {
	const attach = Element.prototype.attachShadow;
	vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (
		this: Element,
		init: ShadowRootInit,
	) {
		return attach.call(this, { ...init, mode: 'open' });
	});
};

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
	vi.useRealTimers();
	vi.unstubAllGlobals();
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

	it('does not draw the pill when disabled for the origin at mount', () => {
		// `data-lt-hidden` is what the stylesheet keys off to draw nothing but the
		// toast — the same mechanism ⌘. already uses. Regression: this used to be
		// driven by `settings.hidden()` alone, so "disabled" mounted with the pill
		// fully drawn and fully clickable.
		localStorage.setItem('local-toolbar:off-origin', '1');
		mount();
		const host = document.querySelector('[data-local-toolbar]');
		expect(host?.hasAttribute('data-lt-hidden')).toBe(true);
	});

	it('removes the pill from the screen when disabled at runtime', () => {
		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		expect(host.hasAttribute('data-lt-hidden')).toBe(false);

		press('?');
		const shadow = host.shadowRoot as ShadowRoot;
		const rows = Array.from(shadow.querySelectorAll<HTMLElement>('.lt-palette-row'));
		const disableRow = rows.find((row) => row.textContent?.includes('Deshabilitar en esta sesión'));
		disableRow?.click();

		expect(host.hasAttribute('data-lt-hidden')).toBe(true);
	});

	it('takes the transport retry down with it when disposed', async () => {
		// The transport keeps offering an undelivered set until a daemon answers.
		// That timer outliving the overlay would go on pushing comments on behalf
		// of an overlay that is no longer on the page.
		vi.useFakeTimers();
		const fetchMock = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
		vi.stubGlobal('fetch', fetchMock);
		localStorage.setItem(
			'local-toolbar:comments',
			JSON.stringify([
				{
					id: 'a',
					body: 'a',
					status: 'open',
					createdAt: 1,
					updatedAt: 1,
					url: 'http://localhost:8000/',
					selector: 'body',
					rect: { x: 0, y: 0, width: 1, height: 1 },
					viewport: { width: 1, height: 1 },
					location: null,
					preview: '<p>x</p>',
					screenshot: null,
				},
			]),
		);

		const dispose = mount();
		await vi.advanceTimersByTimeAsync(0);
		const attempts = fetchMock.mock.calls.length;
		expect(attempts).toBeGreaterThan(0);

		dispose();
		await vi.advanceTimersByTimeAsync(120000);
		expect(fetchMock.mock.calls.length).toBe(attempts);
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

	it('keeps a, f and ArrowDown inside the search box instead of the inspector', () => {
		// Regression for Task 7's typing() guard: it landed on the `?`/`o` block
		// and the `c` block, but not the switch a few lines below that owns `a`,
		// `f`, and the arrows. With the inspector on and the caret in the
		// palette's own search input, all three used to leak past it.
		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		const shadow = host.shadowRoot as ShadowRoot;

		// The leaked switch is gated on `store.active()` first, so there is
		// nothing to regress unless the inspector is actually on.
		press('a', { altKey: true });
		press('?');
		const search = shadow.querySelector('.lt-palette-search') as HTMLInputElement;
		search.focus();

		const dispatch = (key: string): KeyboardEvent => {
			const event = new KeyboardEvent('keydown', {
				key,
				bubbles: true,
				composed: true,
				cancelable: true,
			});
			search.dispatchEvent(event);
			return event;
		};

		// 'a': the buggy switch calls preventDefault() and starts a full axe
		// audit before the letter ever reaches the box.
		const a = dispatch('a');
		expect(a.defaultPrevented).toBe(false);

		// 'f': never called preventDefault even while buggy — the letter typing
		// was never the tell, engaging the freeze was. It installs capturing
		// `mousemove` (among others) listeners on `document`. A probe added
		// *after* this dispatch sits behind those in listener order, so it only
		// fires at all if freeze never engaged.
		dispatch('f');
		let probed = false;
		const probe = () => {
			probed = true;
		};
		document.addEventListener('mousemove', probe, { capture: true });
		document.dispatchEvent(new MouseEvent('mousemove'));
		document.removeEventListener('mousemove', probe, { capture: true });
		expect(probed).toBe(true);

		// ArrowDown: give the inspector a single hovered element — a tree cursor
		// with nothing above it, so `cursor.down()` returns null. If the switch
		// still ran, `focus(null)` would clear the hover and hide the label.
		const hovered = document.createElement('div');
		Object.defineProperty(document, 'elementsFromPoint', {
			value: () => [hovered],
			configurable: true,
			writable: true,
		});
		document.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 10 }));
		const label = shadow.querySelector('.lt-label') as HTMLElement;
		// Sanity check on the setup itself: hovering did register.
		expect(label.hidden).toBe(false);

		dispatch('ArrowDown');
		expect(label.hidden).toBe(false);
	});
});

describe('copying', () => {
	/** Dispatches a cancellable key and reports whether the overlay claimed it. */
	const claimed = (
		target: EventTarget,
		key: string,
		modifiers: Partial<KeyboardEventInit> = {},
	): boolean => {
		const event = new KeyboardEvent('keydown', {
			key,
			bubbles: true,
			cancelable: true,
			...modifiers,
		});
		target.dispatchEvent(event);
		return event.defaultPrevented;
	};

	it('leaves ⌘C to the page when there is nothing to hand over', () => {
		// ⌘C is the host page's shortcut first. Claiming it with an empty
		// selection replaces whatever the user meant to copy with nothing, on
		// every page the overlay is loaded into — which is all of them, since
		// the overlay no longer waits to be activated.
		mount();
		expect(claimed(document, 'c', { metaKey: true })).toBe(false);
	});

	it('leaves ⌘C to the page while the caret is in a field', () => {
		mount();
		const input = document.createElement('input');
		document.body.append(input);
		expect(claimed(input, 'c', { metaKey: true })).toBe(false);
	});

	it('leaves ⌘⇧C to the page when no audit has run', () => {
		mount();
		expect(claimed(document, 'c', { metaKey: true, shiftKey: true })).toBe(false);
	});
});

describe('tweaking an element', () => {
	const setup = () => {
		openShadow();
		document.body.innerHTML = '<p style="padding-top: 8px">antes</p>';
		const target = document.querySelector('p') as HTMLElement;
		// jsdom has no layout, so it does not implement hit testing at all.
		Object.assign(document, { elementsFromPoint: () => [target] });
		mount();
		const shadow = document.querySelector('[data-local-toolbar]')?.shadowRoot as ShadowRoot;
		press('e');
		target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		return { shadow, target };
	};
	const type = (shadow: ShadowRoot, title: string, value: string): void => {
		const input = shadow.querySelector(`[title="${title}"]`) as HTMLInputElement;
		input.value = value;
		input.dispatchEvent(new Event('input'));
	};
	const saved = () => JSON.parse(localStorage.getItem('local-toolbar:comments') ?? '[]');
	const send = (shadow: ShadowRoot): void =>
		(shadow.querySelector('[aria-label="Send comment"]') as HTMLButtonElement).click();

	it('shows what the element has now, and tries what is typed', () => {
		const { shadow, target } = setup();
		expect((shadow.querySelector('[title="padding-top"]') as HTMLInputElement).value).toBe('8');
		type(shadow, 'padding-top', '16');
		expect(document.head.textContent).toContain('padding-top:16px!important');
		expect(target.getAttributeNames().some((name) => name.includes('trial'))).toBe(true);
	});

	it('tries a colour from the picker', () => {
		const { shadow } = setup();
		const [text] = shadow.querySelectorAll<HTMLInputElement>('.lt-tweak-color input');
		if (!text) throw new Error('no colour input');
		text.value = '#ff0000';
		text.dispatchEvent(new Event('input'));
		expect(document.head.textContent).toContain('{color:#ff0000!important}');
	});

	it('does not ask for a value CSS would have dropped', () => {
		const { shadow } = setup();
		type(shadow, 'padding-top', '-4');
		send(shadow);
		expect(saved()).toEqual([]);
	});

	it('keeps changes through a stray click or letter, and drops them on Escape', () => {
		const { shadow, target } = setup();
		type(shadow, 'padding-top', '16');
		(shadow.activeElement as HTMLElement | null)?.blur();
		target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		press('c');
		expect(document.head.textContent).toContain('padding-top:16px');
		press('Escape');
		expect(document.head.textContent).not.toContain('padding-top');
	});

	it('sends a comment with the changes, and takes them off once it is resolved', async () => {
		const { shadow, target } = setup();
		type(shadow, 'padding-top', '16');
		const text = shadow.querySelector('textarea[aria-label="Texto"]') as HTMLTextAreaElement;
		text.value = 'después';
		text.dispatchEvent(new Event('input'));
		send(shadow);
		await vi.waitFor(() => expect(saved()).toHaveLength(1));

		const [comment] = saved();
		expect(comment.body).toContain('padding-top: 8px → 16px');
		expect(comment.body).toContain('text: "antes" → "después"');
		// What the source still says, so the agent can find it.
		expect(comment.preview).toBe('<p style="padding-top: 8px">antes</p>');
		expect(target.textContent).toBe('después');

		(shadow.querySelector('.lt-pin') ?? (await vi.waitFor(() => {
			const pin = shadow.querySelector('.lt-pin');
			expect(pin).not.toBe(null);
			return pin;
		})))?.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
		(shadow.querySelector('[aria-label="Mark resolved"]') as HTMLButtonElement).click();
		expect(target.outerHTML).toBe('<p style="padding-top: 8px">antes</p>');
		expect(document.head.textContent).not.toContain('padding-top');
	});
});
