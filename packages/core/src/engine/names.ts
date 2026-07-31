/**
 * React internals that appear in owner stacks but never point at code the user
 * wants to edit. Surfacing them pushes the useful frame off the label.
 */
const INTERNAL_NAMES = new Set([
	'Fragment',
	'Suspense',
	'SuspenseList',
	'StrictMode',
	'Profiler',
	'Provider',
	'Consumer',
	'Context',
	'ForwardRef',
	'Memo',
	'Lazy',
	'Portal',
	'Offscreen',
	'Activity',
	'Anonymous',
	'Unknown',
]);

/** Matches wrappers React names as `ForwardRef(Button)` or `Memo(List)`. */
const DECORATED = /^(ForwardRef|Memo|Lazy|Profiler)\(/;

export const isUsefulComponentName = (name: string | null | undefined): boolean => {
	if (!name || name.length <= 1) return false;
	if (DECORATED.test(name)) return false;
	if (INTERNAL_NAMES.has(name)) return false;
	// Host elements ("div", "span") are lowercase; components are capitalised.
	return name[0] === name[0].toUpperCase();
};
