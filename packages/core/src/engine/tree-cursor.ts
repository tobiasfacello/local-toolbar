/**
 * Keeps a cursor into the element tree, independent of the mouse.
 *
 * Hover rarely lands on the exact node the user wants — they point at a label
 * and mean the button. Arrow keys widen the pick without moving the pointer.
 * Going down replays the recorded path rather than guessing a child, so
 * up-then-down always returns to where the user started.
 */
export const createTreeCursor = () => {
	let path: Element[] = [];
	let index = 0;

	const enter = (element: Element): void => {
		path = [element];
		index = 0;
	};

	const up = (): Element | null => {
		const current = path[index];
		if (!current) return null;
		const parent = current.parentElement;
		if (!parent) return null;
		path = [...path.slice(0, index + 1), parent];
		index += 1;
		return parent;
	};

	const down = (): Element | null => {
		if (index === 0) return null;
		index -= 1;
		return path[index] ?? null;
	};

	const reset = (): void => {
		path = [];
		index = 0;
	};

	return { enter, up, down, reset };
};
