import { createRoot, createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveMode } from '../src/ui/active-mode.js';
import { createPillView } from '../src/ui/pill-view.js';

const mountPill = (mode: ActiveMode = 'idle', badge = 0) => {
	const host = document.createElement('div');
	const shadow = host.attachShadow({ mode: 'open' });
	document.body.append(host);
	const [modeSignal, setMode] = createSignal<ActiveMode>(mode);
	const [badgeSignal, setBadge] = createSignal(badge);
	const onPrimary = vi.fn();
	const onMenu = vi.fn();
	const onAnchorChange = vi.fn();
	let dispose = () => {};
	createRoot((d) => {
		dispose = d;
		createPillView(
			{ mode: modeSignal, badge: badgeSignal, onPrimary, onMenu, onAnchorChange },
			shadow as unknown as ShadowRoot,
		);
	});
	const pill = shadow.querySelector('.lt-pill') as HTMLElement;
	const primary = shadow.querySelector('.lt-pill-primary') as HTMLButtonElement;
	const menu = shadow.querySelector('.lt-pill-menu') as HTMLButtonElement;
	return { shadow, pill, primary, menu, onPrimary, onMenu, setMode, setBadge, dispose };
};

const pointer = (type: string, x: number, y: number): PointerEvent =>
	new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, pointerId: 1 });

beforeEach(() => {
	document.body.replaceChildren();
	localStorage.clear();
	// jsdom implements neither pointer capture nor PointerEvent. The view only
	// reads clientX/clientY and pointerId, so a MouseEvent carrying a pointerId
	// is a faithful enough stand-in.
	Element.prototype.setPointerCapture = () => {};
	Element.prototype.releasePointerCapture = () => {};
	if (typeof PointerEvent === 'undefined') {
		globalThis.PointerEvent = class extends MouseEvent {
			pointerId: number;
			constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
				super(type, init);
				this.pointerId = init.pointerId ?? 1;
			}
		} as unknown as typeof PointerEvent;
	}
});

