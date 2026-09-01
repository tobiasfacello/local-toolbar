import { createSignal } from 'solid-js';
import type { ResolvedContext } from './engine/types.js';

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

	const clearSelection = () => setSelection([]);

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
	};
};

export type Store = ReturnType<typeof createStore>;
