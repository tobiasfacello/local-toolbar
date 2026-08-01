import type { Finding } from '../diagnostics/types.js';
import { normalizeFilePath } from './paths.js';
import type { ResolvedContext, SourceLocation } from './types.js';

const formatSource = (source: SourceLocation): string => {
	const parts = [normalizeFilePath(source.fileName)];
	if (source.lineNumber !== undefined) parts.push(String(source.lineNumber));
	if (source.lineNumber !== undefined && source.columnNumber !== undefined) {
		parts.push(String(source.columnNumber));
	}
	return parts.join(':');
};

/**
 * Renders one pick as the line an agent receives.
 *
 * The degraded branch says so out loud instead of emitting a location it does
 * not have — a plausible-looking wrong path is worse than an admitted gap,
 * because the agent will confidently edit the wrong file.
 */
export const formatContext = (context: ResolvedContext): string => {
	if (!context.componentName || !context.source) {
		return `[${context.preview} — no React source available]`;
	}
	const key = context.listItemKey === null ? '' : ` (key="${context.listItemKey}")`;
	return `[${context.preview} in ${context.componentName}${key} (at ${formatSource(context.source)})]`;
};

export const formatContexts = (contexts: ResolvedContext[]): string =>
	contexts.map(formatContext).join('\n');

/**
 * Renders a finding as its location plus what is wrong with it.
 *
 * The location line is the same one a plain pick produces, so an agent parses
 * one format either way. The finding hangs off it, indented:
 *
 * ```
 * [<img class="hero"> in Hero (at Hero.tsx:24:6)]
 *   a11y critical — image-alt: Images must have alternate text
 * ```
 *
 * When the context never resolved, the captured preview stands in. Saying so is
 * the point: a finding whose element unmounted is still worth reporting, and
 * inventing a location for it would be worse than admitting there is none.
 */
export const formatFinding = (finding: Finding): string => {
	const location = finding.context
		? formatContext(finding.context)
		: `[${finding.preview} — no React source available]`;
	const qualifier = finding.severity ? ` ${finding.severity}` : '';
	return `${location}\n  ${finding.kind}${qualifier} — ${finding.title}`;
};

export const formatFindings = (findings: Finding[]): string =>
	findings.map(formatFinding).join('\n');