describe('the pill', () => {
	it('renders at the persisted anchor', () => {
		localStorage.setItem('local-toolbar:pill', 'left');
		const { pill } = mountPill();
		expect(pill.dataset.anchor).toBe('left');
	});

	it('defaults to the bottom right corner', () => {
		expect(mountPill().pill.dataset.anchor).toBe('bottom-right');
	});

	it('labels the primary button with what clicking it does', () => {
		const { primary, setMode } = mountPill('idle');
		expect(primary.getAttribute('aria-label')).toBe('Comentar');
		setMode('freeze');
		expect(primary.getAttribute('aria-label')).toBe('Descongelar la página');
	});

	it('shows the badge only when there is something to count', () => {
		const { shadow, setBadge } = mountPill('idle', 0);
		expect(shadow.querySelector('.lt-pill-badge')?.hasAttribute('hidden')).toBe(true);
		setBadge(3);
		const badge = shadow.querySelector('.lt-pill-badge') as HTMLElement;
		expect(badge.hasAttribute('hidden')).toBe(false);
		expect(badge.textContent).toBe('3');
	});

	it('marks itself active for every mode past idle', () => {
		const { pill, setMode } = mountPill('idle');
		expect(pill.dataset.mode).toBe('idle');
		setMode('commenting');
		expect(pill.dataset.mode).toBe('commenting');
	});

	it('runs the action on a click that did not move', () => {
		const { primary, onPrimary } = mountPill();
		primary.dispatchEvent(pointer('pointerdown', 100, 100));
		primary.dispatchEvent(pointer('pointerup', 102, 101));
		primary.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		expect(onPrimary).toHaveBeenCalledTimes(1);
	});

	it('opens the menu from the second button', () => {
		const { menu, onMenu } = mountPill();
		menu.dispatchEvent(pointer('pointerdown', 100, 100));
		menu.dispatchEvent(pointer('pointerup', 100, 100));
		menu.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		expect(onMenu).toHaveBeenCalledTimes(1);
	});

	it('does not capture the pointer on a plain click', () => {
		// Pointer capture retargets the following click to the capturing element.
		// Capturing on pointerdown made every button inert in a real browser
		// while every jsdom test still passed, because jsdom implements neither
		// PointerEvent nor capture. This asserts the mechanism, not the symptom.
		const captured: number[] = [];
		Element.prototype.setPointerCapture = function (id: number) {
			captured.push(id);
		};
		const { primary, pill } = mountPill();
		primary.dispatchEvent(pointer('pointerdown', 100, 100));
		pill.dispatchEvent(pointer('pointermove', 101, 100));
		pill.dispatchEvent(pointer('pointerup', 101, 100));
		expect(captured).toEqual([]);

		primary.dispatchEvent(pointer('pointerdown', 100, 100));
		pill.dispatchEvent(pointer('pointermove', 400, 300));
		expect(captured).toEqual([1]);
		pill.dispatchEvent(pointer('pointerup', 400, 300));
	});

	it('swallows the click that ends a drag', () => {
		// Without this, moving the pill would enter comment mode every time.
		const { primary, pill, onPrimary } = mountPill();
		primary.dispatchEvent(pointer('pointerdown', 100, 100));
		pill.dispatchEvent(pointer('pointermove', 400, 300));
		pill.dispatchEvent(pointer('pointerup', 400, 300));
		primary.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		expect(onPrimary).not.toHaveBeenCalled();
	});

	it('reports the new anchor to whoever is listening', () => {
		// The anchor is not a signal — it lives in storage and a pointer gesture
		// changes it. Without this callback the bottom-edge clearance would be
		// computed once at mount and never again.
		const onAnchorChange = vi.fn();
		const host = document.createElement('div');
		const shadow = host.attachShadow({ mode: 'open' });
		document.body.append(host);
		createRoot(() =>
			createPillView(
				{
					mode: () => 'idle',
					badge: () => 0,
					onPrimary: vi.fn(),
					onMenu: vi.fn(),
					onAnchorChange,
				},
				shadow as unknown as ShadowRoot,
			),
		);
		const pill = shadow.querySelector('.lt-pill') as HTMLElement;
		pill.dispatchEvent(pointer('pointerdown', 850, 550));
		pill.dispatchEvent(pointer('pointermove', 450, 550));
		pill.dispatchEvent(pointer('pointerup', 450, 550));
		expect(onAnchorChange).toHaveBeenCalledWith('bottom');
	});

	it('snaps to a new anchor and persists it', () => {
		const { primary, pill } = mountPill();
		Object.defineProperty(window, 'innerWidth', { value: 900, configurable: true });
		Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true });
		primary.dispatchEvent(pointer('pointerdown', 850, 550));
		pill.dispatchEvent(pointer('pointermove', 50, 50));
		pill.dispatchEvent(pointer('pointerup', 50, 50));
		expect(pill.dataset.anchor).toBe('top-left');
		expect(localStorage.getItem('local-toolbar:pill')).toBe('top-left');
	});

	it('cancels a drag without persisting an anchor', () => {
		// The sibling of 'snaps to a new anchor and persists it': a cancel is the
		// platform taking the gesture away, not the user choosing where to drop
		// it, so none of the same commits should happen. Nothing guarded this —
		// a future refactor routing pointercancel back through pointerup would
		// restore the exact bug this handler exists to prevent, with a green
		// suite, unless this asserts the mechanism directly.
		const onAnchorChange = vi.fn();
		const host = document.createElement('div');
		const shadow = host.attachShadow({ mode: 'open' });
		document.body.append(host);
		createRoot(() =>
			createPillView(
				{
					mode: () => 'idle',
					badge: () => 0,
					onPrimary: vi.fn(),
					onMenu: vi.fn(),
					onAnchorChange,
				},
				shadow as unknown as ShadowRoot,
			),
		);
		const pill = shadow.querySelector('.lt-pill') as HTMLElement;
		const before = pill.dataset.anchor;
		pill.dispatchEvent(pointer('pointerdown', 850, 550));
		pill.dispatchEvent(pointer('pointermove', 450, 550));
		pill.dispatchEvent(pointer('pointercancel', 450, 550));
		expect(pill.dataset.anchor).toBe(before);
		expect(localStorage.getItem('local-toolbar:pill')).toBeNull();
		expect(onAnchorChange).not.toHaveBeenCalled();
		expect(pill.dataset.dragging).toBeUndefined();
		expect(pill.style.translate).toBe('');
	});

	it('removes itself on cleanup', () => {
		const { shadow, dispose } = mountPill();
		dispose();
		expect(shadow.querySelector('.lt-pill')).toBe(null);
	});
});

describe('a pill button whose handler throws', () => {
	// Same containment rule as the palette's rows: the pill is an interactive
	// surface on someone else's page, and its buttons end up calling the very
	// same command code. A throw from one must not reach the host's onerror.
	const boom = (): never => {
		throw new Error('handler exploded');
	};

	it('does not let the throw reach the host page', () => {
		const recovered = vi.spyOn(console, 'error').mockImplementation(() => {});
		const host = document.createElement('div');
		const shadow = host.attachShadow({ mode: 'open' });
		document.body.append(host);
		createRoot(() =>
			createPillView(
				{
					mode: () => 'idle',
					badge: () => 0,
					onPrimary: boom,
					onMenu: boom,
					onAnchorChange: vi.fn(),
				},
				shadow as unknown as ShadowRoot,
			),
		);
		(shadow.querySelector('.lt-pill-primary') as HTMLButtonElement).click();
		(shadow.querySelector('.lt-pill-menu') as HTMLButtonElement).click();
		// Asserting the guard's own message, not a call count: jsdom reports an
		// uncaught listener throw through console.error itself, so counting calls
		// passes whether or not anything caught it.
		const contained = recovered.mock.calls.filter(
			([message]) => message === '[local-toolbar] recovered from an unexpected error',
		);
		expect(contained).toHaveLength(2);
		recovered.mockRestore();
	});
});
