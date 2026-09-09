import { buildTokensCss, contrastRatio } from '@local-toolbar/tokens';
import type { Fiber } from 'bippy';
import { getOwnerStack, getSource } from 'bippy/source';
import { createEffect, createRoot, createSignal, onCleanup } from 'solid-js';
import { captureRegion } from './actions/capture-region.js';
import { copyContexts, copyFindings, copyGuide, copyText, type CopyOutcome } from './actions/copy.js';
import { createEventFreeze } from './actions/freeze.js';
import { openInEditor } from './actions/open-file.js';
import { pickColor } from './actions/pick-color.js';
import { createComment, documentRect } from './comments/create.js';
import { createPersistence } from './comments/persistence.js';
import { executeRequest, type RequestHandlers } from './comments/requests.js';
import { createCommentSession } from './comments/session.js';
import type { Attachment, CommentRect } from './comments/types.js';
import { createCommentStore, type CommentStore } from './comments/store.js';
import { captureElement, createAgentTransport } from './comments/transport.js';
import { watchAnchors } from './comments/watch.js';
import { createA11yTool } from './diagnostics/a11y.js';
import { loadAxe } from './diagnostics/axe-loader.js';
import { createLayoutTool } from './diagnostics/layout.js';
import { mapInFlight, resolveFindings } from './diagnostics/resolve.js';
import { createFindingsStore } from './diagnostics/store.js';
import type { Finding, FindingKind } from './diagnostics/types.js';
import { createTypographyTool } from './diagnostics/typography-audit.js';
import { createContextResolver, resolveContext } from './engine/context.js';
import type { LocationParts } from './engine/format.js';
import { pageElements } from './engine/page-elements.js';
import {
	fiberForElement,
	installInstrumentation,
	isInstrumented,
	listItemKey,
	nearestComponentName,
} from './engine/fiber.js';
import { hitTest } from './engine/hit-test.js';
import { createTreeCursor } from './engine/tree-cursor.js';
import type { ResolvedContext, SourceLocation } from './engine/types.js';
import {
	createOpenGraphTool,
	readCard,
	type OpenGraphCard,
} from './diagnostics/open-graph.js';
import { guard } from './guard.js';
import { readBoxModel } from './measure/box-model.js';
import { sampleColor } from './measure/color.js';
import {
	elementsAlong,
	guideOffset,
	SNAP_DISTANCE,
	snapPosition,
	type Orientation,
} from './measure/guides.js';
import { readTokens } from './measure/tokens.js';
import type { Rect } from './measure/types.js';
import { readTypography } from './measure/typography.js';
import { createSettings } from './settings.js';
import { createStore } from './store.js';
import { activeMode, type ActiveMode } from './ui/active-mode.js';
import { createCommands } from './ui/commands.js';
import { createCommentsView } from './ui/comments-view.js';
import { createFindingsPanel } from './ui/findings-panel.js';
import { createGuidesView, nearestGuide } from './ui/guides-view.js';
import { createInspectPanel, type InspectReading } from './ui/inspect-panel.js';
import { createOverlayView } from './ui/overlay-view.js';
import { createPaletteView } from './ui/palette-view.js';
import { createPanelsView, type Panel } from './ui/panels-view.js';
import { createPillView } from './ui/pill-view.js';
import { readAnchor, type PillAnchor } from './ui/pill-position.js';
import { createRulersView } from './ui/rulers-view.js';
import { commentCursorCss, overlayCss } from './ui/styles.js';

/** How long a "switched off" message stays before it stops being useful. */
const TOAST_MS = 4000;

const HOST_ATTRIBUTE = 'data-local-toolbar';
const COMMENTING_ATTRIBUTE = 'data-local-toolbar-commenting';

/**
 * What pressing `A` runs. Open Graph is a separate action on its own shortcut,
 * so it stays out of this set even though it shares the finding store.
 */
const AUDIT_KINDS: FindingKind[] = ['a11y', 'layout', 'typography'];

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
 * One read of each instrument for a single element.
 *
 * The token index is rebuilt on every call rather than cached alongside the
 * store: a dev server rewrites stylesheets constantly, and a stale index
 * would credit or blame the wrong token by the time the panel reads again.
 * Caching it (and the flattened cascade beside it, behind a `MutationObserver`)
 * was tried and measured: 69 ms → 61 ms per reading on a 6 000-rule page, because
 * what actually costs is `readTypography` ranking every declaration against this
 * one element, not the walks the cache removes. Twelve per cent is not worth
 * holding a copy of the page's CSS that a `insertRule` can silently invalidate —
 * see `INSPECT_SETTLE_MS` for what does pay.
 */
const inspectElement = (target: Element): InspectReading => ({
	box: readBoxModel(target),
	typography: readTypography(target, readTokens(document)),
	color: sampleColor(target),
});

/**
 * How long the pointer has to sit still before the inspect panel reads again.
 *
 * A reading walks the page's whole cascade for the hovered element — measured in
 * Chromium at 61 ms on a 6 000-rule page, against 0.35 ms on the ten-rule
 * playground — so recomputing on every hover change is what would turn moving
 * the mouse with the panel open into a slideshow on any real dev server. The
 * panel therefore reads the element the pointer *settles* on, which is the one
 * being asked about; the ring itself stays live at every moment.
 */
