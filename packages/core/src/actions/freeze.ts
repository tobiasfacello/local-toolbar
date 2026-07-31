/** Events that make host UI disappear the moment the pointer moves away. */
const SWALLOWED_EVENTS = [
	'mouseover',
	'mouseout',
	'mouseenter',
	'mouseleave',
	'mousemove',
	'pointerover',
	'pointerout',
	'pointerenter',
	'pointerleave',
	'pointermove',
	'focusin',
	'focusout',
] as const;

/**
 * Level 1 freeze: swallow the pointer events that close transient UI.
 *
 * Inspecting an open dropdown or tooltip is impossible when moving the pointer
 * dismisses it. Capturing these events before the host sees them keeps that UI
 * on screen using only public DOM APIs.
 *
 * Known limitation, documented rather than hidden: this does not stop CSS
 * animations, timers, or pure `:hover` styling. Freezing React re-renders would
 * require patching the internal dispatcher to buffer useState/useReducer — an
 * approach react-grab's own author documents as "inherently fragile and coupled
 * to React internals" — and is tracked as a separate follow-up.
 */
export const createEventFreeze = (target: EventTarget = document) => {
	let engaged = false;

	const swallow = (event: Event): void => {
		event.stopImmediatePropagation();
		event.preventDefault();
	};

	const engage = (): void => {
		if (engaged) return;
		engaged = true;
		for (const type of SWALLOWED_EVENTS) {
			target.addEventListener(type, swallow, { capture: true });
		}
	};

	const release = (): void => {
		if (!engaged) return;
		engaged = false;
		for (const type of SWALLOWED_EVENTS) {
			target.removeEventListener(type, swallow, { capture: true });
		}
	};

	return { engage, release, isEngaged: () => engaged };
};
