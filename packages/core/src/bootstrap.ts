import { buildTokensCss } from '@local-toolbar/tokens';
import type { Fiber } from 'bippy';
import { getOwnerStack, getSource } from 'bippy/source';
import { createEffect, createRoot } from 'solid-js';
import { copyContexts, copyFindings } from './actions/copy.js';
import { createEventFreeze } from './actions/freeze.js';
import { openInEditor } from './actions/open-file.js';
import { createComment, documentRect } from './comments/create.js';
import { createPersistence } from './comments/persistence.js';
import { createCommentSession } from './comments/session.js';
import { createCommentStore, type CommentStore } from './comments/store.js';
import { captureElement, createAgentTransport } from './comments/transport.js';
import { watchAnchors } from './comments/watch.js';
import { createA11yTool } from './diagnostics/a11y.js';
import { loadAxe } from './diagnostics/axe-loader.js';
import { resolveFindings } from './diagnostics/resolve.js';
import { createFindingsStore } from './diagnostics/store.js';
import { createContextResolver, resolveContext } from './engine/context.js';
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
import { createCommentsView } from './ui/comments-view.js';
import { createOverlayView } from './ui/overlay-view.js';
import { commentCursorCss, overlayCss } from './ui/styles.js';

const HOST_ATTRIBUTE = 'data-local-toolbar';
const COMMENTING_ATTRIBUTE = 'data-local-toolbar-commenting';

/**
 * Whether a keystroke belongs to whatever the user is typing into.
 *
 * Comment mode is on a bare `C`, which is also a letter people type. Claiming
 * it while the caret is in the host app's search box would make the page feel
 * broken, so the shortcut yields to anything editable.
 */
