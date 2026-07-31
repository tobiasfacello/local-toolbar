import {
	getDisplayName,
	getFiberFromHostInstance,
	isCompositeFiber,
	isInstrumentationActive,
	safelyInstallRDTHook,
} from 'bippy';
import type { Fiber } from 'bippy';
import { isUsefulComponentName } from './names.js';

/**
 * bippy hooks into __REACT_DEVTOOLS_GLOBAL_HOOK__, which React reads once at
 * mount. Calling this after React has mounted silently does nothing, so the
 * entry point must run before the host app's own bundle.
 */
export const installInstrumentation = (): void => safelyInstallRDTHook();

export const isInstrumented = (): boolean => isInstrumentationActive();

export const fiberForElement = (element: Element): Fiber | null =>
	getFiberFromHostInstance(element);

/** How far up the return chain a key can be before it stops being ours. */
const KEY_SEARCH_DEPTH = 3;

/** Walks `_debugOwner`: who wrote this JSX. */
const nameFromOwners = (fiber: Fiber): string | null => {
	let current = (fiber._debugOwner as Fiber | null) ?? null;
	while (current) {
		const name = getDisplayName(current.type);
		if (isUsefulComponentName(name)) return name;
		current = (current._debugOwner as Fiber | null) ?? null;
	}
	return null;
};

/** Walks `.return`: who renders above this, wrappers included. */
const nameFromRenderTree = (fiber: Fiber): string | null => {
	let current: Fiber | null = fiber;
	while (current) {
		if (isCompositeFiber(current)) {
			const name = getDisplayName(current.type);
			if (isUsefulComponentName(name)) return name;
		}
		current = current.return;
	}
	return null;
};

/**
 * The component to show for an element.
 *
 * Owners first, render tree only as fallback. The distinction is not academic:
 * given `LoginForm` rendering `<Panel><a/></Panel>`, the render tree's nearest
 * component above the `<a>` is `Panel` — but Panel only renders {children} and
 * contains no line the user would edit. `_debugOwner` correctly names
 * `LoginForm`, which is where the `<a>` is actually written.
 *
 * The fallback matters for production builds and React <19 without the JSX
 * source transform, where owner information is absent.
 */
export const nearestComponentName = (fiber: Fiber): string | null =>
	nameFromOwners(fiber) ?? nameFromRenderTree(fiber);

/**
 * Elements rendered through `.map()` share one JSX source location, so the line
 * alone cannot tell siblings apart. React only assigns `key` to list siblings,
 * which makes it the disambiguator — but only within a couple of boundaries,
 * otherwise we surface an unrelated route or transition key from far above.
 */
export const listItemKey = (fiber: Fiber): string | null => {
	let current: Fiber | null = fiber;
	for (let depth = 0; current && depth < KEY_SEARCH_DEPTH; depth += 1) {
		if (typeof current.key === 'string') return current.key;
		current = current.return;
	}
	return null;
};

/**
 * Components that CREATED this JSX, nearest first.
 *
 * Deliberately follows `_debugOwner` rather than `.return`: a wrapper that only
 * renders {children} is an ancestor but did not create the element, and
 * surfacing it pushes the editable file further from the top of the label.
 */
export const ownerChain = (fiber: Fiber): Fiber[] => {
	const chain: Fiber[] = [];
	let current: Fiber | null = fiber;
	while (current) {
		if (isCompositeFiber(current)) chain.push(current);
		current = (current._debugOwner as Fiber | null) ?? null;
	}
	return chain;
};
