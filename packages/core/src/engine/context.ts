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
 * Resolves a DOM element to copyable context.
 *
 * Every call takes a generation token. Source resolution is asynchronous and
 * may hit the network for source maps, so a resolution started earlier can land
 * later. Writing a stale result would show — and copy — the source of an
 * element the user is no longer pointing at, and nothing in the output would
 * reveal the error. Superseded resolutions therefore return null and are
 * dropped rather than written to the store.
 */
export const createContextResolver = (deps: ResolverDeps) => {
	let generation = 0;

	const resolve = async (element: Element): Promise<ResolvedContext | null> => {
		const token = ++generation;
		const isStale = () => token !== generation;

		const fiber = deps.fiberForElement(element);
		if (!fiber) return isStale() ? null : degraded(element);

		try {
			const [source, stack] = await Promise.all([
				deps.getSource(fiber),
				deps.getOwnerStack(fiber),
			]);
			if (isStale()) return null;
			if (!source) return degraded(element);

			return {
				element,
				preview: previewElement(element),
				componentName: deps.nearestComponentName(fiber),
				source,
				stack: toComponentFrames(stack),
				listItemKey: deps.listItemKey(fiber),
				degraded: false,
			};
		} catch {
			// bippy re-invokes components to locate them and symbolicates source
			// maps over the network; both can fail for reasons the host app owns.
			// A dev overlay must degrade, never take the app down with it.
			return isStale() ? null : degraded(element);
		}
	};

	/** Invalidates everything in flight, e.g. when the overlay deactivates. */
	const cancel = (): void => {
		generation += 1;
	};

	return { resolve, cancel };
};
