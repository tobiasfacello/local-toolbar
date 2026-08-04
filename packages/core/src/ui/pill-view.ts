import { createEffect, onCleanup, type Accessor } from 'solid-js';
import { guard } from '../guard.js';
import { MODE_ICON, MODE_LABEL, type ActiveMode } from './active-mode.js';
import { icon } from './icons.js';
import { nearestAnchor, readAnchor, writeAnchor, type PillAnchor } from './pill-position.js';

/**
 * Below this, a gesture is a click. Above it, a drag.
 *
 * Without the threshold every attempt to move the pill would also fire the
 * button under the finger, so moving it would enter comment mode each time.
 */
const DRAG_THRESHOLD = 4;

export interface PillSource {
	mode: Accessor<ActiveMode>;
	/** Open comments on this page. Hidden when zero. */
	badge: Accessor<number>;
	onPrimary: () => void;
	onMenu: () => void;
	/**
	 * Fired when a drag lands on a new anchor.
	 *
	 * The anchor is not a signal — it lives in storage and a pointer gesture is
	 * what changes it — so a consumer that needs to react has no way to observe
	 * it. The bottom edge is shared with the toast and the multi-selection bar,
	 * and that clearance has to move when the pill does.
	 */
	onAnchorChange: (anchor: PillAnchor) => void;
}

export const createPillView = (source: PillSource, root: ShadowRoot): void => {
	const pill = document.createElement('div');
	pill.className = 'lt-pill';
	pill.dataset.anchor = readAnchor();

	const primary = document.createElement('button');
	primary.type = 'button';
	primary.className = 'lt-pill-button lt-pill-primary';

	const badge = document.createElement('span');
	badge.className = 'lt-pill-badge';
	badge.hidden = true;

	const menu = document.createElement('button');
	menu.type = 'button';
	menu.className = 'lt-pill-button lt-pill-menu';
	menu.innerHTML = icon('menu');
	menu.setAttribute('aria-label', 'Abrir el menú de comandos');

	primary.append(badge);
	pill.append(primary, menu);
	root.append(pill);

	// ------------------------------------------------------------------ drag

	let origin: { x: number; y: number } | null = null;
	let dragged = false;

	const onPointerDown = (event: PointerEvent): void => {
		origin = { x: event.clientX, y: event.clientY };
		dragged = false;
	};

	const onPointerMove = (event: PointerEvent): void => {
		if (!origin) return;
		const dx = event.clientX - origin.x;
		const dy = event.clientY - origin.y;
		if (!dragged && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
		if (!dragged) {
			dragged = true;
			pill.dataset.dragging = '';
			// Capture only once the gesture is definitely a drag, never on
			// pointerdown. Pointer capture retargets the click that follows to the
			// capturing element, so capturing every press would send the button's
			// own click to the pill instead — leaving the pill draggable and
			// completely inert. jsdom implements neither PointerEvent nor capture,
			// so only a real browser shows this.
			pill.setPointerCapture?.(event.pointerId);
		}
		// Only a visual offset while the gesture runs: the anchor is what is
		// authoritative, and it is decided on release.
		//
		// `translate`, not `transform`: four of the eight anchors (the
		// edge-centred ones) already carry their own `transform:
		// translateX/Y(-50%)` in the stylesheet to centre themselves. An inline
		// `transform` here would replace that rather than compose with it, so
		// starting a drag from one of those anchors would jump the pill by half
		// its own size the instant the threshold is crossed. `translate` is an
		// independent CSS property applied before `transform`, so the two stack.
		pill.style.translate = `${dx}px ${dy}px`;
	};

	const onPointerUp = (event: PointerEvent): void => {
		if (!origin) return;
		origin = null;
		pill.style.translate = '';
		if (!dragged) return;
		// Releasing a pointer that was never captured throws in some browsers,
		// so this is inside the drag branch rather than above it.
		pill.releasePointerCapture?.(event.pointerId);
		delete pill.dataset.dragging;
		const anchor: PillAnchor = nearestAnchor(event.clientX, event.clientY, {
			width: window.innerWidth,
			height: window.innerHeight,
		});
		pill.dataset.anchor = anchor;
		writeAnchor(anchor);
		source.onAnchorChange(anchor);
	};

	/**
	 * Unwinds a drag the platform took away, without committing an anchor.
	 *
	 * Routing `pointercancel` through `onPointerUp` would snap and persist
	 * whatever coordinates the cancel happened to report — a position nobody
	 * chose, since a cancel is the platform interrupting the gesture rather
	 * than the user ending it there. This clears the same visual and capture
	 * state but never calls `nearestAnchor`/`writeAnchor`/`onAnchorChange`.
	 */
	const onPointerCancel = (event: PointerEvent): void => {
		origin = null;
		pill.style.translate = '';
		if (!dragged) return;
		pill.releasePointerCapture?.(event.pointerId);
		delete pill.dataset.dragging;
		dragged = false;
	};

	/**
	 * Cancels the click that a drag necessarily ends with.
	 *
	 * `dragged` is read here and cleared here rather than in `pointerup`, because
	 * the click arrives after it and would otherwise see a reset flag.
	 */
	const onClickCapture = (event: MouseEvent): void => {
		if (!dragged) return;
		dragged = false;
		event.preventDefault();
		event.stopPropagation();
	};

	// Guarded here, not just at the keyboard: `onPrimary`/`onMenu` run arbitrary
	// overlay code (they can end up calling a command's `run`), and a throw from
	// a button click is exactly as capable of reaching the host page's
	// `window.onerror` as one from a keystroke. Bound once so cleanup below
	// removes the same function reference it added.
	const onPrimaryGuarded = guard(source.onPrimary);
	const onMenuGuarded = guard(source.onMenu);

	pill.addEventListener('pointerdown', onPointerDown);
	pill.addEventListener('pointermove', onPointerMove);
	pill.addEventListener('pointerup', onPointerUp);
	pill.addEventListener('pointercancel', onPointerCancel);
	pill.addEventListener('click', onClickCapture, { capture: true });
	primary.addEventListener('click', onPrimaryGuarded);
	menu.addEventListener('click', onMenuGuarded);

	// --------------------------------------------------------------- reactive

	createEffect(() => {
		const mode = source.mode();
		pill.dataset.mode = mode;
		primary.setAttribute('aria-label', MODE_LABEL[mode]);
		primary.setAttribute('aria-pressed', String(mode !== 'idle'));
		// The badge is a child of the button, so replacing innerHTML would drop
		// it. Rebuild the glyph and put the badge back.
		primary.innerHTML = icon(MODE_ICON[mode]);
		primary.append(badge);
	});

	createEffect(() => {
		const count = source.badge();
		badge.hidden = count === 0;
		badge.textContent = String(count);
	});

	onCleanup(() => {
		pill.removeEventListener('pointerdown', onPointerDown);
		pill.removeEventListener('pointermove', onPointerMove);
		pill.removeEventListener('pointerup', onPointerUp);
		pill.removeEventListener('pointercancel', onPointerCancel);
		pill.removeEventListener('click', onClickCapture, { capture: true });
		primary.removeEventListener('click', onPrimaryGuarded);
		menu.removeEventListener('click', onMenuGuarded);
		pill.remove();
	});
};
