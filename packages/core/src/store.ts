import { createSignal } from 'solid-js';
import type { ResolvedContext } from './engine/types.js';
import type { Guide } from './measure/guides.js';

/** Identity for dedupe: two contexts are the same pick if they share an element. */
const contextKey = (context: ResolvedContext): string =>
	`${context.source?.fileName ?? '?'}:${context.source?.lineNumber ?? '?'}:${context.preview}`;

export const createStore = () => {
	const [active, setActiveSignal] = createSignal(false);
	const [hovered, setHovered] = createSignal<Element | null>(null);
	const [context, setContext] = createSignal<ResolvedContext | null>(null);
	const [selection, setSelection] = createSignal<ResolvedContext[]>([]);
	const [frozen, setFrozen] = createSignal(false);
	const [measuring, setMeasuring] = createSignal(false);
	// The element Alt is measuring against — null whenever Alt is not held, so
	// the overlay can tell "no comparison" apart from "comparing against the
	// hovered element itself".
	const [comparing, setComparing] = createSignal<Element | null>(null);
	// Whether `G` is placing/moving guides right now. The guides themselves
	// outlive this — turning the mode off leaves what was already drawn.
	const [guiding, setGuidingSignal] = createSignal(false);
	const [guides, setGuides] = createSignal<Guide[]>([]);
	const [selectedGuideIds, setSelectedGuideIds] = createSignal<string[]>([]);
	// `R`: the pixel rulers along the top and left edges. Nothing to keep across
	// a toggle — unlike guides, a ruler has no placed state of its own.
	const [rulers, setRulers] = createSignal(false);
	// `X`: whether every element's rect is stroked on the canvas right now. The
	// rects themselves are gathered outside the store (see bootstrap.ts) — this
	// is only the on/off the rest of the overlay reacts to.
	const [xray, setXray] = createSignal(false);
	// `S`: whether the next drag on the page defines a region to screenshot.
	// One-shot rather than a placed thing like a guide — a completed or
	// abandoned drag turns this back off on its own (see bootstrap.ts).
	const [capturingRegion, setCapturingRegionSignal] = createSignal(false);

	/**
	 * Guiding and region capture are the same gesture read two ways, so arming
	 * either one disarms the other.
	 *
	 * Both claim the next pointerdown on the page. Independent setters let `G`
	 * then `S` arm both at once, and one drag then placed a guide *and* copied a
	 * screenshot — with the trailing click matching the guiding branch of
	 * `onClick` before the region one, so region capture's pending-click flag was
	 * never cleared and the next ordinary click anywhere on the page vanished.
	 * Exclusivity belongs here rather than in each caller: the store is what both
	 * the keyboard and the palette go through.
	 *
	 * Only the arming direction crosses over. `setActive(false)`'s cascade turns
	 * both off, and a disarm has nothing to disarm.
	 */
	const setGuiding = (value: boolean) => {
		setGuidingSignal(value);
		if (value) setCapturingRegionSignal(false);
	};

	const setCapturingRegion = (value: boolean) => {
		setCapturingRegionSignal(value);
		if (value) setGuidingSignal(false);
	};

	const clearSelection = () => setSelection([]);

	const addGuide = (guide: Guide) => setGuides((current) => [...current, guide]);

	const moveGuide = (id: string, position: number) =>
		setGuides((current) =>
			current.map((guide) => (guide.id === id ? { ...guide, position } : guide)),
		);

	/**
	 * Drops both the guides and whatever of them was selected in one pass, so a
	 * caller can never remove a guide while leaving its id stranded in
	 * `selectedGuideIds` — a leftover id there would make a later `Backspace`
	 * silently target nothing.
	 */
	const removeGuides = (ids: string[]) => {
		const doomed = new Set(ids);
		setGuides((current) => current.filter((guide) => !doomed.has(guide.id)));
		setSelectedGuideIds((current) => current.filter((id) => !doomed.has(id)));
	};

	/**
	 * Plain click replaces the selection; a modifier key adds or removes one
	 * guide from it — the same shape `toggleSelection` gives picked elements,
	 * just parameterised since a guide click has to choose between the two.
	 */
	const selectGuide = (id: string, additive: boolean) => {
		setSelectedGuideIds((current) => {
			if (!additive) return current.includes(id) ? [] : [id];
			return current.includes(id) ? current.filter((existing) => existing !== id) : [...current, id];
		});
	};

	const clearGuideSelection = () => setSelectedGuideIds([]);

	/**
	 * Stores resolved contexts rather than elements: resolving at pick time keeps
	 * the copy correct even if the tree re-renders before the user hits copy.
	 */
	const toggleSelection = (entry: ResolvedContext) => {
		setSelection((current) => {
			const key = contextKey(entry);
			const existing = current.findIndex((item) => contextKey(item) === key);
			if (existing === -1) return [...current, entry];
			return current.filter((_, index) => index !== existing);
		});
	};

	const setActive = (value: boolean) => {
		setActiveSignal(value);
		if (!value) {
			setHovered(null);
			setContext(null);
			clearSelection();
			setFrozen(false);
			setMeasuring(false);
			setComparing(null);
			// Guides are a statement about the page a session made, same as a
			// selection — turning the inspector off ends that session, so nothing
			// is left over to confuse the next one with a stale assertion.
			setGuiding(false);
			setGuides([]);
			clearGuideSelection();
			// Rulers and x-ray are readings taken while the inspector is on, not
			// state to carry into the next session — same cascade as everything
			// else here.
			setRulers(false);
			setXray(false);
			// A capture mid-drag has nothing left to drag against once the
			// inspector goes away — same cascade, one more thing it would
			// otherwise leave stuck on.
			setCapturingRegion(false);
		}
	};

	return {
		active,
		setActive,
		hovered,
		setHovered,
		context,
		setContext,
		selection,
		toggleSelection,
		clearSelection,
		frozen,
		setFrozen,
		measuring,
		setMeasuring,
		comparing,
		setComparing,
		guiding,
		setGuiding,
		guides,
		addGuide,
		moveGuide,
		removeGuides,
		selectedGuideIds,
		selectGuide,
		clearGuideSelection,
		rulers,
		setRulers,
		xray,
		setXray,
		capturingRegion,
		setCapturingRegion,
	};
};

export type Store = ReturnType<typeof createStore>;
