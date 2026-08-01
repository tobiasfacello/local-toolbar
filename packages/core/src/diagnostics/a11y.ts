import { previewElement } from '../engine/preview.js';
import type { DiagnosticTool, Finding, Severity } from './types.js';

/** The subset of the axe API this tool uses. */
export interface AxeLike {
	run(
		context: unknown,
		options: unknown,
	): Promise<{ violations: AxeViolation[] }>;
}

interface AxeViolation {
	id: string;
	help: string;
	description: string;
	helpUrl: string;
	impact: string | null;
	nodes: AxeNode[];
}

interface AxeNode {
	target: string[];
	html: string;
	/** Present because the run requests `elementRef: true`. */
	element?: Element;
}

/**
 * Resolves axe however the host makes it available.
 *
 * The extension and the npm package obtain it by completely different routes —
 * a service worker injection versus a bare import — and neither belongs in this
 * file. Rejecting is a supported outcome: it means "no accessibility tool here",
 * with a reason the panel can show.
 */
export type AxeLoader = () => Promise<AxeLike>;

const SEVERITIES = new Set<string>(['critical', 'serious', 'moderate', 'minor']);

/** axe may report a null impact; treat it as the least severe rather than dropping it. */
const toSeverity = (impact: string | null): Severity =>
	impact && SEVERITIES.has(impact) ? (impact as Severity) : 'minor';

/**
 * Identity of an accessibility problem: the rule plus where it fired.
 *
 * Re-running the audit on an unchanged page has to produce the same ids, or
 * every scan would duplicate the whole list.
 */
const findingId = (violation: AxeViolation, node: AxeNode): string =>
	`a11y:${violation.id}:${node.target.join(' ')}`;

const toFindings = (violations: AxeViolation[]): Finding[] =>
	violations.flatMap((violation) =>
		violation.nodes.map((node) => ({
			id: findingId(violation, node),
			kind: 'a11y' as const,
			title: `${violation.id}: ${violation.help}`,
			detail: `${violation.description}\n${violation.helpUrl}`,
			element: node.element ?? null,
			// axe hands back the outer HTML; prefer our own preview when we have a
			// live element, so findings read the same as every other pick.
			preview: node.element ? previewElement(node.element) : node.html,
			context: null,
			severity: toSeverity(violation.impact),
			magnitude: null,
			data: { rule: violation.id, target: node.target },
		})),
	);

export interface A11yOptions {
	loadAxe: AxeLoader;
	/** Excluded from the audit: the overlay must not report on itself. */
	excludeHost: Element;
}

export const createA11yTool = ({ loadAxe, excludeHost }: A11yOptions): DiagnosticTool => ({
	kind: 'a11y',
	resolution: 'lazy',
	label: 'Accessibility',

	async start(emit) {
		const axe = await loadAxe();

		const scan = async (): Promise<void> => {
			const results = await axe.run(
				{ exclude: [excludeHost] },
				{
					runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
					// Without this axe returns CSS selectors only, and re-querying them
					// later can miss: the DOM may have moved on since the scan.
					elementRef: true,
				},
			);
			emit(toFindings(results.violations));
		};

		await scan();
		return () => {};
	},
});

export { toFindings as __toFindings, findingId as __findingId };
