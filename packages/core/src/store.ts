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
	const [guiding, setGuiding] = createSignal(false);
	const [guides, setGuides] = createSignal<Guide[]>([]);
	const [selectedGuideIds, setSelectedGuideIds] = createSignal<string[]>([]);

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
	};
};

export type Store = ReturnType<typeof createStore>;
