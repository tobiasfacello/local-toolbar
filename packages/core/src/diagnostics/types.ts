import type { ResolvedContext } from '../engine/types.js';

export type FindingKind = 'a11y' | 'layout-shift' | 'interaction' | 'open-graph' | 'layout' | 'typography';

/** The impact scale axe uses, borrowed by every auditor that judges impact. */
export type Severity = 'critical' | 'serious' | 'moderate' | 'minor';

export const SEVERITY_ORDER: Severity[] = ['critical', 'serious', 'moderate', 'minor'];

export interface Finding {
	/**
	 * Stable across re-scans: the same problem found twice updates in place
	 * rather than appearing twice. Each tool derives it from its own content.
	 */
	id: string;
	kind: FindingKind;
	/** One line, e.g. `image-alt: Images must have alternate text`. */
	title: string;
	/** Explanation, and a link to the relevant guideline when one exists. */
	detail: string;
	/**
	 * Null once the node has been removed from the document. A finding outlives
	 * its element — that is what `preview` is for.
	 */
	element: Element | null;
	/** Captured on detection, so the finding stays readable after unmount. */
	preview: string;
	/** Null until resolved, and when resolution fails. */
	context: ResolvedContext | null;
	/**
	 * Set by the auditors that judge impact — `a11y`, `layout`, `typography` — and
	 * null for the ones that measure a quantity instead.
	 *
	 * A layout shift does not have a severity, it has a score; an interaction has
	 * a duration. Forcing those onto the same scale would make "critical" mean
	 * "blocks a user" in one tab and "is annoying" in another, and a single filter
	 * would silently conflate them. The performance tools carry `magnitude`
	 * instead, and sort after everything that has a severity.
	 */
	severity: Severity | null;
	/** Sort key for performance findings: a CLS score, a duration in ms. */
	magnitude: number | null;
	/** Tool-specific payload. */
	data: unknown;
}

export interface DiagnosticTool {
	kind: FindingKind;
	/**
	 * When to resolve component and source.
	 *
	 * `eager` for tools whose elements are ephemeral — an element that caused a
	 * layout shift may unmount immediately, and resolving it later is worthless.
	 * `lazy` for tools that produce many findings against stable elements, where
	 * resolving all of them up front would be mostly wasted work.
	 */
	resolution: 'eager' | 'lazy';
	/** Human-readable label for the panel. */
	label: string;
	/**
	 * Rejects when the tool cannot run here — an unsupported browser, a missing
	 * dependency. That is an expected state, not a failure: the panel shows the
	 * reason and every other tool keeps working.
	 */
	start(emit: (findings: Finding[]) => void): Promise<() => void>;
}
