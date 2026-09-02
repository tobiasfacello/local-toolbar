import { createSignal } from 'solid-js';
import type { Finding, FindingKind, Severity } from './types.js';

/**
 * Findings retain a reference to their element, which keeps unmounted nodes
 * alive. A long session with repeated scans would otherwise grow without bound.
 *
 * A WeakRef would let the GC reclaim them, but it would push a "may have
 * vanished" check into every read site to solve a problem this cap already
 * bounds — in a tool that only ever runs in development.
 */
const MAX_FINDINGS = 200;

export type SeverityFilter = Severity | 'all';

export const createFindingsStore = () => {
	const [findings, setFindings] = createSignal<Finding[]>([]);
	const [filter, setFilter] = createSignal<SeverityFilter>('all');
	const [activeKind, setActiveKind] = createSignal<FindingKind | null>(null);
	/** Reasons keyed by tool, for tools that could not start. */
	const [unavailable, setUnavailable] = createSignal<Map<FindingKind, string>>(new Map());

	/**
	 * Merges a batch, replacing findings that share an id.
	 *
	 * A re-scan reports the same problems again. Appending would show every issue
	 * twice; replacing keeps the list stable and lets a fix disappear from it.
	 */
	const merge = (incoming: Finding[]): void => {
		if (incoming.length === 0) return;
		setFindings((current) => {
			const byId = new Map(current.map((finding) => [finding.id, finding]));
			for (const finding of incoming) byId.set(finding.id, finding);
			const merged = [...byId.values()];
			// Oldest out first: the newest scan is the one that reflects the page.
			return merged.slice(Math.max(0, merged.length - MAX_FINDINGS));
		});
	};

	/** Drops everything a tool produced, e.g. when it is switched off. */
	const clearKind = (kind: FindingKind): void => {
		setFindings((current) => current.filter((finding) => finding.kind !== kind));
	};

	const clear = (): void => {
		setFindings([]);
	};

	/** Writes a resolved context back without disturbing the rest of the list. */
	const attachContext = (id: string, context: Finding['context']): void => {
		setFindings((current) =>
			current.map((finding) => (finding.id === id ? { ...finding, context } : finding)),
		);
	};

	const markUnavailable = (kind: FindingKind, reason: string): void => {
		setUnavailable((current) => new Map(current).set(kind, reason));
	};

	/**
	 * Drops a stale "could not start" reason once a later run of the same tool
	 * gets further than the last one did.
	 *
	 * Without this, a transient failure — a slow CDN the first time axe loaded —
	 * would keep telling the panel the tool "never ran" long after a later scan
	 * actually succeeded, which is worse than the silence `unavailable` exists
	 * to replace.
	 */
	const clearUnavailable = (kind: FindingKind): void => {
		setUnavailable((current) => {
			if (!current.has(kind)) return current;
			const next = new Map(current);
			next.delete(kind);
			return next;
		});
	};

	/**
	 * What the panel renders: the active tool's findings, filtered by severity.
	 *
	 * Findings without a severity — everything from the performance tools — are
	 * never hidden by a severity filter, because that filter does not describe
	 * them. They sort by magnitude, largest first.
	 */
	const visible = (): Finding[] => {
		const kind = activeKind();
		const wanted = filter();
		return findings()
			.filter((finding) => (kind === null ? true : finding.kind === kind))
			.filter((finding) => {
				if (wanted === 'all') return true;
				if (finding.severity === null) return true;
				return finding.severity === wanted;
			})
			.sort((a, b) => (b.magnitude ?? 0) - (a.magnitude ?? 0));
	};

	const countFor = (kind: FindingKind): number =>
		findings().filter((finding) => finding.kind === kind).length;

	return {
		findings,
		visible,
		merge,
		clear,
		clearKind,
		attachContext,
		filter,
		setFilter,
		activeKind,
		setActiveKind,
		unavailable,
		markUnavailable,
		clearUnavailable,
		countFor,
	};
};

export type FindingsStore = ReturnType<typeof createFindingsStore>;
