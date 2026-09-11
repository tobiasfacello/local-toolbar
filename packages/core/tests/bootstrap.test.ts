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

	it('lets the arrows through with Alt held, and still refuses a letter', () => {
		// `Alt (sostenido)` is part of this tool's own vocabulary — it shows the
		// distance between the selection and the hover — so holding Alt to watch
		// distances while arrowing up the tree is a real workflow, and the guard
		// against browser accelerators swallowed it: on macOS those are ⌘-based, so
		// Alt+arrow is nobody else's binding. A letter with Alt is the opposite bet
		// and stays guarded.
		mount();
		press('a', { altKey: true });

		const up = new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, cancelable: true });
		document.dispatchEvent(up);
		expect(up.defaultPrevented).toBe(true);

		const down = new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, cancelable: true });
		document.dispatchEvent(down);
		expect(down.defaultPrevented).toBe(true);

		const letter = new KeyboardEvent('keydown', { key: 'r', altKey: true, cancelable: true });
		document.dispatchEvent(letter);
		expect(letter.defaultPrevented).toBe(false);

		// And the modifiers the guard is actually for stay refused on the arrows too.
		const meta = new KeyboardEvent('keydown', { key: 'ArrowUp', metaKey: true, cancelable: true });
		document.dispatchEvent(meta);
		expect(meta.defaultPrevented).toBe(false);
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

	/**
	 * A minimal stand-in for a 2D context, covering every method any draw
	 * function reachable from `paint()` calls. jsdom's real `getContext`
	 * throws (see the tests above), which is exactly why nothing else in this
	 * file can see past `paint()`'s early return — this is what lets a test
	 * follow the x-ray path all the way through a real paint instead of only
	 * up to the effect that caches the walk.
	 */
	const fakeCanvasContext = () => ({
		setTransform: vi.fn(),
		clearRect: vi.fn(),
		fillRect: vi.fn(),
		strokeRect: vi.fn(),
		beginPath: vi.fn(),
		moveTo: vi.fn(),
		lineTo: vi.fn(),
		stroke: vi.fn(),
		fillText: vi.fn(),
		measureText: vi.fn(() => ({ width: 0 })),
		save: vi.fn(),
		restore: vi.fn(),
		roundRect: vi.fn(),
		lineWidth: 0,
		strokeStyle: '',
		fillStyle: '',
		font: '',
		textAlign: '' as CanvasTextAlign,
		textBaseline: '' as CanvasTextBaseline,
	});

	it('re-walks the tree on the next paint once the DOM mutates, instead of only ever shrinking', async () => {
		// The cache used to be written once on toggle-on with nothing watching
		// for more — a node added afterwards (exactly what HMR does constantly)
		// stayed invisible until `X` was cycled off and on again.
		//
		// `requestAnimationFrame` is mocked to run its callback immediately
		// rather than flushed with fake timers: jsdom starts a real animation-
		// frame pump on the very first call any test in this file ever makes,
		// and once that has happened — as it has, by this point, via `mount()`
		// in earlier tests — no later `vi.useFakeTimers()` can make jsdom's
		// already-running pump answer to the fake clock. Running the callback
		// synchronously sidesteps that entirely.
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
			cb(0);
			return 0;
		});

		const ctx = fakeCanvasContext();
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
			ctx as unknown as CanvasRenderingContext2D,
		);

		mount();
		press('a', { altKey: true });

		press('x'); // walk #1, and the toggle-on paint, both synchronous now

		const walk = vi.spyOn(document, 'querySelectorAll');

		// A node appearing after toggle-on, with a real size to draw.
		const added = document.createElement('div');
		added.getBoundingClientRect = () => ({ left: 0, top: 0, width: 10, height: 10 }) as DOMRect;
		document.body.append(added);

		// The observer callback fires on its own microtask, not synchronously.
		await Promise.resolve();
		await Promise.resolve();
		// It must only have flagged the cache dirty — not re-walked on its own,
		// which is the whole reason it stays cheap on a page mutating constantly.
		expect(walk).not.toHaveBeenCalled();

		// The next paint — triggered here by a scroll, the same listener the
		// overlay canvas already had — is where the re-walk actually happens.
		window.dispatchEvent(new Event('scroll'));

		expect(walk).toHaveBeenCalled();
		// And the new element is actually drawn, not merely found.
		expect(ctx.strokeRect.mock.calls.length).toBeGreaterThan(0);
	});

	it('disconnects the mutation observer when X-ray turns off, and again on unmount', () => {
		// A no-op `observe`: this test is only about the disconnect/observer
		// lifecycle, not about what the observer actually watches — that half is
		// covered by the re-walk test above.
		const observe = vi.spyOn(MutationObserver.prototype, 'observe').mockImplementation(() => {});
		const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');

		const dispose = mount();
		press('a', { altKey: true });
		// `watchAnchors` already owns one unrelated observer by this point (it
		// watches for comments to re-anchor, started at mount regardless of
		// x-ray) — count from here rather than assume x-ray's is the only one.
		const observeAtRest = observe.mock.calls.length;
		const disconnectAtRest = disconnect.mock.calls.length;

		press('x'); // on: one new observer created and told to watch
		expect(observe.mock.calls.length).toBe(observeAtRest + 1);
		expect(disconnect.mock.calls.length).toBe(disconnectAtRest);

		press('x'); // off: that observer is torn down
		expect(disconnect.mock.calls.length).toBe(disconnectAtRest + 1);

		press('x'); // on again: a fresh observer, not a reused dead one
		expect(observe.mock.calls.length).toBe(observeAtRest + 2);

		const disconnectBeforeDispose = disconnect.mock.calls.length;
		dispose();
		// Unmounting while still on must not leak the second observer either —
		// this also tears down `watchAnchors`' own, so +2 here, not +1.
		expect(disconnect.mock.calls.length).toBe(disconnectBeforeDispose + 2);
	});

	it('caps x-ray at 5000 elements and announces the cap instead of silently drawing a subset', () => {
		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		const shadow = host.shadowRoot as ShadowRoot;

		// Cheap synthetic nodes — the cap is about how many elements get walked
		// into the cache, not about any of them having a real layout.
		const fragment = document.createDocumentFragment();
		for (let i = 0; i < 5100; i += 1) fragment.append(document.createElement('div'));
		document.body.append(fragment);

		press('a', { altKey: true });
		press('x');

		const toast = shadow.querySelector('.lt-toast') as HTMLElement;
		expect(toast.hidden).toBe(false);
		const match = toast.textContent?.match(/mostrando (\d+) de (\d+) elementos/);
		expect(match).not.toBe(null);
		expect(Number(match?.[1])).toBe(5000);
		expect(Number(match?.[2])).toBeGreaterThan(5000);
	});

	it('lets the x-ray cap toast expire while the page keeps mutating', async () => {
		// `announce` used to be called from inside `refreshXrayCache`, which
		// `xrayRects` runs during the rAF paint whenever the observer flagged the
		// tree dirty. Every HMR batch therefore re-armed the toast's own 4s timer,
		// so on a page that keeps remounting the message could never expire — and
		// the toast is not a status bar, it is a notice.
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
			cb(0);
			return 0;
		});
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
			fakeCanvasContext() as unknown as CanvasRenderingContext2D,
		);
		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		const shadow = host.shadowRoot as ShadowRoot;

		const fragment = document.createDocumentFragment();
		for (let i = 0; i < 5100; i += 1) fragment.append(document.createElement('div'));
		document.body.append(fragment);

		vi.useFakeTimers();
		press('a', { altKey: true });
		press('x');

		const toast = shadow.querySelector('.lt-toast') as HTMLElement;
		expect(toast.hidden).toBe(false);

		vi.advanceTimersByTime(3000);
		// A mutation, then the paint that re-walks for it — the HMR shape, at the
		// moment the toast is 1s from expiring.
		document.body.append(document.createElement('div'));
		await vi.advanceTimersByTimeAsync(0);
		window.dispatchEvent(new Event('scroll'));
		await Promise.resolve();

		vi.advanceTimersByTime(1500);
		expect(toast.hidden).toBe(true);
	});

	it('toggles rulers with R while the inspector is on — and only rulers, not x-ray or anything the pill reflects', () => {
		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		const shadow = host.shadowRoot as ShadowRoot;
		const primary = shadow.querySelector('.lt-pill-primary') as HTMLElement;

		press('a', { altKey: true });
		const labelBeforeR = primary.getAttribute('aria-label');

		// The two risks a copy-paste error between the freshly-added, identically
		// shaped `toggleRulers`/`toggleXray` could produce: silently doing
		// nothing, or actually running x-ray's DOM walk instead.
		const walk = vi.spyOn(document, 'querySelectorAll');
		const raf = vi.spyOn(window, 'requestAnimationFrame');
		const rafCallsBeforeR = raf.mock.calls.length;

		press('r');

		// `rulers-view.ts`'s own paint effect is the only thing in the whole
		// overlay that reads `store.rulers()` — pressing R must fire exactly
		// that one effect: not zero (a no-op case label) and not paired with a
		// DOM walk (which only `toggleXray`'s wiring would produce).
		expect(raf.mock.calls.length).toBe(rafCallsBeforeR + 1);
		expect(walk).not.toHaveBeenCalled();
		// Rulers has no pill-visible effect at all — unlike freeze, measure or
		// guiding, none of which this key should be able to reach either.
		expect(primary.getAttribute('aria-label')).toBe(labelBeforeR);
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

	it('walks the DOM once for a whole guide drag, not once per pointermove', async () => {
		// `guideCandidates` is called from `onGuidePointerMove`, so a drag read a
		// rect per element on the whole page on every move — found independently by
		// five review angles, and the one piece of per-frame work here that scales
		// with the page rather than with the overlay.
		mount();
		press('a', { altKey: true });
		press('g');

		// Placing the first guide is what fills the cache (it snaps too).
		document.dispatchEvent(pointer('pointerdown', 240, 100));
		document.dispatchEvent(pointer('pointerup', 240, 100));

		const walk = vi.spyOn(document.body, 'querySelectorAll');
		document.dispatchEvent(pointer('pointerdown', 240, 100));
		for (const x of [250, 260, 270, 280]) {
			document.dispatchEvent(pointer('pointermove', x, 100));
		}
		expect(walk).not.toHaveBeenCalled();

		// Cached, not frozen: the observer invalidates on a mutation, so the next
		// move re-walks rather than snapping a guide to rects the page no longer has.
		document.body.append(document.createElement('div'));
		await Promise.resolve();
		await Promise.resolve();
		document.dispatchEvent(pointer('pointermove', 290, 100));
		expect(walk).toHaveBeenCalled();
	});

	it('does not let the click that places a guide reach the page', () => {
		// The gesture's own click used to travel on: the overlay canvases are
		// `pointer-events: none`, so a click at the guide's position targets the
		// page element underneath. Place a guide over a link and the page
		// navigated — taking every guide with it, since `setActive`'s cascade
		// clears them on the next load.
		mount();
		press('a', { altKey: true });
		press('g');

		const link = document.createElement('a');
		link.href = '/logout';
		const onClick = vi.fn();
		link.addEventListener('click', onClick);
		document.body.append(link);

		document.dispatchEvent(pointer('pointerdown', 400, 100));
		document.dispatchEvent(pointer('pointerup', 400, 100));
		const click = new MouseEvent('click', {
			clientX: 400,
			clientY: 100,
			bubbles: true,
			cancelable: true,
		});
		link.dispatchEvent(click);

		expect(click.defaultPrevented).toBe(true);
		expect(onClick).not.toHaveBeenCalled();
	});

	it('arms guiding and region capture one at a time, and leaves no click pending when it switches', () => {
		// Independent setters let G then S arm both, so one drag placed a guide
		// *and* copied a screenshot. Worse, the trailing click matched the guiding
		// branch of `onClick` before the region one, so `regionClickPending` was
		// never cleared and every later click was swallowed by that stale flag
		// instead of reaching what it was aimed at.
		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		const shadow = host.shadowRoot as ShadowRoot;
		const primary = shadow.querySelector('.lt-pill-primary') as HTMLElement;

		press('a', { altKey: true });
		press('g');
		const guiding = primary.getAttribute('aria-label');
		press('s');
		// The pill is what reports the mode, and `activeMode` reads guiding: arming
		// a capture has to take guiding back off, not sit alongside it.
		expect(primary.getAttribute('aria-label')).not.toBe(guiding);

		document.dispatchEvent(pointer('pointerdown', 10, 10));
		document.dispatchEvent(pointer('pointermove', 90, 90));
		document.dispatchEvent(pointer('pointerup', 90, 90));

		const clickAt = (x: number): MouseEvent => {
			const event = new MouseEvent('click', {
				clientX: x,
				clientY: 90,
				bubbles: true,
				cancelable: true,
			});
			document.dispatchEvent(event);
			return event;
		};

		// The drag's own trailing click is suppressed, and the flag that suppresses
		// it is cleared on the way through — so the next, unrelated click reaches
		// the inspector, which claims it. Left set, that flag ate this one too.
		expect(clickAt(90).defaultPrevented).toBe(true);
		expect(clickAt(200).defaultPrevented).toBe(true);
	});

	it('drops a guide drag the platform cancels instead of dragging on with no button held', () => {
		// A touch that turns into a scroll, or a pen leaving range, sends
		// `pointercancel` and never a `pointerup`. `guideDrag` survived it, so
		// every later pointermove kept moving the guide — the same failure
		// `pill-view.ts` already has its own `pointercancel` handler for.
		mount();
		press('a', { altKey: true });
		press('g');

		document.dispatchEvent(pointer('pointerdown', 240, 100));
		document.dispatchEvent(pointer('pointerup', 240, 100));
		// Grab the guide just placed, then have the platform take the gesture away.
		document.dispatchEvent(pointer('pointerdown', 240, 100));
		document.dispatchEvent(pointer('pointercancel', 240, 100));
		document.dispatchEvent(pointer('pointermove', 500, 100));

		// The guide is still where it was placed: a move that dragged it would put
		// it at 500, and the click that selects it keys off its position.
		document.dispatchEvent(pointer('pointerdown', 240, 100));
		document.dispatchEvent(pointer('pointerup', 240, 100));
		expect(backspace().defaultPrevented).toBe(true);
	});

	it('claims S only once the inspector is on, like R and X', () => {
		mount();
		const s = new KeyboardEvent('keydown', { key: 's', cancelable: true });
		document.dispatchEvent(s);
		expect(s.defaultPrevented).toBe(false);
	});

	it('yields S to typing, like the other bare-letter shortcuts', () => {
		mount();
		press('a', { altKey: true }); // the switch that owns 's' is gated on this
		const input = document.createElement('input');
		document.body.append(input);
		const event = new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true });
		input.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});

	it('arms a region-capture drag with S — proven by the very next pointerdown claiming the gesture', () => {
		// The risk a copy-paste error between S and any of its neighbouring
		// letter cases would produce: S silently doing nothing, or claiming a
		// pointerdown it was never supposed to. Pressing S has to be what turns
		// this specific claim on, not something already true beforehand.
		mount();
		press('a', { altKey: true });

		const before = pointer('pointerdown', 10, 10);
		document.dispatchEvent(before);
		expect(before.defaultPrevented).toBe(false);
		document.dispatchEvent(pointer('pointerup', 10, 10));

		press('s');

		const after = pointer('pointerdown', 10, 10);
		document.dispatchEvent(after);
		expect(after.defaultPrevented).toBe(true);
	});

	it('turns capture mode back off after one drag, so a second drag does not also start a capture', () => {
		mount();
		press('a', { altKey: true });
		press('s');

		document.dispatchEvent(pointer('pointerdown', 10, 10));
		document.dispatchEvent(pointer('pointermove', 90, 90));
		document.dispatchEvent(pointer('pointerup', 90, 90));

		const next = pointer('pointerdown', 10, 10);
		document.dispatchEvent(next);
		expect(next.defaultPrevented).toBe(false);
	});

	it('does not leave capture mode armed after a blur strands a drag mid-gesture', () => {
		// The pointerup that would normally disarm `capturingRegion` never
		// comes when the pointer is released outside the browser window — a
		// `blur` is all this document ever sees. Unlike the guide drag's own
		// blur listener, which only ever needed to drop the in-flight gesture
		// because guiding's mode flag is meant to survive a blur, region
		// capture is one-shot: leaving the flag armed here means no pointer
		// gesture left on the page could ever turn it back off again.
		mount();
		press('a', { altKey: true });
		press('s');

		document.dispatchEvent(pointer('pointerdown', 10, 10));
		document.dispatchEvent(pointer('pointermove', 90, 90));
		window.dispatchEvent(new Event('blur'));

		const next = pointer('pointerdown', 10, 10);
		document.dispatchEvent(next);
		expect(next.defaultPrevented).toBe(false);
	});

	it('does not leave a click silently swallowed after a blur strands a drag mid-gesture', () => {
		// `regionClickPending` is the flag `onClick` checks to swallow the click
		// a completed drag ends with — see the "swallows the click" test below.
		// A blur is not a completed drag: no pointerup, no click, ever follows
		// this specific gesture. Left set, it would eat the very next unrelated
		// click on the page instead, with nothing on screen to explain why.
		mount();
		press('a', { altKey: true });
		press('s');

		document.dispatchEvent(pointer('pointerdown', 10, 10));
		document.dispatchEvent(pointer('pointermove', 90, 90));
		window.dispatchEvent(new Event('blur'));

		const click = new MouseEvent('click', {
			clientX: 90,
			clientY: 90,
			bubbles: true,
			cancelable: true,
		});
		document.dispatchEvent(click);

		expect(click.defaultPrevented).toBe(true);
	});

	it('swallows the click a region-capture drag ends with, instead of also opening or selecting whatever was under it', () => {
		// `capturingRegion` is already back off by the time this click fires —
		// one-shot, unlike guiding — so this is the one case in the whole file
		// where the click that follows a pointer drag cannot be told apart from
		// an ordinary one by the store alone. Losing this guard would make S
		// silently also act like a plain inspector click on every capture.
		//
		// The inspector is turned back off before the click on purpose: `onClick`'s
		// own inspector branch bails on `!store.active()`, so a prevented click
		// here can only have come from the `regionClickPending` branch. That is
		// what makes this a test of the guard rather than of its neighbour.
		mount();
		press('a', { altKey: true });
		press('s');

		document.dispatchEvent(pointer('pointerdown', 10, 10));
		document.dispatchEvent(pointer('pointermove', 90, 90));
		document.dispatchEvent(pointer('pointerup', 90, 90));
		press('a', { altKey: true });

		const target = document.createElement('a');
		const onClick = vi.fn();
		target.addEventListener('click', onClick);
		document.body.append(target);
		const click = new MouseEvent('click', {
			clientX: 90,
			clientY: 90,
			bubbles: true,
			cancelable: true,
		});
		target.dispatchEvent(click);

		// Suppressing the click means both halves: the default action cancelled, so
		// a link under the pointer does not navigate, and propagation stopped, so
		// the page's own handler never runs. A bare `return` did neither — it only
		// stopped *us* from acting on the click, and let it continue to the page.
		expect(click.defaultPrevented).toBe(true);
		expect(onClick).not.toHaveBeenCalled();
	});

	it('does not strand a region capture when Escape closes the inspector mid-drag', () => {
		// The bare `Escape` case used to call `store.setActive(false)` directly
		// instead of `standDown()`. That still clears `capturingRegion` through
		// the store's own cascade, but never reaches `abandonRegionCapture` —
		// so the drag rect and `regionClickPending` (both kept outside the store
		// for exactly the reason `abandonRegionCapture`'s own comment gives)
		// were left exactly as a completed drag would leave them, ready to
		// swallow the first click after the very next Alt+A.
		mount();
		press('a', { altKey: true });
		press('s');

		document.dispatchEvent(pointer('pointerdown', 10, 10));
		document.dispatchEvent(pointer('pointermove', 90, 90));

		press('Escape');
		// Re-activating is what a person would do next, and it is what makes the
		// swallowed click observable: `onClick` checks `regionClickPending`
		// before it ever checks `store.active()`, so a click while still
		// inactive would look identical whether or not the flag leaked.
		press('a', { altKey: true });

		const click = new MouseEvent('click', {
			clientX: 90,
			clientY: 90,
			bubbles: true,
			cancelable: true,
		});
		document.dispatchEvent(click);

		// Same proof as the blur case above: a click `onClick` actually handled
		// gets `preventDefault()`; one swallowed by a stale `regionClickPending`
		// never reaches that call.
		expect(click.defaultPrevented).toBe(true);
	});

	it('completes an S drag end to end: converts it to document space and reports the npm path honestly', async () => {
		// No extension bridge is announced anywhere in this test file, so this
		// exercises the real npm-path null return `capture-region.test.ts` pins
		// in isolation — this is the proof the wiring actually reaches it.
		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		const shadow = host.shadowRoot as ShadowRoot;

		press('a', { altKey: true });
		press('s');

		document.dispatchEvent(pointer('pointerdown', 20, 30));
		document.dispatchEvent(pointer('pointermove', 120, 130));
		document.dispatchEvent(pointer('pointerup', 120, 130));

		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();

		const toast = shadow.querySelector('.lt-toast') as HTMLElement;
		expect(toast.hidden).toBe(false);
		expect(toast.textContent).toContain('Captura no disponible sin la extensión');
	});

	it('leaves the drag rect alone below the threshold — a click that barely moved cancels, not captures', async () => {
		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		const shadow = host.shadowRoot as ShadowRoot;

		press('a', { altKey: true });
		press('s');

		document.dispatchEvent(pointer('pointerdown', 20, 30));
		document.dispatchEvent(pointer('pointerup', 21, 30));

		await Promise.resolve();
		await Promise.resolve();

		const toast = shadow.querySelector('.lt-toast') as HTMLElement;
		expect(toast.hidden).toBe(true);
	});

	it('keeps the inspect panel on the same element as the highlight ring', () => {
		// The reading was written only when T was pressed, while `onPointerMove` kept
		// moving the ring and the label: hover an <h1>, press T, move to a button,
		// and the panel still described the h1 — box model, typography, contrast —
		// with nothing marking it as a snapshot. `F` is what holds a reading still.
		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		const shadow = host.shadowRoot as ShadowRoot;

		const heading = document.createElement('h1');
		heading.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 48 }) as DOMRect;
		const button = document.createElement('button');
		button.getBoundingClientRect = () => ({ left: 0, top: 0, width: 120, height: 32 }) as DOMRect;
		document.body.append(heading, button);

		let under: Element = heading;
		Object.defineProperty(document, 'elementsFromPoint', {
			value: () => [under],
			configurable: true,
			writable: true,
		});

		vi.useFakeTimers();
		press('a', { altKey: true });
		document.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 10 }));
		press('t');

		// The press that opens the panel fills it straight away — an empty sheet for
		// a tenth of a second reads as a broken shortcut.
		const size = shadow.querySelector('.lt-inspect-size') as HTMLElement;
		expect(size.textContent).toBe('300 × 48');

		under = button;
		document.dispatchEvent(new MouseEvent('pointermove', { clientX: 20, clientY: 20 }));
		vi.advanceTimersByTime(200);

		expect(size.textContent).toBe('120 × 32');
	});

	it('reads once for the element the pointer settles on, not once per element it crosses', () => {
		// A reading walks the page's whole cascade for the hovered element — 61 ms on
		// a 6 000-rule page in Chromium — so a reading per pointermove is what would
		// make moving the mouse with the panel open a slideshow. `readStyleRules`
		// reaching for `document.styleSheets` is one reading's fingerprint.
		openShadow();
		mount();
		const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
		const shadow = host.shadowRoot as ShadowRoot;

		const first = document.createElement('h1');
		first.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 48 }) as DOMRect;
		const last = document.createElement('button');
		last.getBoundingClientRect = () => ({ left: 0, top: 0, width: 120, height: 32 }) as DOMRect;
		const passed = [document.createElement('p'), document.createElement('span')];
		document.body.append(first, last, ...passed);

		let under: Element = first;
		Object.defineProperty(document, 'elementsFromPoint', {
			value: () => [under],
			configurable: true,
			writable: true,
		});

		vi.useFakeTimers();
		press('a', { altKey: true });
		document.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 10 }));
		press('t');

		const sheets = vi.spyOn(document, 'styleSheets', 'get');
		let x = 20;
		for (const element of [...passed, last]) {
			under = element;
			x += 10;
			document.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: 20 }));
			vi.advanceTimersByTime(20); // still moving: under the settle delay
		}
		expect(sheets).not.toHaveBeenCalled();

		vi.advanceTimersByTime(200);
		expect(sheets).toHaveBeenCalled();
		// And what it read is where the pointer stopped, not where it passed through.
		const size = shadow.querySelector('.lt-inspect-size') as HTMLElement;
		expect(size.textContent).toBe('120 × 32');
	});

	it('leaves P to the page until the inspector is on', () => {
		// The overlay is injected into every page, not only the one being
		// inspected. A bare `p` above the `store.active()` gate opened the
		// browser's full-screen EyeDropper on a page whose inspector was never
		// turned on — and preventDefaulted the key, so a host app with its own
		// single-letter shortcuts lost `p` with nothing on screen to explain it.
		mount();
		const off = new KeyboardEvent('keydown', { key: 'p', cancelable: true });
		document.dispatchEvent(off);
		expect(off.defaultPrevented).toBe(false);

		press('a', { altKey: true });
		const on = new KeyboardEvent('keydown', { key: 'p', cancelable: true });
		document.dispatchEvent(on);
		expect(on.defaultPrevented).toBe(true);
	});

	it('leaves every ⌘ and Ctrl combination the switch spells as a bare letter to the browser', () => {
		// The gate above the switch checked `store.active()` and `typing()` and no
		// modifier, so with the inspector on — the normal working state — ⌘R fell
		// into `case 'r'`, called preventDefault() and toggled the rulers: the dev
		// server never reloaded. ⌘S blocked Save and armed a region capture, and
		// six more keys behaved the same way.
		mount();
		press('a', { altKey: true });

		for (const modifiers of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
			for (const key of ['r', 's', 'm', 'g', 'x', 't', 'a', 'f', 'p']) {
				// Alt+A is the overlay's own toggle, handled above the switch and
				// deliberately claimed — the only combination in this sweep that is ours.
				if (modifiers.altKey && key === 'a') continue;
				const event = new KeyboardEvent('keydown', { key, cancelable: true, ...modifiers });
				document.dispatchEvent(event);
				expect(event.defaultPrevented, `${JSON.stringify(modifiers)}+${key}`).toBe(false);
			}
		}

		// And the state those keys own is untouched: nothing armed a capture the
		// way a leaked ⌘S did, which the very next pointerdown would claim.
		const down = pointer('pointerdown', 10, 10);
		document.dispatchEvent(down);
		expect(down.defaultPrevented).toBe(false);
	});

	it('yields P to typing, like the other bare-letter shortcuts', () => {
		mount();
		const input = document.createElement('input');
		document.body.append(input);
		const event = new KeyboardEvent('keydown', { key: 'p', bubbles: true, cancelable: true });
		input.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});

	it('copies a bare pick with P when nothing is hovered to check contrast against', async () => {
		// jsdom ships no EyeDropper of its own, so this is the only way to reach
		// pickColorAction's clipboard write at all.
		vi.stubGlobal(
			'EyeDropper',
			class {
				open = vi.fn().mockResolvedValue({ sRGBHex: '#c5c7bc' });
			},
		);
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { clipboard: { writeText } });

		mount();
		press('a', { altKey: true }); // the switch that owns 'p' is gated on this
		press('p');
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(writeText).toHaveBeenCalledWith('#c5c7bc');
	});

	it('enriches the pick with contrast against whatever is hovered — the design decision the report describes', async () => {
		vi.stubGlobal(
			'EyeDropper',
			class {
				open = vi.fn().mockResolvedValue({ sRGBHex: '#c5c7bc' });
			},
		);
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { clipboard: { writeText } });

		mount();
		press('a', { altKey: true });

		const hovered = document.createElement('div');
		hovered.style.backgroundColor = '#000000';
		document.body.append(hovered);
		Object.defineProperty(document, 'elementsFromPoint', {
			value: () => [hovered],
			configurable: true,
			writable: true,
		});
		document.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 10 }));

		press('p');
		await new Promise((resolve) => setTimeout(resolve, 0));

		// Not pinning the exact ratio: that would mean hand-computing WCAG
		// maths this test has no business duplicating. What it proves is that
		// the hovered element's own background genuinely reached the clipboard
		// text, not a hardcoded or bare string — in the same shape
		// `formatMeasurement`'s own `color — fg sobre bg (ratio:1)` line uses.
		expect(writeText).toHaveBeenCalledTimes(1);
		const [copied] = writeText.mock.calls[0] as [string];
		expect(copied).toMatch(/^color — #c5c7bc sobre #000000 \(\d+(\.\d+)?:1\)$/);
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
