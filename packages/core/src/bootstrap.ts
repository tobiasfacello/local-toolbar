import { buildTokensCss } from '@local-toolbar/tokens';
import { getOwnerStack, getSource } from 'bippy/source';
import { createRoot } from 'solid-js';
import { copyContexts } from './actions/copy.js';
import { createEventFreeze } from './actions/freeze.js';
import { openInEditor } from './actions/open-file.js';
import { createContextResolver } from './engine/context.js';
import {
	fiberForElement,
	installInstrumentation,
	isInstrumented,
	listItemKey,
	nearestComponentName,
} from './engine/fiber.js';
import { hitTest } from './engine/hit-test.js';
import { createTreeCursor } from './engine/tree-cursor.js';
import type { SourceLocation } from './engine/types.js';
import { createStore } from './store.js';
import { createOverlayView } from './ui/overlay-view.js';
import { overlayCss } from './ui/styles.js';

const HOST_ATTRIBUTE = 'data-local-toolbar';

/**
 * Keeps a throw inside a listener from reaching the host application.
 *
 * This is a dev overlay injected into someone else's app. Taking their page
 * down because our own code failed is the worst outcome available to us, so
 * every global listener is wrapped.
 */
const guard =
	<T extends unknown[]>(fn: (...args: T) => void) =>
	(...args: T): void => {
		try {
			fn(...args);
		} catch (error) {
			console.error('[local-toolbar] recovered from an unexpected error', error);
		}
	};

export interface MountOptions {
	/** Key that toggles the overlay, combined with Alt. Defaults to "a". */
	toggleKey?: string;
}

/**
 * Installs instrumentation now, mounts the UI once there is a body to mount to.
 *
 * Loading before React is the whole point — bippy has to reach
 * __REACT_DEVTOOLS_GLOBAL_HOOK__ before React reads it — and the documented way
 * to guarantee that is a <script> in the document head. At that moment
 * `document.body` is still null, so touching it throws and takes the entire
 * overlay down before it renders anything.
 *
 * Splitting the two responsibilities is what makes both orderings work:
 * instrumentation runs at import time, DOM work waits for the parser.
 */
export const mountOverlay = (options: MountOptions = {}): (() => void) => {
	// Read before installing: bippy's check reports whether a renderer has
	// registered, so asking afterwards cannot distinguish "we arrived first"
	// from "React never showed up".
	const arrivedLate = isInstrumented();
	installInstrumentation();

	if (arrivedLate) {
		// Verified against a real app: basic grabbing still works here, because
		// getFiberFromHostInstance reads the __reactFiber$ property off the DOM
		// node and never consults the hook. What degrades is everything that
		// needs the renderer — server frames and cross-version fallbacks. So this
		// is a hint, not an error, and it must not claim the tool is broken.
		console.info(
			'[local-toolbar] React registered with the DevTools hook before local-toolbar ' +
				'loaded. Grabbing still works; source resolution is less complete. To fix, ' +
				'make it the first static import of your entry file.',
		);
	}

	if (!document.body) {
		let dispose = (): void => {};
		const onReady = (): void => {
			dispose = mountUi(options);
		};
		document.addEventListener('DOMContentLoaded', onReady, { once: true });
		return () => {
			document.removeEventListener('DOMContentLoaded', onReady);
			dispose();
		};
	}

	return mountUi(options);
};

const mountUi = (options: MountOptions): (() => void) => {
	if (document.querySelector(`[${HOST_ATTRIBUTE}]`)) return () => {};

	const toggleKey = options.toggleKey ?? 'a';

	const host = document.createElement('div');
	host.setAttribute(HOST_ATTRIBUTE, '');
	// Closed mode: the host app cannot reach in, we cannot leak out.
	const shadow = host.attachShadow({ mode: 'closed' });
	const sheet = document.createElement('style');
	sheet.textContent = `${buildTokensCss()}\n${overlayCss}`;
	shadow.append(sheet);
	document.body.append(host);

	const store = createStore();
	const cursor = createTreeCursor();
	const freeze = createEventFreeze();
	const resolver = createContextResolver({
		fiberForElement,
		nearestComponentName,
		listItemKey,
		getSource: (fiber) => getSource(fiber, true) as Promise<SourceLocation | null>,
		getOwnerStack: (fiber) => getOwnerStack(fiber, true),
	});

	const focus = (element: Element | null): void => {
		store.setHovered(element);
		store.setContext(null);
		if (!element) return;
		void resolver.resolve(element).then((context) => {
			// A null result means a newer resolution superseded this one.
			if (context) store.setContext(context);
		});
	};

	const onPointerMove = guard((event: PointerEvent) => {
		if (!store.active() || store.frozen()) return;
		const element = hitTest(event.clientX, event.clientY, host);
		if (element && element !== store.hovered()) {
			cursor.enter(element);
			focus(element);
		}
	});

	const onKeyDown = guard((event: KeyboardEvent) => {
		if (event.altKey && event.key.toLowerCase() === toggleKey) {
			event.preventDefault();
			const next = !store.active();
			store.setActive(next);
			if (!next) {
				resolver.cancel();
				freeze.release();
			}
			return;
		}

		if (!store.active()) return;

		switch (event.key) {
			case 'Escape': {
				store.setActive(false);
				resolver.cancel();
				freeze.release();
				return;
			}
			case 'ArrowUp': {
				event.preventDefault();
				focus(cursor.up());
				return;
			}
			case 'ArrowDown': {
				event.preventDefault();
				focus(cursor.down());
				return;
			}
			case 'f':
			case 'F': {
				const next = !store.frozen();
				store.setFrozen(next);
				if (next) freeze.engage();
				else freeze.release();
				return;
			}
			default:
				break;
		}

		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
			event.preventDefault();
			const context = store.context();
			const picked = store.selection();
			const pending = picked.length > 0 ? picked : context ? [context] : [];
			void copyContexts(pending);
		}
	});

	const onClick = guard((event: MouseEvent) => {
		if (!store.active()) return;
		event.preventDefault();
		event.stopPropagation();
		const context = store.context();
		if (!context) return;
		if (event.shiftKey) {
			store.toggleSelection(context);
			return;
		}
		if (context.source) void openInEditor(context.source);
	});

	document.addEventListener('pointermove', onPointerMove, { passive: true });
	document.addEventListener('keydown', onKeyDown, { capture: true });
	document.addEventListener('click', onClick, { capture: true });

	let disposeView = () => {};
	createRoot((dispose) => {
		createOverlayView(store, shadow, {
			onCopy: () => void copyContexts(store.selection()),
			onClear: () => store.clearSelection(),
		});
		disposeView = dispose;
	});

	return () => {
		document.removeEventListener('pointermove', onPointerMove);
		document.removeEventListener('keydown', onKeyDown, { capture: true });
		document.removeEventListener('click', onClick, { capture: true });
		resolver.cancel();
		freeze.release();
		disposeView();
		host.remove();
	};
};
