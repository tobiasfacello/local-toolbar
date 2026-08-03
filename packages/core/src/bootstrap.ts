import { buildTokensCss } from '@local-toolbar/tokens';
import type { Fiber } from 'bippy';
import { getOwnerStack, getSource } from 'bippy/source';
import { createEffect, createRoot, createSignal } from 'solid-js';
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
import {
	createOpenGraphTool,
	readCard,
	type OpenGraphCard,
} from './diagnostics/open-graph.js';
import { createSettings } from './settings.js';
import { createStore } from './store.js';
import { activeMode, type ActiveMode } from './ui/active-mode.js';
import { createCommands } from './ui/commands.js';
import { createCommentsView } from './ui/comments-view.js';
import { createOverlayView } from './ui/overlay-view.js';
import { createPaletteView } from './ui/palette-view.js';
import { createPanelsView, type Panel } from './ui/panels-view.js';
import { createPillView } from './ui/pill-view.js';
import { readAnchor, type PillAnchor } from './ui/pill-position.js';
import { commentCursorCss, overlayCss } from './ui/styles.js';

/** How long a "switched off" message stays before it stops being useful. */
const TOAST_MS = 4000;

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

	/**
	 * Whether the caret is in a field, wherever that field lives.
	 *
	 * Anything typed inside our shadow root arrives with `event.target`
	 * retargeted to the host, so `isTyping` alone sees a `<div>` and reports
	 * that nobody is typing — and every single-letter shortcut fires instead of
	 * the letter reaching the palette's search box or a comment draft. The
	 * shadow root's own `activeElement` is what sees inside. Closed mode stops
	 * others from obtaining this reference; it does not stop us from asking.
	 */
	const typing = (event: KeyboardEvent): boolean =>
		isTyping(event.target) || isTyping(shadow.activeElement);

	// The cursor swap has to reach the host page's own elements, which a rule
	// inside the shadow root cannot. This is the one style that lives outside.
	// A marker of its own: HOST_ATTRIBUTE identifies the one overlay host, and
	// the mount guard counts on it matching exactly one element.
	const cursorSheet = document.createElement('style');
	cursorSheet.setAttribute('data-local-toolbar-cursor', '');
	cursorSheet.textContent = commentCursorCss;
	document.head.append(cursorSheet);

	/**
	 * Tells the stylesheet when the pill is sitting on the shared bottom edge.
	 *
	 * Not a `createEffect`: the anchor lives in storage and changes on a pointer
	 * gesture, so there is no signal to track. An effect would read it once at
	 * mount and never notice a drag.
	 */
	const markBottomAnchor = (anchor: PillAnchor): void => {
		if (anchor === 'bottom') host.setAttribute('data-lt-pill-bottom', '');
		else host.removeAttribute('data-lt-pill-bottom');
	};
	markBottomAnchor(readAnchor());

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
	const settings = createSettings();
	const [panel, setPanel] = createSignal<Panel>('none');
	const [card, setCard] = createSignal<OpenGraphCard | null>(null);
	const [toast, setToast] = createSignal<string | null>(null);
	let toastTimer = 0;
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

	/**
	 * Puts the overlay back to rest.
	 *
	 * Called before anything that takes the toolbar away — hiding it, switching
	 * it off — because leaving comment mode on with no chrome to escape from
	 * would strand the page with a changed cursor and swallowed clicks.
	 */
	const standDown = (): void => {
		session.off();
		store.setActive(false);
		store.setHovered(null);
		store.setContext(null);
		setPanel('none');
		resolver.cancel();
		freeze.release();
	};

	const announce = (message: string): void => {
		setToast(message);
		window.clearTimeout(toastTimer);
		toastTimer = window.setTimeout(() => setToast(null), TOAST_MS);
	};

	const disableFor = (scope: 'session' | 'origin'): void => {
		standDown();
		if (scope === 'session') settings.disableForSession();
		else settings.disableForOrigin();
		announce(
			scope === 'session'
				? 'local-toolbar apagada en esta sesión — Alt+Shift+L para volver'
				: `local-toolbar apagada en ${location.host} — Alt+Shift+L para volver`,
		);
	};

	const openGraph = createOpenGraphTool();

	/**
	 * Reads the card and its problems in one pass.
	 *
	 * The findings go through the same store as the accessibility audit, so
	 * ⌘⇧C copies them in the format an agent already parses. The panel is the
	 * human-facing half of the same data.
	 */
	const inspectOpenGraph = async (): Promise<void> => {
		findings.clearKind('open-graph');
		setCard(readCard());
		await openGraph.start((batch) => findings.merge(batch));
		findings.setActiveKind('open-graph');
		setPanel('open-graph');
		await resolveFindings(
			findings.findings().filter((finding) => finding.kind === 'open-graph'),
			(element) => resolveContext(element, resolverDeps),
			(id, context) => findings.attachContext(id, context),
		);
	};

	const commands = createCommands({
		toggleInspector: () => {
			const next = !store.active();
			store.setActive(next);
			if (!next) {
				resolver.cancel();
				freeze.release();
			}
		},
		inspectorActive: store.active,
		toggleFreeze: () => {
			const next = !store.frozen();
			store.setFrozen(next);
			if (next) freeze.engage();
			else freeze.release();
		},
		toggleComments: () => {
			if (session.mode() === 'off') {
				if (settings.hidden()) settings.setHidden(false);
				session.point();
			} else {
				session.off();
				store.setHovered(null);
				store.setContext(null);
			}
		},
		openCommentCount: () => comments.visible().length,
		runAudit: () => void runAudit(),
		findingCount: () => findings.findings().length,
		inspectOpenGraph: () => void inspectOpenGraph(),
		openInEditor: () => {
			const source = store.context()?.source;
			if (source) void openInEditor(source);
		},
		hasSource: () => Boolean(store.context()?.source),
		copyContext: () => {
			const context = store.context();
			const picked = store.selection();
			void copyContexts(picked.length > 0 ? picked : context ? [context] : []);
		},
		hasContext: () => store.selection().length > 0 || store.context() !== null,
		copyFindings: () => void copyFindings(findings.visible()),
		selectionCount: () => store.selection().length,
		clearSelection: () => store.clearSelection(),
		hide: () => {
			standDown();
			settings.setHidden(true);
			announce('toolbar escondida — ⌘. para mostrarla');
		},
		disableForSession: () => disableFor('session'),
		disableForOrigin: () => disableFor('origin'),
	});

	const mode = (): ActiveMode =>
		activeMode({
			commentMode: session.mode(),
			panel: panel(),
			frozen: store.frozen(),
			selectionCount: store.selection().length,
			inspectorActive: store.active(),
		});

	/**
	 * One predictable rule: get me out of whatever I am in, or start commenting.
	 *
	 * Anything else — a button that means a different thing per mode — would make
	 * the only always-visible control the least predictable one.
	 */
	const onPrimary = (): void => {
		switch (mode()) {
			case 'commenting':
				session.off();
				store.setHovered(null);
				store.setContext(null);
				return;
			case 'freeze':
				store.setFrozen(false);
				freeze.release();
				return;
			case 'selecting':
				store.clearSelection();
				return;
			case 'inspecting':
				store.setActive(false);
				resolver.cancel();
				return;
			case 'open-graph':
				setPanel('none');
				return;
			default:
				if (settings.hidden()) settings.setHidden(false);
				session.point();
		}
	};

	const onKeyDown = guard((event: KeyboardEvent) => {
		// The one key that works while switched off. Without a way back that does
		// not depend on the toolbar being awake, "disable on this origin" would be
		// a one-way door — the flag lives in storage the user has no reason to know
		// about.
		if (event.altKey && event.shiftKey && event.key.toLowerCase() === 'l') {
			event.preventDefault();
			settings.enable();
			settings.setHidden(false);
			announce('local-toolbar habilitada');
			return;
		}

		if (!settings.available()) return;

		// Hiding is not disabling: the shortcuts keep working, the chrome does not
		// draw. It is the "get this out of my screenshot" key.
		if ((event.metaKey || event.ctrlKey) && event.key === '.') {
			event.preventDefault();
			const next = !settings.hidden();
			if (next) standDown();
			settings.setHidden(next);
			announce(next ? 'toolbar escondida — ⌘. para mostrarla' : 'toolbar visible');
			return;
		}

		// Escape closes a sheet before the comment flow looks at it: a sheet is
		// what is on top, so it is what a person means to dismiss.
		if (event.key === 'Escape' && panel() !== 'none') {
			event.preventDefault();
			event.stopPropagation();
			setPanel('none');
			return;
		}

		// ⌘K belongs to a lot of applications. The rule is the caret: inside a
		// field it is the host app's own search box and we keep our hands off;
		// outside one it is ours. `?` and the pill reach the same place without
		// competing with anybody.
		//
		// `isTyping`, not `typing`: this one yields to the *host's* fields only.
		// The palette focuses its own search box on open, so asking the wider
		// question would make ⌘K refuse to close the very panel it just opened.
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
			if (isTyping(event.target)) return;
			event.preventDefault();
			setPanel(panel() === 'palette' ? 'none' : 'palette');
			return;
		}

		if (!typing(event) && !event.metaKey && !event.ctrlKey && !event.altKey) {
			// Both spellings: `?` needs Shift, and whether the browser reports the
			// shifted character or the unshifted key depends on the layout. Binding
			// only one makes the help unreachable on the other.
			if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
				event.preventDefault();
				setPanel(panel() === 'palette' ? 'none' : 'palette');
				return;
			}
			if (event.key === 'o' || event.key === 'O') {
				event.preventDefault();
				if (panel() === 'open-graph') setPanel('none');
				else void inspectOpenGraph();
				return;
			}
		}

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
			!typing(event)
		) {
			event.preventDefault();
			if (session.mode() === 'off') {
				// Starting an interactive mode while the chrome is hidden would leave
				// the cursor changed with nothing on screen to explain it. Asking for
				// the mode is asking for the toolbar back.
				if (settings.hidden()) settings.setHidden(false);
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
		createPanelsView(
			{
				panel,
				close: () => setPanel('none'),
				card,
				findings: () => findings.findings().filter((item) => item.kind === 'open-graph'),
				toast,
			},
			shadow,
		);
		createPaletteView(
			{
				open: () => panel() === 'palette',
				commands: () => commands,
				close: () => setPanel('none'),
			},
			shadow,
		);
		createPillView(
			{
				mode,
				badge: () => comments.visible().length,
				onPrimary,
				onMenu: () => setPanel(panel() === 'palette' ? 'none' : 'palette'),
				onAnchorChange: markBottomAnchor,
			},
			shadow,
		);
		createEffect(() => {
			if (settings.hidden()) host.setAttribute('data-lt-hidden', '');
			else host.removeAttribute('data-lt-hidden');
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
		window.clearTimeout(toastTimer);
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
