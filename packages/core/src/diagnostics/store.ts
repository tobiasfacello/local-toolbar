import { createSignal } from 'solid-js';
import { SEVERITY_ORDER, type Finding, type FindingKind, type Severity } from './types.js';

/**
 * Findings retain a reference to their element, which keeps unmounted nodes
 * alive. A long session with repeated scans would otherwise grow without bound.
 *
 * A WeakRef would let the GC reclaim them, but it would push a "may have
 * vanished" check into every read site to solve a problem this cap already
 * bounds — in a tool that only ever runs in development.
 *
 * Per kind, not across the whole list: bounding retained elements never needed
 * one tool to be able to evict another's findings, and across the list it could.
 * A layout scan returning 250 findings dropped every a11y finding ahead of it,
 * and with a11y the active kind the panel rendered empty — the tool asserting a
 * clean page moments after reporting problems on it.
 */
const MAX_FINDINGS = 200;

export type SeverityFilter = Severity | 'all';

export const createFindingsStore = () => {
	const [findings, setFindings] = createSignal<Finding[]>([]);
	const [filter, setFilter] = createSignal<SeverityFilter>('all');
	const [activeKind, setActiveKind] = createSignal<FindingKind | null>(null);
	/**
	 * What each tool could not answer, keyed by tool: one that failed to start at
	 * all, or one that ran and had to leave part of its audit unjudged. Phrased
	 * by whoever knows why, since only they can say it in a way a reader can act
	 * on.
	 */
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

			// Walked backwards so that "oldest out first" still holds inside each
			// kind: the newest scan is the one that reflects the page, and insertion
			// order puts it at the end.
			const perKind = new Map<FindingKind, number>();
			const kept: Finding[] = [];
			for (let index = merged.length - 1; index >= 0; index -= 1) {
				const finding = merged[index];
				const count = perKind.get(finding.kind) ?? 0;
				if (count >= MAX_FINDINGS) continue;
				perKind.set(finding.kind, count + 1);
				kept.push(finding);
			}
			return kept.reverse();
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
	 * How far down the list a finding belongs. A finding with no severity sorts
	 * after every finding that has one: a magnitude and an impact are different
	 * scales, and there is no honest way to rank one against the other.
	 */
	const rank = (finding: Finding): number =>
		finding.severity === null ? SEVERITY_ORDER.length : SEVERITY_ORDER.indexOf(finding.severity);

	/**
	 * What the panel renders: the active tool's findings, filtered by severity.
	 *
	 * Findings without a severity — everything from the performance tools — are
	 * never hidden by a severity filter, because that filter does not describe
	 * them.
	 *
	 * Severity decides the order and magnitude only breaks ties inside one.
	 * Sorting by magnitude alone put a 3.5px near-miss above an axe `critical`,
	 * and the top of this list is what both the human and the agent reading the
	 * copied output take to be the most important thing — so it has to be the most
	 * severe thing, not the most numerous.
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
			.sort((a, b) => rank(a) - rank(b) || (b.magnitude ?? 0) - (a.magnitude ?? 0));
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