const INSPECT_SETTLE_MS = 100;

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
	// Late-bound for the same reason, one step further removed: executing a
	// request needs the audit machinery and the fiber resolver, both defined
	// further down this function, and the transport that carries them has to
	// exist before either does.
	let requestHandlers: RequestHandlers | null = null;
	const transport = createAgentTransport(
		(ids) => commentsRef?.resolveMany(ids, Date.now()),
		(request) =>
			requestHandlers
				? executeRequest(request, requestHandlers)
				: Promise.resolve({ error: 'El overlay todavía se está iniciando.' }),
	);
	const comments = createCommentStore(createPersistence(), transport);
	commentsRef = comments;
	const session = createCommentSession();
	const cursor = createTreeCursor();
	const freeze = createEventFreeze();
	const settings = createSettings();
	const [panel, setPanel] = createSignal<Panel>('none');
	const [card, setCard] = createSignal<OpenGraphCard | null>(null);
	const [inspectReading, setInspectReading] = createSignal<InspectReading | null>(null);
	// The pending settle (see `INSPECT_SETTLE_MS`), and whether the panel on screen
	// has had its first reading — that one is taken straight away, since the press
	// that opens the panel should not open an empty one.
	let inspectTimer = 0;
	let inspectFilled = false;
	const [toast, setToast] = createSignal<string | null>(null);
	let toastTimer = 0;
	// Viewport-relative, like every rect `overlay-view.ts` already paints —
	// null outside a region-capture drag. Local rather than in `store`, the
	// same reasoning `guideOrigin` below is: nothing but this file's own
	// pointer handlers and the one view that paints it ever need to see it.
	const [regionDrag, setRegionDrag] = createSignal<CommentRect | null>(null);
	const resolverDeps = {
		fiberForElement,
		nearestComponentName,
		listItemKey,
		getSource: (fiber: Fiber) => getSource(fiber, true) as Promise<SourceLocation | null>,
		getOwnerStack: (fiber: Fiber) => getOwnerStack(fiber, true),
	};
	const resolver = createContextResolver(resolverDeps);

	// Plain variable, not a signal: only `focus` reads it, on every hover
	// change, to decide whether that change should also update what Alt is
	// comparing against. Nothing needs to react to this flag changing on its own.
	let altHeld = false;

	const focus = (element: Element | null): void => {
		store.setHovered(element);
		store.setContext(null);
		// Keeps the comparison live while Alt stays down, the same way `hovered`
		// itself tracks the pointer — without this, moving the mouse mid-hold
		// would leave the overlay measuring against wherever the cursor started.
		if (altHeld) store.setComparing(element);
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

	// ------------------------------------------------------------------ guides

	/** Below this a gesture is a click on (or beside) a guide; above it, a drag. */
	const GUIDE_DRAG_THRESHOLD = 4;

	let guideOrigin: { x: number; y: number } | null = null;
	// The guide a drag picked up, if any — null means the gesture is placing a
	// new one rather than moving one that already exists.
	let guideDrag: { id: string } | null = null;

	const resetGuideDrag = (): void => {
		guideOrigin = null;
		guideDrag = null;
	};

	/**
	 * Every on-page element with a non-zero rect, paired so an index into one
	 * array names the same element in the other — what `buildGuideReport`
	 * needs to resolve a candidate back to its source after `elementsAlong`
	 * hands it back only as an index.
	 */
	const visibleElements = (): { elements: Element[]; rects: Rect[] } => {
		const elements: Element[] = [];
		const rects: Rect[] = [];
		for (const element of pageElements(document.body, host)) {
			const rect = element.getBoundingClientRect();
			if (rect.width > 0 && rect.height > 0) {
				elements.push(element);
				rects.push(rect);
			}
		}
		return { elements, rects };
	};

	// The rects a snap can land on, or null for "walk again". Null-as-dirty rather
	// than a flag beside a kept value, since there is nothing worth keeping once
	// the answer is stale — otherwise the same lazy shape as `xrayCache` below:
	// something cheap marks it dirty, the re-walk happens on the next read.
	let snapRects: Rect[] | null = null;

	const invalidateSnapRects = (): void => {
		snapRects = null;
	};

	/**
	 * Every element's rect on the page, walked once and reused until the page
	 * moves under it.
	 *
	 * What the previous comment here claimed — "gathered once per gesture rather
	 * than on every pointermove" — and what the code did not do: this is called
	 * from `onGuidePointerMove`, so dragging a guide walked the whole DOM and read
	 * a rect per element on every single move. `snapPosition` is cheap; feeding it
	 * is not.
	 *
	 * Invalidated by the observer in `createRoot` below, and by `scroll` and
	 * `resize` next to it: these are viewport rects, so a page scrolling between
	 * two placements moves every candidate without mutating anything, and a guide
	 * that snapped to a stale one would assert an alignment that is not there.
	 */
	const guideCandidates = (): Rect[] => (snapRects ??= visibleElements().rects);

	const onGuidePointerDown = guard((event: PointerEvent) => {
		if (!store.guiding() || event.composedPath().includes(host)) return;
		event.preventDefault();
		guideOrigin = { x: event.clientX, y: event.clientY };
		const hit = nearestGuide(store.guides(), guideOrigin);
		guideDrag = hit ? { id: hit.id } : null;
	});

	const onGuidePointerMove = guard((event: PointerEvent) => {
		if (!guideDrag) return;
		const guide = store.guides().find((item) => item.id === guideDrag?.id);
		if (!guide) return;
		const coordinate = guide.orientation === 'vertical' ? event.clientX : event.clientY;
		const otherGuides = store.guides().filter((item) => item.id !== guide.id);
		store.moveGuide(guide.id, snapPosition(guide.orientation, coordinate, guideCandidates(), otherGuides));
	});

	const onGuidePointerUp = guard((event: PointerEvent) => {
		if (!store.guiding() || !guideOrigin) {
			resetGuideDrag();
			return;
		}
		const dx = event.clientX - guideOrigin.x;
		const dy = event.clientY - guideOrigin.y;
		const moved = Math.hypot(dx, dy) >= GUIDE_DRAG_THRESHOLD;

		if (guideDrag) {
			// A real drag already moved the guide live, in onGuidePointerMove. A
			// gesture that never crossed the threshold reads as a plain click on
			// that guide instead: select it rather than leave it untouched.
			//
			// `stillExists` guards a race `onGuidePointerMove` cannot hit but this
			// handler can: pointerdown grabs a guide, `Backspace` deletes it (and
			// clears its selection) while the pointer is still held, then
			// pointerup fires — `selectGuide` has no way to know the id it is
			// asked to select is already dead, so it would silently resurrect it
			// in `selectedGuideIds` for a guide that no longer exists.
			const dragId = guideDrag.id;
			const stillExists = store.guides().some((item) => item.id === dragId);
			if (!moved && stillExists) store.selectGuide(dragId, event.shiftKey);
			resetGuideDrag();
			return;
		}

		guideOrigin = null;
		// A drag that started on empty canvas and never landed on a guide places
		// nothing — that is what dragging past a threshold with no guide under
		// the pointer already means everywhere else in this file (see pill-view).
		if (moved) return;
		// Shift is free here: the only other place it means something for a
		// click is the inspector's own multi-select, and `store.guiding()`
		// already routes every click through this branch instead of that one.
		const orientation: Orientation = event.shiftKey ? 'horizontal' : 'vertical';
		const coordinate = orientation === 'vertical' ? event.clientX : event.clientY;
		const position = snapPosition(orientation, coordinate, guideCandidates(), store.guides());
		store.addGuide({ id: crypto.randomUUID(), orientation, position });
	});

	/**
	 * Drops a guide gesture the platform took away, without finishing it.
	 *
	 * Same reasoning `ui/pill-view.ts`'s own `pointercancel` handler gives for not
	 * routing through `pointerup`: a cancel is the platform interrupting the
	 * gesture — a touch turning into a scroll, a pen leaving range — not the user
	 * ending it where the pointer happens to be, so the coordinates it reports are
	 * nobody's choice. Without this, `guideDrag` survived the interruption and
	 * every later `pointermove` kept dragging a guide with no button held.
	 */
	const onGuidePointerCancel = guard(() => {
		resetGuideDrag();
	});

	/**
	 * Builds the alignment report for the first selected guide and copies it.
	 *
	 * `elementsAlong` narrows the whole page down to the elements whose own edge
	 * or centre sits on the guide's line before anything gets resolved to a React
	 * source — resolving every element on the page would be the expensive part,
	 * and almost none of them have anything to do with this guide. `SNAP_DISTANCE`
	 * is reused as that closeness cut-off: it is already "how close counts as
	 * related to a guide" everywhere else in this feature.
	 *
	 * Narrowing is not enough on its own, which is why the resolutions go through
	 * `mapInFlight`: a `Promise.all` over the survivors still opened one source-map
	 * lookup per element at once, against the six concurrent connections a browser
	 * actually grants — the same cap, and the same reason, `resolveFindings` has.
	 *
	 * The first selected guide, not every one of them: `formatGuide` reports on
	 * one guide, the same reason the Alt-comparison gap uses the first pick —
	 * there is no single answer to "which guide" once more than one is held.
	 */
	const buildGuideReport = async (): Promise<void> => {
		const selectedId = store.selectedGuideIds()[0];
		const guide = store.guides().find((item) => item.id === selectedId);
		if (!guide) return;

		const { elements, rects } = visibleElements();
		const nearby = elementsAlong(guide, rects, SNAP_DISTANCE);

		const along = await mapInFlight(nearby, async (index) => ({
			location: await resolveContext(elements[index], resolverDeps),
			offBy: guideOffset(guide, rects[index]),
		}));

		announceCopy(await copyGuide(guide, along), {
			done: 'Guía copiada con sus elementos alineados',
			empty: 'Ningún elemento se alinea con esta guía — no hay nada que copiar',
			failed: 'No se pudo copiar la guía — quedó en la consola',
		});
	};

	// ------------------------------------------------------------ region capture

	/** Below this a release is a click that changed nothing, not a capture. */
	const REGION_DRAG_THRESHOLD = 4;

	// The corner the drag started at, viewport-relative — null outside a drag.
	// Same shape as `guideOrigin` above and for the same reason: only the
	// handlers right below it ever read it.
	let regionOrigin: { x: number; y: number } | null = null;

	const regionRect = (a: { x: number; y: number }, b: { x: number; y: number }): CommentRect => ({
		x: Math.min(a.x, b.x),
		y: Math.min(a.y, b.y),
		width: Math.abs(a.x - b.x),
		height: Math.abs(a.y - b.y),
	});

	const resetRegionDrag = (): void => {
		regionOrigin = null;
		setRegionDrag(null);
	};

	// Set the moment a region gesture starts, read and cleared by `onClick`.
	// `capturingRegion` cannot do this job itself: `onRegionPointerUp` below
	// already turns it off (region capture is one-shot, unlike guiding, which
	// stays on for several drags) before the click that follows a pointerdown
	// and pointerup ever fires, so by the time `onClick` runs the store would
	// already read as if no gesture had happened at all.
	let regionClickPending = false;

	/**
	 * Abandons a region-capture gesture outright: the drag rect disappears, the
	 * mode disarms, and nothing is left pending for `onClick` to suppress.
	 *
	 * Not `resetRegionDrag` on its own — that one is also called mid-gesture
	 * by `onRegionPointerUp`, which needs `capturingRegion` and
	 * `regionClickPending` to survive it a moment longer (the one-shot disarm
	 * and the trailing click both still have to happen). A blur is different:
	 * it is the end of the gesture with nothing left to happen afterwards — no
	 * pointerup is coming, so no click is either — which is exactly why
	 * leaving `capturingRegion` armed here was the bug: unlike guiding, whose
	 * persistent mode flag has no reason to change on a blur, this one is
	 * one-shot and was left stuck on with no pointer gesture left that could
	 * ever turn it back off, and with no visual sign it was even on.
	 */
	const abandonRegionCapture = (): void => {
		resetRegionDrag();
		store.setCapturingRegion(false);
		regionClickPending = false;
	};

	/**
	 * Turns a dragged rect into the document-space one `captureRegion` expects
	 * and hands the result to the clipboard.
	 *
	 * Converted before the async round trip, not after: the extension crops
	 * against `scrollX`/`scrollY` at capture time, so reading them now is what
	 * keeps a scroll mid-request from shifting what a rect drawn against the
	 * page a moment ago actually crops.
	 */
	const captureRegionAction = async (viewportRect: CommentRect): Promise<void> => {
		const rect: CommentRect = {
			x: viewportRect.x + window.scrollX,
			y: viewportRect.y + window.scrollY,
			width: viewportRect.width,
			height: viewportRect.height,
		};
		const image = await captureRegion(rect);
		if (!image) {
			announce('Captura no disponible sin la extensión');
			return;
		}
		try {
			const blob = await (await fetch(image)).blob();
			await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
			announce('Captura copiada al portapapeles');
		} catch {
			// A browser that answers a screenshot at all but refuses an image on
			// the clipboard is rare enough not to be worth a manual-copy path of
			// its own — see actions/copy.ts's cascade for why text gets one and
			// this does not: there is nowhere useful to put a PNG by hand.
			announce('No se pudo copiar la captura');
		}
	};

	const onRegionPointerDown = guard((event: PointerEvent) => {
		if (!store.capturingRegion() || event.composedPath().includes(host)) return;
		event.preventDefault();
		regionOrigin = { x: event.clientX, y: event.clientY };
		setRegionDrag(regionRect(regionOrigin, regionOrigin));
		regionClickPending = true;
	});

	const onRegionPointerMove = guard((event: PointerEvent) => {
		if (!regionOrigin) return;
		setRegionDrag(regionRect(regionOrigin, { x: event.clientX, y: event.clientY }));
	});

	const onRegionPointerUp = guard((event: PointerEvent) => {
		if (!regionOrigin) return;
		const rect = regionRect(regionOrigin, { x: event.clientX, y: event.clientY });
		resetRegionDrag();
		// One-shot: `S` arms the very next drag, not a mode that stays on for
		// several in a row like guiding does — the natural way to change your
		// mind about a screenshot is to just not drag very far, not to press a
		// key to cancel first.
		store.setCapturingRegion(false);
		if (rect.width < REGION_DRAG_THRESHOLD || rect.height < REGION_DRAG_THRESHOLD) return;
		void captureRegionAction(rect);
	});

	/**
	 * Abandons a capture the platform interrupted, rather than completing it.
	 *
	 * `abandonRegionCapture`, not the pointerup path: a cancel reports coordinates
	 * nobody chose (see `onGuidePointerCancel`, and `pill-view.ts` before it), so
	 * copying whatever rect they describe would be worse than copying nothing. It
	 * is the same shape as the `blur` case — no pointerup and therefore no click
	 * is coming, so nothing may be left pending for `onClick`.
	 */
	const onRegionPointerCancel = guard(() => {
		abandonRegionCapture();
	});

	// -------------------------------------------------------------------- x-ray

	// The elements x-ray is currently showing, or empty while it is off. Kept
	// in sync with `store.xray()` and the mutation observer below, so every
	// code path that can turn x-ray off — Escape, hiding, disabling, not just
	// the `X` key itself — drops the reference (and the observer) the same way.
	let xrayCache: Element[] = [];
	// Set by the mutation observer below, read and cleared by `xrayRects` on
	// the next paint. The walk never happens inside the observer callback
	// itself — a page whose components remount on every HMR update would fire
	// that callback hundreds of times a second, and re-walking the whole tree
	// on each one is exactly the per-frame cost this design avoids elsewhere.
	let xrayDirty = false;

	/**
	 * Caps how many elements x-ray will ever hold at once.
	 *
	 * The two costs `xrayRects`/`drawXray` pay per cached element, every
	 * scheduled paint (scroll included, since `paint()` reschedules on every
	 * `scroll` event): one `getBoundingClientRect` read and two `strokeRect`
	 * calls. At 5,000 elements that is 5,000 rect reads and 10,000 canvas
	 * strokes — comfortably inside a 16ms frame on ordinary hardware, and well
	 * above what a typical page's connected, non-zero-size element count looks
	 * like. Tens of thousands of nodes is exactly the scale where an uncapped
	 * walk turns scrolling with x-ray on into a stall, which is the failure
	 * this cap exists to rule out rather than merely soften.
	 */
	const XRAY_ELEMENT_CAP = 5000;

	// `document`, not `document.body`: pinned by a test that spies on
	// `document.querySelectorAll` specifically, and changing the root here
	// would only trade one behaviorally-equivalent scope for another anyway.
	const xrayElements = (): Element[] => pageElements(document, host);

	// What the last walk found, and whether the toast has already said the page is
	// over the cap. Separate from the walk because the walk can happen inside the
	// rAF paint and the announcement must not — see `announceXrayCap`.
	let xrayTotal = 0;
	let xrayAnnounced = false;

	/** Re-walks the tree into `xrayCache`, in document order, capped at `XRAY_ELEMENT_CAP`. */
	const refreshXrayCache = (): void => {
		const found = xrayElements();
		xrayDirty = false;
		xrayTotal = found.length;
		xrayCache = found.length > XRAY_ELEMENT_CAP ? found.slice(0, XRAY_ELEMENT_CAP) : found;
	};

	/**
	 * Says x-ray is showing a subset — through the same toast every other mode
	 * change here uses, because silently drawing a subset would make x-ray lie
	 * about the page's structure exactly when the page is complex enough that the
	 * truth matters most.
	 *
	 * Not called from `refreshXrayCache` any more: that runs from `xrayRects`,
	 * inside the rAF paint, every time the observer has flagged the tree dirty. A
	 * toast written from there writes a signal mid-frame and re-arms its own 4s
	 * timer on every HMR batch, so on a page that keeps remounting the message
	 * could never expire. `xrayAnnounced` is the other half: said once for as long
	 * as the page stays over the cap, rather than once per walk. The count in the
	 * message is therefore the count when it was said, which is what a toast is.
	 */
	const announceXrayCap = (): void => {
		if (xrayTotal <= XRAY_ELEMENT_CAP) {
			xrayAnnounced = false;
			return;
		}
		if (xrayAnnounced) return;
		xrayAnnounced = true;
		announce(`X-ray: mostrando ${XRAY_ELEMENT_CAP} de ${xrayTotal} elementos`);
	};

	const xrayRects = (): Rect[] => {
		if (xrayDirty) {
			refreshXrayCache();
			// A microtask, so the toast lands after this frame instead of inside it.
			queueMicrotask(announceXrayCap);
		}
		return xrayCache
			.filter((element) => element.isConnected)
			.map((element) => element.getBoundingClientRect())
			.filter((rect) => rect.width > 0 && rect.height > 0);
	};

	const a11y = createA11yTool({ loadAxe, excludeHost: host });
	const layout = createLayoutTool({
		excludeHost: host,
		onSuppressed: (reason) => findings.markUnavailable('layout', reason),
	});
	const typography = createTypographyTool({ excludeHost: host });

	/**
	 * Runs the audit and resolves every finding to a component and a file.
	 *
	 * Resolution is what makes the result worth more than what axe alone
	 * produces: axe reports the markup, we report where it was written.
	 *
	 * Each kind is cleared immediately before its tool runs, the way
	 * `inspectOpenGraph` already does. `merge` unions by id and never removes, and
	 * it bails early on an empty batch, so without this a finding the agent had
	 * just fixed survived every later scan — with an HMR patch keeping the store
	 * alive, a five-finding page whose three worst were fixed still reported five,
	 * and the three fixed ones still carried a `file:line` resolved against an
	 * element that is no longer in the document. Cleared per kind and not once up
	 * front, so a tool that throws (axe, over a slow CDN) does not take the other
	 * two tools' results with it.
	 */
	const runAudit = async (): Promise<Finding[]> => {
		try {
			// Cleared before the attempt, not only set on failure: a tool that
			// failed once and now succeeds must not keep telling the panel it
			// "never ran" for the rest of the session.
			findings.clearUnavailable('a11y');
			findings.clearKind('a11y');
			await a11y.start((batch) => findings.merge(batch));
		} catch (error) {
			// Axe failing to load says nothing about layout or typography, which
			// read the DOM directly and have nothing to load in the first place —
			// so unlike this catch, it does not return.
			const reason = error instanceof Error ? error.message : String(error);
			findings.markUnavailable('a11y', `no pudo correr — ${reason}`);
			console.info(`[local-toolbar] accessibility audit unavailable — ${reason}`);
		}
		// Same reason as the a11y clear above: the note the layout tool leaves
		// describes this page as it is now, and a page whose CSS changed between
		// scans must not keep the previous one. Typography was missing from this
		// list altogether.
		findings.clearUnavailable('layout');
		findings.clearUnavailable('typography');
		findings.clearKind('layout');
		await layout.start((batch) => findings.merge(batch));
		findings.clearKind('typography');
		await typography.start((batch) => findings.merge(batch));
		// resolveContext, not the hover resolver: a batch has no stale entries to
		// discard, and the hover resolver's generation counter would cancel every
		// resolution but the last.
		await resolveFindings(
			findings.findings(),
			(element) => resolveContext(element, resolverDeps),
			(id, context) => findings.attachContext(id, context),
		);
		const matched = findings.findings().filter((finding) => AUDIT_KINDS.includes(finding.kind));
		console.info(
			`[local-toolbar] audit: ${matched.length} issue${matched.length === 1 ? '' : 's'}` +
				`${matched.length > 0 ? ' — press ⌘⇧C to copy them with their source locations' : ''}`,
		);
		return matched;
	};

	/**
	 * What a human pressing `A` (or running "Audit" from the palette) triggers:
	 * `runAudit` plus the panel that shows what it found. Kept separate from
	 * `runAudit` itself, which `requestHandlers.runAudit` below also calls for
	 * the agent daemon — an unattended request has no one to show a panel to.
	 *
	 * `activeKind` is reset to "every audited kind" on every run rather than
	 * left as whatever it was: `inspectOpenGraph` sets it to `'open-graph'`
	 * while its own panel is open, and a stale value here would make this
	 * panel look at open-graph findings — or nothing at all — instead of what
	 * the audit just produced.
	 */
	const showAudit = async (): Promise<void> => {
		await runAudit();
		findings.setActiveKind(null);
		setPanel('findings');
	};

	/**
	 * What the audit panel shows, and therefore what copying the audit copies.
	 *
	 * `activeKind` is null on the "Todos" tab, which `visible()` alone would also
	 * let through any lingering Open Graph findings from an earlier `O` — the audit
	 * only ever means its own three kinds. ⌘⇧C and the palette's copy row used
	 * `findings.visible()` raw while the panel filtered, so the clipboard and the
	 * list on screen disagreed about what "the findings" are.
	 */
	const auditFindings = (): Finding[] => {
		const visible = findings.visible();
		return findings.activeKind() === null
			? visible.filter((finding) => AUDIT_KINDS.includes(finding.kind))
			: visible;
	};

	/** `findings.countFor` scoped to what `A` runs — null sums every audited kind, for the "Todos" tab. */
	const auditCountFor = (kind: FindingKind | null): number =>
		kind === null
			? AUDIT_KINDS.reduce((total, item) => total + findings.countFor(item), 0)
			: findings.countFor(kind);

	/**
	 * What clicking a finding does: shows exactly which element it is about —
	 * the same highlight and label a hover already gives — and jumps straight
	 * to its source when one resolved, the same thing a plain click already
	 * does for whatever is hovered on the page.
	 *
	 * A list has no hover of its own to preview with first, the way the page
	 * does, so the two steps a normal pick takes (hover to preview, click to
	 * commit) collapse into the one gesture a row actually offers. The context
	 * is the finding's own already-resolved one, not a fresh `focus()` call —
	 * re-resolving would just ask bippy the same question the audit already
	 * answered.
	 */
	const onFindingSelect = (finding: Finding): void => {
		const target = finding.element;
		if (target?.isConnected) {
			store.setHovered(target);
			store.setContext(finding.context);
			// Optional call, not a hard dependency: jsdom has no implementation, and
			// every real browser this ships to does.
			target.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
		}
		if (finding.context?.source) void openInEditor(finding.context.source);
	};

	/** The fields of a `ResolvedContext` that survive to the agent — never `element` or `stack`. */
	const toLocationParts = (context: ResolvedContext): LocationParts => ({
		preview: context.preview,
		componentName: context.componentName,
		source: context.source,
		listItemKey: context.listItemKey,
	});

	/**
	 * What a `Finding` becomes on the wire to the agent daemon.
	 *
	 * `element` and `context.element` are live DOM nodes — `JSON.stringify` drops
	 * them silently rather than erroring, so forwarding a `Finding` whole would
	 * leave the agent an empty object where the element used to be. `data` and
	 * `magnitude` are dropped for a different reason: they exist for the panel's
	 * own sorting and tool-specific rendering, and an agent that already has
	 * `kind`, `title`, `detail` and a location has nothing left to do with them.
	 */
	const toAgentFinding = (finding: Finding) => ({
		id: finding.id,
		kind: finding.kind,
		title: finding.title,
		detail: finding.detail,
		severity: finding.severity,
		location: finding.context
			? toLocationParts(finding.context)
			: ({ preview: finding.preview, componentName: null, source: null, listItemKey: null } satisfies LocationParts),
	});

	requestHandlers = {
		runAudit: async () => (await runAudit()).map(toAgentFinding),
		resolveLocation: (element) => resolveContext(element, resolverDeps).then(toLocationParts),
	};

	/**
	 * Turns a draft into a stored comment.
	 *
	 * The screenshot is captured before the record is written and awaited, rather
	 * than attached later: a capture taken after the panel closed would show the
	 * page in a different state than the one being commented on. When no channel
	 * can produce one it stays null, and the `file:line` carries the comment.
	 */
	const submitComment = async (body: string, attachments: Attachment[]): Promise<void> => {
		const draft = session.draft();
		if (!draft) return;
		const screenshot = await captureElement(documentRect(draft.element));
		const comment = createComment({
			body,
			element: draft.element,
			context: store.context(),
			screenshot,
			attachments,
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

	/**
	 * Picks a colour and copies it — with the contrast it would have against
	 * whatever is currently hovered, when there is one to check against.
	 *
	 * `EyeDropper` reports no coordinates, only the sample, so a pick has no
	 * element of its own to compute a WCAG ratio for — the hovered element is
	 * the one real reference point available, the same live state `T` already
	 * reads through `sampleColor`. Without it a pick is just a hex string on
	 * the clipboard; with it, it is one an agent can reason about the same way
	 * the inspect panel already does — the enriched line is deliberately the
	 * same shape `formatMeasurement`'s own `color — fg sobre bg (ratio:1)` line
	 * uses, so an agent that already parses one recognises the other.
	 */
	const pickColorAction = async (): Promise<void> => {
		const value = await pickColor('hex');
		if (!value) return;
		const hovered = store.hovered();
		const background = hovered?.isConnected ? sampleColor(hovered).background : null;
		const ratio = background ? Math.round(contrastRatio(value, background) * 100) / 100 : null;
		const text = background && ratio !== null ? `color — ${value} sobre ${background} (${ratio}:1)` : value;
		announceCopy(await copyText(text), {
			done: `Color copiado — ${value}`,
			failed: `No se pudo copiar ${value} — quedó en la consola`,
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
		// `setActive(false)` already clears the store's own guide state; this is
		// only the in-flight gesture tracked outside it, in case standing down
		// happens mid-drag.
		resetGuideDrag();
		// Same reasoning, for the same kind of gesture: `setActive(false)` already
		// turns `capturingRegion` off, but a drag already in flight needs its own
		// local state — and any pending click suppression — cleared too.
		abandonRegionCapture();
	};

	interface CopyMessages {
		/** Said when the text reached the clipboard, by either path. */
		done: string;
		/** Said when every clipboard path refused; `copy.ts` has already logged the text. */
		failed: string;
		/** Said when there was nothing to copy. Falls back to `failed` for a caller that cannot produce it. */
		empty?: string;
	}

	/**
	 * Says what a copy actually did, in one place.
	 *
	 * Two actions were each getting this wrong in their own direction, which is
	 * what makes it worth one helper rather than two fixes: `pickColorAction`
	 * announced `Color copiado` whether or not the clipboard took it, and
	 * `buildGuideReport` announced nothing at all when the guide had nothing
	 * aligned to it — the user pressed copy, nothing happened, and nothing said so.
	 * An action that reports a success it did not achieve is the same defect as an
	 * auditor that reports a problem that is not there.
	 */
	const announceCopy = (outcome: CopyOutcome, messages: CopyMessages): void => {
		if (outcome === 'empty') announce(messages.empty ?? messages.failed);
		else if (outcome === 'manual') announce(messages.failed);
		else announce(messages.done);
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

	/**
	 * The five actions bound to more than one control surface.
	 *
	 * A keyboard shortcut, the pill's primary button and a palette row all have
	 * to agree on what "toggle the inspector" (or freeze, or measuring, or
	 * comments, or copy the context) means. Each used to carry its own copy of
	 * the logic, and that is exactly how Task 7's `typing()` guard ended up on
	 * some copies and not others — three places to keep in sync by hand, and
	 * nothing enforcing it. One implementation, called from all three, makes
	 * that drift structurally impossible instead of merely reviewed-for.
	 *
	 * The "turn off" branches called from `onPrimary` below rely on `mode()`'s
	 * priority order to know their state going in — e.g. `mode() === 'inspecting'`
	 * only holds when the inspector is on and nothing frozen it — so re-running
	 * the full toggle (rather than a bespoke turn-off) is safe: the redundant
	 * `resolver.cancel()` / `freeze.release()` calls it makes are no-ops when
	 * there is nothing to cancel or release.
	 */
	const actions = {
		toggleInspector: (): void => {
			const next = !store.active();
			store.setActive(next);
			if (!next) {
				resolver.cancel();
				freeze.release();
			}
		},
		toggleFreeze: (): void => {
			const next = !store.frozen();
			store.setFrozen(next);
			if (next) freeze.engage();
			else freeze.release();
		},
		/**
		 * What both `T` and its palette row run.
		 *
		 * Toggles exactly like `O` does for open-graph: a second press is the
		 * obvious way to close it, and a shortcut that only opens is a papercut
		 * hit on every single use.
		 *
		 * Opens the panel; it does not fill it. The reading is written by the effect
		 * that keeps it on whatever is hovered (see `createRoot` below), so opening
		 * and moving the pointer go through one path instead of two that can
		 * disagree — and so `readTokens` runs once per hover rather than twice on
		 * the press that opens the panel.
		 */
		toggleInspect: (): void => {
			if (panel() === 'inspect') {
				setPanel('none');
				return;
			}
			// Nothing to inspect without a target — silently does nothing rather
			// than opening a panel with no numbers in it.
			if (!store.hovered()) return;
			setPanel('inspect');
		},
		toggleMeasure: (): void => {
			store.setMeasuring(!store.measuring());
		},
		toggleRulers: (): void => {
			store.setRulers(!store.rulers());
		},
		toggleXray: (): void => {
			store.setXray(!store.xray());
		},
		/**
		 * Both mode toggles also clear the *other* mode's in-flight gesture.
		 *
		 * The store makes the two exclusive (see `setGuiding` there), but a gesture
		 * already under way keeps state the store cannot see — `guideOrigin` and
		 * `guideDrag` here, `regionOrigin` and `regionClickPending` over in
		 * `abandonRegionCapture`. Arming one mode while the other has a pointer down
		 * would otherwise leave that half live: a `guideDrag` nothing turns off
		 * keeps moving a guide on every later pointermove.
		 */
		toggleGuiding: (): void => {
			const next = !store.guiding();
			store.setGuiding(next);
			if (next) abandonRegionCapture();
			else resetGuideDrag();
		},
		clearGuides: (): void => {
			store.removeGuides(store.selectedGuideIds());
		},
		/** Mirror of `toggleGuiding` above, including why it touches the other mode. */
		toggleCaptureRegion: (): void => {
			const next = !store.capturingRegion();
			store.setCapturingRegion(next);
			if (next) resetGuideDrag();
			else abandonRegionCapture();
		},
		toggleComments: (): void => {
			if (session.mode() === 'off') {
				if (settings.hidden()) settings.setHidden(false);
				session.point();
			} else {
				session.off();
				store.setHovered(null);
				store.setContext(null);
			}
		},
		copyContext: (): void => {
			const context = store.context();
			const picked = store.selection();
			void copyContexts(picked.length > 0 ? picked : context ? [context] : []);
		},
	};

	const commands = createCommands({
		toggleInspector: actions.toggleInspector,
		inspectorActive: store.active,
		toggleFreeze: actions.toggleFreeze,
		toggleInspectPanel: actions.toggleInspect,
		toggleMeasure: actions.toggleMeasure,
		measuring: store.measuring,
		toggleRulers: actions.toggleRulers,
		toggleXray: actions.toggleXray,
		toggleGuiding: actions.toggleGuiding,
		copyGuide: () => void buildGuideReport(),
		clearGuides: actions.clearGuides,
		selectedGuideCount: () => store.selectedGuideIds().length,
		pickColor: () => void pickColorAction(),
		// Checked once per render rather than cached at module load: a stub some
		// other test in the same run installed on `window` should not leak into
		// this one, and the real value never changes within a single page load.
		colorPickerAvailable: () => Boolean((window as { EyeDropper?: unknown }).EyeDropper),
		toggleCaptureRegion: actions.toggleCaptureRegion,
		toggleComments: actions.toggleComments,
		openCommentCount: () => comments.visible().length,
		runAudit: () => void showAudit(),
		// Filtered to AUDIT_KINDS, not findings().length: the palette badge and
		// the "Copiar los hallazgos" enablement are both about what `A` runs, and
		// the store also carries Open Graph findings — counting everything made
		// an Open Graph scan light up the Audit badge.
		findingCount: () =>
			findings.findings().filter((finding) => AUDIT_KINDS.includes(finding.kind)).length,
		inspectOpenGraph: () => void inspectOpenGraph(),
		openInEditor: () => {
			const source = store.context()?.source;
			if (source) void openInEditor(source);
		},
		hasSource: () => Boolean(store.context()?.source),
		copyContext: actions.copyContext,
		hasContext: () => store.selection().length > 0 || store.context() !== null,
		copyFindings: () => void copyFindings(auditFindings()),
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
			measuring: store.measuring(),
			guiding: store.guiding(),
		});

	/**
	 * One predictable rule: get me out of whatever I am in, or start commenting.
	 *
	 * Anything else — a button that means a different thing per mode — would make
	 * the only always-visible control the least predictable one.
	 */
	const onPrimary = (): void => {
		// Disabled means the pill should not respond at all — CSS already hides
		// it via `data-lt-hidden`, but a test (or a click that lands mid-transition
		// in a real browser) can still reach this handler directly.
		if (!settings.available()) return;
		switch (mode()) {
			case 'commenting':
				actions.toggleComments();
				return;
			case 'freeze':
				actions.toggleFreeze();
				return;
			case 'guiding':
				actions.toggleGuiding();
				return;
			case 'selecting':
				store.clearSelection();
				return;
			case 'measuring':
				actions.toggleMeasure();
				return;
			case 'inspecting':
				actions.toggleInspector();
				return;
			case 'open-graph':
				setPanel('none');
				return;
			default:
				actions.toggleComments();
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
			actions.toggleComments();
			return;
		}

		// While the comment flow owns the page, the inspector's keys are not live.
		if (session.capturing()) return;

		if (event.altKey && event.key.toLowerCase() === toggleKey) {
			event.preventDefault();
			actions.toggleInspector();
			return;
		}

		// ⌘C / ⌘⇧C above the `store.active()` gate below: copying a selection or
		// the last audit's findings has nothing to do with whether the inspector
		// happens to be on right now — an audit run from the palette, with the
		// inspector never touched, still has findings worth copying.
		//
		// But only when we actually have something to hand over. ⌘C is the host
		// page's shortcut first: taking it while the user is copying their own
		// selected text, or typing in their own field, replaces what they meant
		// to copy with nothing. Having something to give is what earns the key.
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c' && !typing(event)) {
			if (event.shiftKey) {
				const copying = auditFindings();
				if (copying.length === 0) return;
				event.preventDefault();
				void copyFindings(copying);
				return;
			}
			if (store.selection().length === 0 && store.context() === null) return;
			event.preventDefault();
			actions.copyContext();
			return;
		}

		// Guards against both at once: nothing below is a shortcut that should
		// fire while the caret is in the palette's search box (or the host app's
		// own field) — `a`, `f` and the arrows all double as ordinary characters
		// or as the palette's own row navigation, and letting the inspector claim
		// them first swallowed the keystroke before either place saw it.
		if (!store.active() || typing(event)) return;
		// Every binding below is a bare key, so a held modifier normally means the
		// combination belongs to the browser or to the host app. Without this the
		// switch read ⌘R as `r` and toggled the rulers instead of reloading the dev
		// server, and ⌘S armed a region capture instead of saving — eight keys
		// including the two a developer presses most.
		if (event.metaKey || event.ctrlKey) return;
		// Alt is the one exception, and only for the arrows. The accelerators this
		// guard exists to protect are ⌘-based on macOS, so Alt+arrow is nobody
		// else's binding — while `Alt (sostenido)` is part of this tool's own
		// vocabulary, showing the distance between the selection and the hover, so
		// holding Alt to watch distances while arrowing up the tree is a real
		// workflow. A *letter* with Alt is the opposite bet: far more likely to be a
		// host app's own shortcut than a deliberate press here, so it stays guarded.
		if (event.altKey && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;

		switch (event.key) {
			case 'Escape': {
				// Not the bare `store.setActive(false)` this used to be: that clears
				// `capturingRegion` through the store's own cascade but stops there,
				// leaving a region-capture drag mid-gesture exactly as a completed
				// one would — drag rect still painted, `regionClickPending` still
				// set to swallow the next click — because both live outside the
				// store (see `abandonRegionCapture`'s own comment). `standDown`
				// already exists to close every one of these loose ends at once.
				standDown();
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
				void showAudit();
				return;
			}
			case 'f':
			case 'F': {
				event.preventDefault();
				actions.toggleFreeze();
				return;
			}
			case 'm':
			case 'M': {
				event.preventDefault();
				actions.toggleMeasure();
				return;
			}
			case 'g':
			case 'G': {
				event.preventDefault();
				actions.toggleGuiding();
				return;
			}
			case 'r':
			case 'R': {
				event.preventDefault();
				actions.toggleRulers();
				return;
			}
			case 'x':
			case 'X': {
				event.preventDefault();
				actions.toggleXray();
				return;
			}
			case 's':
			case 'S': {
				event.preventDefault();
				actions.toggleCaptureRegion();
				return;
			}
			case 'p':
			case 'P': {
				// Down here rather than beside `O` above the gate: the native picker
				// takes over the whole browser, so a bare `p` on a page whose
				// inspector was never turned on opened a full-screen EyeDropper with
				// nothing on screen to explain where it came from — and the overlay is
				// injected into every page, not only the one being inspected. `O` can
				// stay up there because what it opens is a panel of ours, which is its
				// own explanation.
				event.preventDefault();
				void pickColorAction();
				return;
			}
			case 'Backspace': {
				// Silently does nothing with an empty selection, same as `T` with
				// nothing hovered — a shortcut with no target is not an error.
				if (store.selectedGuideIds().length === 0) return;
				event.preventDefault();
				actions.clearGuides();
				return;
			}
			case 't':
			case 'T': {
				event.preventDefault();
				actions.toggleInspect();
				return;
			}
			default:
				break;
		}
	});

	const onClick = guard((event: MouseEvent) => {
		// A click on our own chrome retargets to the host element, so it would
		// otherwise read as a click on the page underneath it.
		if (event.composedPath().includes(host)) return;

		// The guide and region pointer handlers already consumed this gesture, so
		// the click that necessarily follows a press-release must not reach the
		// page — a bare `return` left it to travel on, and placing a guide over an
		// `<a href>` navigated away and took every guide with it (the `setActive`
		// cascade clears them). `preventDefault()` on pointerdown does not suppress
		// the click, which is the whole reason `regionClickPending` exists.
		//
		// The flag is cleared before either mode is consulted rather than inside
		// its own branch: `capturingRegion` is already off again by the time this
		// click fires (see `regionClickPending`'s own comment), so a guiding check
		// that ran first would leave the flag set to swallow a later, unrelated
		// click.
		if (store.guiding() || regionClickPending) {
			regionClickPending = false;
			event.preventDefault();
			event.stopPropagation();
			return;
		}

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

	/**
	 * Alt held shows the distance from the selection to the hover; released
	 * clears it. A separate pair of listeners rather than folding into
	 * `onKeyDown`: that handler only ever sees `keydown`, and Alt needs the
	 * matching `keyup` to know when to let go.
	 */
	const onAltKeyDown = guard((event: KeyboardEvent) => {
		if (event.key !== 'Alt' || altHeld) return;
		altHeld = true;
		store.setComparing(store.hovered());
	});

	const clearComparing = guard(() => {
		altHeld = false;
		store.setComparing(null);
	});

	const onAltKeyUp = guard((event: KeyboardEvent) => {
		if (event.key !== 'Alt') return;
		clearComparing();
	});

	document.addEventListener('pointermove', onPointerMove, { passive: true });
	document.addEventListener('keydown', onKeyDown, { capture: true });
	document.addEventListener('keydown', onAltKeyDown);
	document.addEventListener('keyup', onAltKeyUp);
	// A keyup that happens while the window is unfocused never arrives — Alt-tab
	// away, or a devtools panel stealing focus, while the key is still down —
	// and without this the overlay is stuck showing a distance forever.
	window.addEventListener('blur', clearComparing);
	document.addEventListener('click', onClick, { capture: true });
	// Capture, like `onClick` above: the two halves of one gesture have to run on
	// the same phase. Bubble-phase listeners here meant a host app that calls
	// `stopPropagation()` on pointerup — drag-and-drop libraries, modal overlays,
	// canvas editors all do — never let `onRegionPointerUp` run, leaving the drag
	// rect painted, the mode armed and a click pending with no gesture left that
	// could clear any of it.
	document.addEventListener('pointerdown', onGuidePointerDown, { capture: true });
	document.addEventListener('pointermove', onGuidePointerMove, { capture: true });
	document.addEventListener('pointerup', onGuidePointerUp, { capture: true });
	document.addEventListener('pointercancel', onGuidePointerCancel, { capture: true });
	// Same reasoning as `clearComparing`'s: a drag interrupted by losing window
	// focus otherwise never sees the `pointerup` that would end it.
	window.addEventListener('blur', resetGuideDrag);
	document.addEventListener('pointerdown', onRegionPointerDown, { capture: true });
	document.addEventListener('pointermove', onRegionPointerMove, { capture: true });
	document.addEventListener('pointerup', onRegionPointerUp, { capture: true });
	document.addEventListener('pointercancel', onRegionPointerCancel, { capture: true });
	// Unlike the guide drag's own blur listener, this cannot be `resetRegionDrag`
	// alone: a capture drag interrupted by losing window focus never sees the
	// `pointerup` that would otherwise disarm `capturingRegion` and clear
	// `regionClickPending` — see `abandonRegionCapture`'s own comment.
	window.addEventListener('blur', abandonRegionCapture);

	let disposeView = () => {};
	createRoot((dispose) => {
		createOverlayView(store, shadow, {
			onCopy: () => void copyContexts(store.selection()),
			onClear: () => store.clearSelection(),
			xrayRects,
			regionDrag,
		});
		// After the overlay view: a guide is meant to sit visually on top of the
		// box model bands and highlight ring it draws, not under them.
		createGuidesView({ guides: store.guides, selectedGuideIds: store.selectedGuideIds }, shadow);
		// After guides too: a full-length guide line would otherwise cut across
		// the ruler's own edge band and the numbers on it.
		createRulersView({ rulers: store.rulers }, shadow);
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
		// Before `createInspectPanel`, so on the press that opens the panel this
		// effect has already written the reading the panel's own effect renders.
		//
		// The panel follows the hover because the ring does. The reading used to be
		// written only by `T` while `onPointerMove` kept moving the highlight and
		// the label: hover an `<h1>`, press T, move to a button, and the ring named
		// the button while the panel still showed the h1's box model, typography and
		// contrast — with nothing on screen saying it was a snapshot. `README.md`
		// documents T as the element "en hover", and `F` already exists for holding
		// a reading still, so following is both the documented behaviour and the one
		// that leaves the two agreeing. It also covers `onFindingSelect`, which sets
		// the hover without going near this reading.
		//
		// Every reading but the first waits for the pointer to settle — see
		// `INSPECT_SETTLE_MS` for the measurement that costs. The `isConnected` check
		// runs again inside the timeout because the element can unmount during it,
		// and a detached element measures as a box of zeroes.
		createEffect(() => {
			const open = panel() === 'inspect';
			const hovered = store.hovered();
			window.clearTimeout(inspectTimer);
			if (!open) {
				inspectFilled = false;
				return;
			}
			if (!hovered?.isConnected) return;
			const read = (): void => {
				if (hovered.isConnected) setInspectReading(inspectElement(hovered));
			};
			if (!inspectFilled) {
				inspectFilled = true;
				read();
				return;
			}
			inspectTimer = window.setTimeout(read, INSPECT_SETTLE_MS);
		});
		createInspectPanel(
			{
				panel,
				close: () => setPanel('none'),
				reading: inspectReading,
			},
			shadow,
		);
		createFindingsPanel(
			{
				panel,
				close: () => setPanel('none'),
				findings: auditFindings,
				activeKind: findings.activeKind,
				setActiveKind: findings.setActiveKind,
				countFor: auditCountFor,
				unavailable: findings.unavailable,
				onSelect: onFindingSelect,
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
				onMenu: () => {
					// Same reasoning as `onPrimary`: CSS already hides the button, this
					// is the belt to its suspenders.
					if (!settings.available()) return;
					setPanel(panel() === 'palette' ? 'none' : 'palette');
				},
				onAnchorChange: markBottomAnchor,
			},
			shadow,
		);
		createEffect(() => {
			// Disabled draws nothing, same as hidden — both reuse the `[hidden]`-style
			// rule that keeps the toast exempt, since `disableFor` announces through
			// it on its way out. Without folding availability in here, "Deshabilitar
			// en esta sesión" only turned off the keyboard: the pill stayed on
			// screen, fully clickable, still swallowing the host page's clicks.
			if (settings.hidden() || !settings.available()) host.setAttribute('data-lt-hidden', '');
			else host.removeAttribute('data-lt-hidden');
		});
		// Keeps the snap candidates fresh, and only while guiding is on: nothing
		// else reads them, so there is nothing to watch for outside that mode. Same
		// shape as the x-ray observer below — the callback only invalidates, the
		// re-walk happens on the next read — rather than a third convention. The two
		// window listeners join it because a rect is viewport-relative: scrolling or
		// resizing moves every candidate without mutating a thing.
		createEffect(() => {
			if (!store.guiding()) {
				invalidateSnapRects();
				return;
			}
			const observer = new MutationObserver(invalidateSnapRects);
			observer.observe(document, { childList: true, subtree: true, attributes: true });
			window.addEventListener('scroll', invalidateSnapRects, { passive: true });
			window.addEventListener('resize', invalidateSnapRects);
			onCleanup(() => {
				observer.disconnect();
				window.removeEventListener('scroll', invalidateSnapRects);
				window.removeEventListener('resize', invalidateSnapRects);
				invalidateSnapRects();
			});
		});
		// The one place `xrayCache` is (re)built from a real walk, and the only
		// place the mutation observer that keeps it fresh gets created. Runs once
		// per flip of `store.xray()` — never on a hover or scroll — so every way
		// that boolean can end up false (the `X` key, but just as much
		// `setActive(false)`'s whole cascade) tears the observer down the same
		// way, instead of each caller having to remember to.
		createEffect(() => {
			if (!store.xray()) {
				xrayCache = [];
				xrayDirty = false;
				xrayTotal = 0;
				xrayAnnounced = false;
				return;
			}
			refreshXrayCache();
			// Straight through, not via a microtask like the dirty re-walk in
			// `xrayRects`: this is a keystroke, not a paint, and the toast belongs to
			// the press that turned x-ray on.
			announceXrayCap();
			// A dev server's HMR remounts components constantly — without this,
			// the cache only ever shrinks (`.isConnected` filters out what's
			// gone) and never sees what got added, so x-ray quietly goes stale
			// the moment anything new renders. The callback only flips a flag;
			// see `xrayRects` for where the actual re-walk happens.
			const observer = new MutationObserver(() => {
				xrayDirty = true;
			});
			observer.observe(document, { childList: true, subtree: true });
			// Runs before the next toggle-on's run of this same effect, and on
			// unmount — Solid's usual guarantee for a cleanup registered inside
			// an effect. Either way, the observer never outlives the overlay.
			onCleanup(() => observer.disconnect());
		});
		createCommentsView(comments, session, shadow, {
			onSubmit: (body, attachments) => void submitComment(body, attachments),
			onSaveEdit: (id, body, attachments) =>
				comments.edit(id, body, Date.now(), attachments),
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
		window.clearTimeout(inspectTimer);
		anchorWatcher.stop();
		transport.stop();
		document.removeEventListener('pointermove', onPointerMove);
		document.removeEventListener('keydown', onKeyDown, { capture: true });
		document.removeEventListener('keydown', onAltKeyDown);
		document.removeEventListener('keyup', onAltKeyUp);
		window.removeEventListener('blur', clearComparing);
		document.removeEventListener('click', onClick, { capture: true });
		document.removeEventListener('pointerdown', onGuidePointerDown, { capture: true });
		document.removeEventListener('pointermove', onGuidePointerMove, { capture: true });
		document.removeEventListener('pointerup', onGuidePointerUp, { capture: true });
		document.removeEventListener('pointercancel', onGuidePointerCancel, { capture: true });
		window.removeEventListener('blur', resetGuideDrag);
		document.removeEventListener('pointerdown', onRegionPointerDown, { capture: true });
		document.removeEventListener('pointermove', onRegionPointerMove, { capture: true });
		document.removeEventListener('pointerup', onRegionPointerUp, { capture: true });
		document.removeEventListener('pointercancel', onRegionPointerCancel, { capture: true });
		window.removeEventListener('blur', abandonRegionCapture);
		resolver.cancel();
		freeze.release();
		setCommenting(false);
		disposeView();
		cursorSheet.remove();
		host.remove();
	};
};
