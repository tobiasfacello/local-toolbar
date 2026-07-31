/**
 * Resolves a viewport point to the topmost host-app element.
 *
 * `document.elementFromPoint` would return our own overlay whenever the shadow
 * host sits above the cursor, so we walk the full stack and skip anything that
 * belongs to it.
 */
export const hitTest = (
	x: number,
	y: number,
	ignoreRoot: Element | null,
): Element | null => {
	const candidates = document.elementsFromPoint(x, y);
	for (const candidate of candidates) {
		if (ignoreRoot && (candidate === ignoreRoot || ignoreRoot.contains(candidate))) {
			continue;
		}
		return candidate;
	}
	return null;
};
