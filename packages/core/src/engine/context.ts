import type { Fiber } from 'bippy';
import type { StackFrame } from 'bippy/source';
import { classifySourcePath } from './paths.js';
import { previewElement } from './preview.js';
import type { ComponentFrame, ResolvedContext, SourceLocation } from './types.js';

export interface ResolverDeps {
	fiberForElement: (element: Element) => Fiber | null;
	nearestComponentName: (fiber: Fiber) => string | null;
	listItemKey: (fiber: Fiber) => string | null;
	getSource: (fiber: Fiber) => Promise<SourceLocation | null>;
	getOwnerStack: (fiber: Fiber) => Promise<StackFrame[]>;
}

const toComponentFrames = (frames: StackFrame[]): ComponentFrame[] =>
	frames
		.filter((frame) => frame.fileName && classifySourcePath(frame.fileName) === 'app')
		.map((frame) => ({
			name: frame.functionName ?? 'Unknown',
			source: frame.fileName
				? {
						fileName: frame.fileName,
						lineNumber: frame.lineNumber,
						columnNumber: frame.columnNumber,
					}
				: null,
		}));

/**
 * Chooses the source location worth showing.
 *
 * `getSource` reports where the JSX was created, which is not always where the
 * user wrote it. With styled-components — or any library that builds the host
 * element on the caller's behalf — the creation site sits inside the library's
 * bundle, producing locations like
 * `node_modules/.vite/deps/styled-components.js:1273:180`. That is technically
 * accurate and completely useless: the file cannot be edited and the line means
 * nothing across rebuilds.
 *
 * When the primary source is not app code, the nearest app frame from the owner
 * stack is used instead. It points at the component that rendered the element,
 * which is the file the user actually wants to open.
 */
const pickAppSource = (
	source: SourceLocation | null,
	appFrames: ComponentFrame[],
): SourceLocation | null => {
	if (source && classifySourcePath(source.fileName) === 'app') return source;
	return appFrames.find((frame) => frame.source)?.source ?? null;
};

const degraded = (element: Element): ResolvedContext => ({
	element,
	preview: previewElement(element),
	componentName: null,
	source: null,
	stack: [],
	listItemKey: null,
	degraded: true,
});

/**
 * Resolves one element, with no notion of being superseded.
 *
 * Separate from the hover resolver on purpose. Cancellation is the right policy
 * for a pointer — a resolution that lands after the user moved on would show the
 * wrong element's source — but it is exactly wrong for a batch, where every
 * resolution is wanted and none supersedes another. Sharing one generation
 * counter across a batch means each call invalidates the previous one and only
 * the last survives.
 */
export const resolveContext = async (
	element: Element,
	deps: ResolverDeps,
): Promise<ResolvedContext> => {
	const fiber = deps.fiberForElement(element);
	if (!fiber) return degraded(element);

	try {
		const [source, stack] = await Promise.all([
			deps.getSource(fiber),
			deps.getOwnerStack(fiber),
		]);

		const appFrames = toComponentFrames(stack);
		const effectiveSource = pickAppSource(source, appFrames);
		if (!effectiveSource) return degraded(element);

		return {
			element,
			preview: previewElement(element),
			componentName: deps.nearestComponentName(fiber),
			source: effectiveSource,
			stack: appFrames,
			listItemKey: deps.listItemKey(fiber),
			degraded: false,
		};
	} catch {
		// bippy re-invokes components to locate them and symbolicates source
		// maps over the network; both can fail for reasons the host app owns.
		// A dev overlay must degrade, never take the app down with it.
		return degraded(element);
	}
};

/**
 * Resolves for the pointer, dropping results that a newer pick superseded.
 *
 * Source resolution is asynchronous and may hit the network for source maps, so
 * a resolution started earlier can land later. Writing a stale result would show
 * — and copy — the source of an element the user is no longer pointing at, and
 * nothing in the output would reveal the error.
 */
export const createContextResolver = (deps: ResolverDeps) => {
	let generation = 0;

	const resolve = async (element: Element): Promise<ResolvedContext | null> => {
		const token = ++generation;
		const context = await resolveContext(element, deps);
		return token === generation ? context : null;
	};

	/** Invalidates everything in flight, e.g. when the overlay deactivates. */
	const cancel = (): void => {
		generation += 1;
	};

	return { resolve, cancel };
};
