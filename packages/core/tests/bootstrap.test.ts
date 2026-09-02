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

	it('toggles measure mode with M while the inspector is on', () => {
		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		const shadow = host.shadowRoot as ShadowRoot;
		const primary = shadow.querySelector('.lt-pill-primary') as HTMLElement;

		press('a', { altKey: true });
		press('m');
		expect(primary.getAttribute('aria-label')).toBe('Salir del modo medición');

		press('m');
		expect(primary.getAttribute('aria-label')).not.toBe('Salir del modo medición');
	});

	it('yields M to typing, like the other bare-letter shortcuts', () => {
		mount();
		press('a', { altKey: true }); // the switch that owns 'm' is gated on this
		const input = document.createElement('input');
		document.body.append(input);
		const event = new KeyboardEvent('keydown', {
			key: 'm',
			bubbles: true,
			cancelable: true,
		});
		input.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});

	it('yields G to typing, like the other bare-letter shortcuts', () => {
		mount();
		press('a', { altKey: true }); // the switch that owns 'g' is gated on this
		const input = document.createElement('input');
		document.body.append(input);
		const event = new KeyboardEvent('keydown', {
			key: 'g',
			bubbles: true,
			cancelable: true,
		});
		input.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});

	it('yields R to typing, like the other bare-letter shortcuts', () => {
		mount();
		press('a', { altKey: true }); // the switch that owns 'r' is gated on this
		const input = document.createElement('input');
		document.body.append(input);
		const event = new KeyboardEvent('keydown', {
			key: 'r',
			bubbles: true,
			cancelable: true,
		});
		input.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});

	it('yields X to typing, like the other bare-letter shortcuts', () => {
		mount();
		press('a', { altKey: true }); // the switch that owns 'x' is gated on this
		const input = document.createElement('input');
		document.body.append(input);
		const event = new KeyboardEvent('keydown', {
			key: 'x',
			bubbles: true,
			cancelable: true,
		});
		input.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});

	it('claims R and X only once the inspector is on, like every other bare letter here', () => {
		mount();
		// No `press('a', { altKey: true })` first: the switch that owns these two
		// keys is gated on `store.active()`, so with the inspector off neither one
		// should claim the key at all.
		const r = new KeyboardEvent('keydown', { key: 'r', cancelable: true });
		document.dispatchEvent(r);
		expect(r.defaultPrevented).toBe(false);

		const x = new KeyboardEvent('keydown', { key: 'x', cancelable: true });
		document.dispatchEvent(x);
		expect(x.defaultPrevented).toBe(false);
	});

	it('walks the DOM once when X-ray turns on, and not again to turn it off', () => {
		// jsdom has no canvas 2d context (see the `context2d` catches this file's
		// other tests already trigger), so `paint()` itself never runs here and
		// this cannot see whether a per-frame implementation re-walks the tree —
		// that part is a code-reading guarantee, not a testable one in this suite.
		// What this does cover: the effect in bootstrap.ts that keeps `xrayCache`
		// in sync with `store.xray()` walks only on the transition to on, not on
		// every change of the signal — a regression that dropped the ternary and
		// walked unconditionally would still toggle x-ray correctly, and this is
		// the only thing that would catch it.
		mount();
		press('a', { altKey: true });
		const walk = vi.spyOn(document, 'querySelectorAll');

		press('x'); // on: walks once
		const callsAfterOn = walk.mock.calls.length;
		expect(callsAfterOn).toBeGreaterThan(0);

		press('x'); // off: drops the cache, walks zero more times
		expect(walk.mock.calls.length).toBe(callsAfterOn);
	});

	// A plain (non-`PointerEvent`) `MouseEvent` still fires 'pointerdown'/'pointerup'
	// listeners in jsdom — dispatch matches on the event's `type` string, not its
	// constructor — and the guide handlers only ever read `clientX`/`clientY`/
	// `shiftKey`, all of which `MouseEvent` already carries. The pointermove test
	// above uses the same trick.
	const pointer = (type: string, x: number, y: number): MouseEvent =>
		new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });

	// `press()` builds a non-cancelable KeyboardEvent (`cancelable` defaults to
	// `false`), so `preventDefault()` is a no-op on it — the same reason the `M`
	// typing test above builds its own event instead of using `press()`.
	const backspace = (): KeyboardEvent => {
		const event = new KeyboardEvent('keydown', {
			key: 'Backspace',
			bubbles: true,
			cancelable: true,
		});
		document.dispatchEvent(event);
		return event;
	};

	it('places a guide with a click in guide mode, selects it on a second click, and removes it with Backspace', () => {
		mount();
		press('a', { altKey: true });
		press('g');

		// A click on empty canvas places a new vertical guide at x=240 — jsdom
		// lays out no real geometry, so nothing is nearby to snap to and it lands
		// exactly there.
		const down = document.dispatchEvent(pointer('pointerdown', 240, 100));
		expect(down).toBe(false); // false means preventDefault() was called
		document.dispatchEvent(pointer('pointerup', 240, 100));

		// Clicking again within the hit distance of that same guide selects it
		// instead of placing a second one.
		document.dispatchEvent(pointer('pointerdown', 241, 100));
		document.dispatchEvent(pointer('pointerup', 241, 100));

		expect(backspace().defaultPrevented).toBe(true);

		// The guide (and its selection) are gone: a second Backspace has nothing
		// left to remove, so it does not claim the key this time.
		expect(backspace().defaultPrevented).toBe(false);
	});

	it('does not resurrect a guide Backspace deleted while the pointer was still down on it', () => {
		mount();
		press('a', { altKey: true });
		press('g');

		// Place a guide, then click it once more to select it.
		document.dispatchEvent(pointer('pointerdown', 240, 100));
		document.dispatchEvent(pointer('pointerup', 240, 100));
		document.dispatchEvent(pointer('pointerdown', 240, 100));
		document.dispatchEvent(pointer('pointerup', 240, 100));

		// Press and hold on the now-selected guide again — `guideDrag` grabs it,
		// but the gesture is not released yet.
		document.dispatchEvent(pointer('pointerdown', 241, 100));

		// Backspace fires mid-gesture: the guide is deleted and its selection
		// cleared out from under the pointer that is still down on it.
		expect(backspace().defaultPrevented).toBe(true);

		// Releasing that pointer must not resurrect the dead id into the
		// selection — if it did, this second Backspace would find something to
		// remove and claim the key.
		document.dispatchEvent(pointer('pointerup', 241, 100));
		expect(backspace().defaultPrevented).toBe(false);
	});

	it('never throws from the Alt-tracking listeners, blur included', () => {
		// A keyup that fires while the window is unfocused never arrives — the
		// regression this guards is a stuck comparison, not a crash, but a
		// listener that throws would be worse and this is the cheap half to check.
		mount();
		expect(() => {
			document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
			window.dispatchEvent(new Event('blur'));
			document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
		}).not.toThrow();
	});

	it('copies a real alignment report through the palette — formatGuide finally has a caller', async () => {
		// A sized element for the guide to actually report on — jsdom lays out
		// nothing by default, so every rect is otherwise zero and `elementsAlong`
		// would find nothing nearby to resolve.
		const nearby = document.createElement('div');
		nearby.getBoundingClientRect = () =>
			({ left: 390, top: 50, width: 20, height: 20 }) as DOMRect;
		document.body.append(nearby);

		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		const shadow = host.shadowRoot as ShadowRoot;

		press('a', { altKey: true });
		press('g');

		// Clicking exactly on the div's centre candidate (390 + 20/2) places the
		// guide there with no ambiguity: both edge candidates sit precisely at
		// the default snap tolerance and lose the strict `<` comparison, so 400
		// is the only candidate actually closer than the click itself.
		document.dispatchEvent(pointer('pointerdown', 400, 100));
		document.dispatchEvent(pointer('pointerup', 400, 100));
		// A second click on the same spot selects the guide instead of placing
		// another one — `copyGuide`'s enablement, and `buildGuideReport`'s
		// choice of guide, both key off this selection.
		document.dispatchEvent(pointer('pointerdown', 400, 100));
		document.dispatchEvent(pointer('pointerup', 400, 100));

		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { clipboard: { writeText } });

		press('?');
		const rows = Array.from(shadow.querySelectorAll<HTMLElement>('.lt-palette-row'));
		const copyRow = rows.find((row) => row.textContent?.includes('Copiar la guía'));
		expect(copyRow).toBeTruthy();
		copyRow?.click();
		await new Promise((resolve) => setTimeout(resolve, 0));

		// The guide snapped exactly onto the div's own centre candidate, so it
		// reads as aligned — proof the report reflects a real resolved element,
		// not a hardcoded string, without pinning an exact offset this test
		// would otherwise have to hand-compute.
		expect(writeText).toHaveBeenCalledWith(expect.stringContaining('guide vertical @ 400px'));
		expect(writeText).toHaveBeenCalledWith(expect.stringContaining('1 elemento alinea'));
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
