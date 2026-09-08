import { createEffect, onCleanup, type Accessor } from 'solid-js';
import type { Finding, FindingKind } from '../diagnostics/types.js';
import { element } from './dom.js';
import { icon } from './icons.js';
import type { Panel } from './panels-view.js';

export interface FindingsPanelSource {
	panel: Accessor<Panel>;
	close: () => void;
	/** The active tab's findings — already severity-filtered and magnitude-sorted. */
	findings: Accessor<Finding[]>;
	activeKind: Accessor<FindingKind | null>;
	setActiveKind: (kind: FindingKind | null) => void;
	/** A tab's count regardless of the severity filter — null asks for every audited kind combined. */
	countFor: (kind: FindingKind | null) => number;
	/**
	 * What each tool could not answer, keyed by kind — a tool that never ran, or
	 * one question inside an audit that did. This is what makes an empty tab
	 * distinguishable from a clean one. Each reason is a clause the tool's own
	 * label completes, so the tool phrases its own limitation.
	 */
	unavailable: Accessor<Map<FindingKind, string>>;
	/** Reveals a finding's element on the page and, when known, opens its source. */
	onSelect: (finding: Finding) => void;
}

/** Every tab this panel offers, in the order a person scans them. */
const TABS: Array<{ kind: FindingKind | null; label: string }> = [
	{ kind: null, label: 'Todos' },
	{ kind: 'a11y', label: 'Accesibilidad' },
	{ kind: 'layout', label: 'Layout' },
	{ kind: 'typography', label: 'Tipografía' },
];

const labelFor = (kind: FindingKind): string => TABS.find((tab) => tab.kind === kind)?.label ?? kind;

/**
 * Where a finding points, for the line under its title and detail.
 *
 * A finding whose element already unmounted — or whose source never resolved
 * in the first place, an axe violation with no `elementRef` — has nothing to
 * jump to, but it still has the markup that flagged it. Falling back to that
 * is what keeps the row meaningful instead of blank.
 */
const locationText = (finding: Finding): string => {
	const source = finding.context?.source;
	if (source) return `${source.fileName}:${source.lineNumber ?? '?'}`;
	return `${finding.preview} — sin fuente resuelta`;
};

/**
 * Lists what the three auditors (`A`) found, across all of them at once or
 * one at a time.
 *
 * Follows `inspect-panel.ts`'s shape and reuses the Open Graph sheet's own
 * `lt-issue` row vocabulary — this panel is the same idea, aimed at findings
 * that come with an element and a severity instead of a single page-level card.
 */
export const createFindingsPanel = (source: FindingsPanelSource, root: ShadowRoot) => {
	const closeButton = (): HTMLButtonElement => {
		const button = element('button', 'lt-icon-button');
		button.type = 'button';
		button.innerHTML = icon('close');
		button.setAttribute('aria-label', 'Cerrar');
		button.addEventListener('click', source.close);
		return button;
	};

	const sheet = element('div', 'lt-sheet');
	sheet.hidden = true;
	sheet.setAttribute('role', 'dialog');
	const head = element('div', 'lt-sheet-head');
	head.append(element('h2', 'lt-sheet-title', 'Hallazgos'), closeButton());

	// Reused rather than a class of its own: same vertical list of small notes
	// the inspect panel already uses for its typography/color rows.
	const unavailableList = element('div', 'lt-inspect-rows');
	unavailableList.hidden = true;

	const tabs = element('div', 'lt-actions');
	const tabButtons = new Map<FindingKind | null, HTMLButtonElement>();
	for (const tab of TABS) {
		const button = element('button', 'lt-button');
		button.type = 'button';
		button.addEventListener('click', () => source.setActiveKind(tab.kind));
		tabs.append(button);
		tabButtons.set(tab.kind, button);
	}

	const issues = element('ul', 'lt-issues');
	const clean = element('p', 'lt-note', 'Sin problemas: no se encontraron incidencias.');

	sheet.append(head, unavailableList, tabs, issues, clean);
	root.append(sheet);

	createEffect(() => {
		sheet.hidden = source.panel() !== 'findings';
	});

	createEffect(() => {
		for (const tab of TABS) {
			const button = tabButtons.get(tab.kind);
			if (!button) continue;
			const count = source.countFor(tab.kind);
			button.textContent = count > 0 ? `${tab.label} (${count})` : tab.label;
			const active = source.activeKind() === tab.kind;
			if (active) button.dataset.variant = 'primary';
			else delete button.dataset.variant;
			button.setAttribute('aria-pressed', String(active));
		}
	});

	createEffect(() => {
		const reasons = source.unavailable();
		unavailableList.replaceChildren();
		unavailableList.hidden = reasons.size === 0;
		for (const [kind, reason] of reasons) {
			unavailableList.append(element('p', 'lt-note', `${labelFor(kind)} ${reason}`));
		}
	});

	createEffect(() => {
		if (source.panel() !== 'findings') return;
		const found = source.findings();
		issues.replaceChildren();

		// An empty *specific* tab whose tool could not answer is not "clean" — the
		// banner above already says why, and repeating "no problems" under it
		// would contradict it. "Todos" stays a genuine clean read even when one
		// tool is unavailable: the other two still ran and found nothing.
		const kind = source.activeKind();
		const explainedByUnavailable = kind !== null && source.unavailable().has(kind);
		clean.hidden = found.length > 0 || explainedByUnavailable;

		for (const finding of found) {
			const row = element('li', 'lt-issue');
			row.setAttribute('role', 'button');
			row.tabIndex = 0;
			const badge = element('span', 'lt-badge', finding.severity ?? 'info');
			if (finding.severity) badge.dataset.severity = finding.severity;
			const body = element('div');
			const where = element('div', 'lt-panel-where', locationText(finding));
			if (!finding.context?.source) where.dataset.state = 'degraded';
			body.append(
				element('div', undefined, finding.title),
				element('div', 'lt-issue-detail', finding.detail),
				where,
			);
			row.append(badge, body);
			const select = () => source.onSelect(finding);
			row.addEventListener('click', select);
			row.addEventListener('keydown', (event) => {
				if (event.key !== 'Enter' && event.key !== ' ') return;
				event.preventDefault();
				select();
			});
			issues.append(row);
		}
	});

	onCleanup(() => {
		sheet.remove();
	});
};