const isTyping = (target: EventTarget | null): boolean => {
	const element = target as HTMLElement | null;
	if (!element || typeof element.closest !== 'function') return false;
	return Boolean(
		element.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'),
	);
};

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

	// The cursor swap has to reach the host page's own elements, which a rule
	// inside the shadow root cannot. This is the one style that lives outside.
	// A marker of its own: HOST_ATTRIBUTE identifies the one overlay host, and
	// the mount guard counts on it matching exactly one element.
	const cursorSheet = document.createElement('style');
	cursorSheet.setAttribute('data-local-toolbar-cursor', '');
	cursorSheet.textContent = commentCursorCss;
	document.head.append(cursorSheet);

	const store = createStore();
	const findings = createFindingsStore();
	// Late-bound on purpose: the transport reports back what the agent resolved,
	// and the store is what applies it, so each needs the other.
	let commentsRef: CommentStore | null = null;
	const comments = createCommentStore(
		createPersistence(),
		createAgentTransport((ids) => commentsRef?.resolveMany(ids, Date.now())),
	);
	commentsRef = comments;
	const session = createCommentSession();
	const cursor = createTreeCursor();
	const freeze = createEventFreeze();
	const resolverDeps = {
		fiberForElement,
		nearestComponentName,
		listItemKey,
		getSource: (fiber: Fiber) => getSource(fiber, true) as Promise<SourceLocation | null>,
		getOwnerStack: (fiber: Fiber) => getOwnerStack(fiber, true),
	};
	const resolver = createContextResolver(resolverDeps);

	const focus = (element: Element | null): void => {
		store.setHovered(element);
		store.setContext(null);
		if (!element) return;
		void resolver.resolve(element).then((context) => {
			// A null result means a newer resolution superseded this one.
			if (context) store.setContext(context);
		});
	};

	/**
	 * Comment mode reuses the inspector's highlight on purpose.
	 *
	 * The recording singles this out as what the Vercel toolbar lacks: pointing
	 * at text there marks the text, not the element that contains it. Running
	 * comment targeting through the same hit test means a comment lands on the
	 * same DOM element the inspector would have picked — and arrives with the
	 * same resolved `file:line`, which is the part an agent can act on.
	 */
	const pointing = (): boolean => session.mode() === 'pointing';

	const onPointerMove = guard((event: PointerEvent) => {
		if (!pointing() && (!store.active() || store.frozen())) return;
		const element = hitTest(event.clientX, event.clientY, host);
		if (element && element !== store.hovered()) {
			cursor.enter(element);
			focus(element);
		}
	});

	const a11y = createA11yTool({ loadAxe, excludeHost: host });

	/**
	 * Runs the audit and resolves every finding to a component and a file.
	 *
	 * Resolution is what makes the result worth more than what axe alone
	 * produces: axe reports the markup, we report where it was written.
	 */
	const runAudit = async (): Promise<void> => {
		try {
			await a11y.start((batch) => findings.merge(batch));
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			findings.markUnavailable('a11y', reason);
			console.info(`[local-toolbar] accessibility audit unavailable — ${reason}`);
			return;
		}
		// resolveContext, not the hover resolver: a batch has no stale entries to
		// discard, and the hover resolver's generation counter would cancel every
		// resolution but the last.
		await resolveFindings(
			findings.findings(),
			(element) => resolveContext(element, resolverDeps),
			(id, context) => findings.attachContext(id, context),
		);
		const total = findings.countFor('a11y');
		console.info(
			`[local-toolbar] accessibility audit: ${total} issue${total === 1 ? '' : 's'}` +
				`${total > 0 ? ' — press ⌘⇧C to copy them with their source locations' : ''}`,
		);
	};

	/**
	 * Turns a draft into a stored comment.
	 *
	 * The screenshot is captured before the record is written and awaited, rather
	 * than attached later: a capture taken after the panel closed would show the
	 * page in a different state than the one being commented on. When no channel
	 * can produce one it stays null, and the `file:line` carries the comment.
	 */
	const submitComment = async (body: string): Promise<void> => {
		const draft = session.draft();
		if (!draft) return;
		const screenshot = await captureElement(documentRect(draft.element));
		const comment = createComment({
			body,
			element: draft.element,
			context: store.context(),
			screenshot,
			url: location.href,
			now: Date.now(),
			id: crypto.randomUUID(),
		});
		comments.add(comment, draft.element);
		// Straight back to pointing: leaving a run of comments in one pass is the
		// normal case, and forcing a re-press of C between each would fight it.
		session.point();
	};

	const copyCommentLink = (id: string): void => {
		const comment = comments.byId(id);
		if (!comment) return;
		const link = `${comment.url}#local-toolbar-comment=${comment.id}`;
		void navigator.clipboard?.writeText(link).catch(() => {
			console.info(`[local-toolbar] ${link}`);
		});
	};

	const setCommenting = (on: boolean): void => {
		if (on) document.documentElement.setAttribute(COMMENTING_ATTRIBUTE, '');
		else document.documentElement.removeAttribute(COMMENTING_ATTRIBUTE);
	};

	const onKeyDown = guard((event: KeyboardEvent) => {
		// Escape unwinds the comment flow one level at a time before anything else
		// looks at the key, so it can never skip past an open draft.
		if (event.key === 'Escape' && session.mode() !== 'off') {
			event.preventDefault();
			event.stopPropagation();
			session.escape();
			if (session.mode() === 'off') {
				store.setHovered(null);
				store.setContext(null);
			}
			return;
		}

		if (
			(event.key === 'c' || event.key === 'C') &&
			!event.metaKey &&
			!event.ctrlKey &&
			!event.altKey &&
			!isTyping(event.target)
		) {
			event.preventDefault();
			if (session.mode() === 'off') {
				session.point();
			} else {
				session.off();
				store.setHovered(null);
				store.setContext(null);
			}
			return;
		}

		// While the comment flow owns the page, the inspector's keys are not live.
		if (session.capturing()) return;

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
			case 'a':
			case 'A': {
				// Bare `a`, not Alt+A: the toggle is handled above and returned.
				event.preventDefault();
				void runAudit();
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
			if (event.shiftKey) {
				void copyFindings(findings.visible());
				return;
			}
			const context = store.context();
			const picked = store.selection();
			const pending = picked.length > 0 ? picked : context ? [context] : [];
			void copyContexts(pending);
		}
	});

	const onClick = guard((event: MouseEvent) => {
		// A click on our own chrome retargets to the host element, so it would
		// otherwise read as a click on the page underneath it.
		if (event.composedPath().includes(host)) return;

		if (pointing()) {
			event.preventDefault();
			event.stopPropagation();
			const element = hitTest(event.clientX, event.clientY, host);
			if (!element) return;
			// Resolve from the element actually clicked rather than trusting the
			// last hover. They are normally the same, but a click with no preceding
			// pointermove — a tap, a synthetic click — would otherwise attach the
			// previous element's file:line, which is the one error this tool must
			// never make.
			if (element !== store.hovered()) focus(element);
			session.compose(element);
			return;
		}

		// Any click outside the panels dismisses them rather than reaching the
		// page: a stray click that navigates away would lose an unsent draft.
		if (session.capturing()) {
			event.preventDefault();
			event.stopPropagation();
			session.escape();
			return;
		}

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
		createCommentsView(comments, session, shadow, {
			onSubmit: (body) => void submitComment(body),
			onSaveEdit: (id, body) => comments.edit(id, body, Date.now()),
			onResolve: (id) => {
				comments.setStatus(id, 'resolved', Date.now());
				session.point();
			},
			onCopyLink: copyCommentLink,
			onConfirmDelete: (id) => {
				comments.remove(id);
				session.point();
			},
		});
		createEffect(() => setCommenting(session.mode() !== 'off'));
		disposeView = dispose;
	});

	void comments.load();
	// The overlay mounts before React renders, so the load-time anchoring pass
	// necessarily runs against an empty tree. This is what actually places the
	// pins — and keeps placing them across client-side navigations.
	const anchorWatcher = watchAnchors(() => comments.reanchor());

	return () => {
		anchorWatcher.stop();
		document.removeEventListener('pointermove', onPointerMove);
		document.removeEventListener('keydown', onKeyDown, { capture: true });
		document.removeEventListener('click', onClick, { capture: true });
		resolver.cancel();
		freeze.release();
		setCommenting(false);
		disposeView();
		cursorSheet.remove();
		host.remove();
	};
};
