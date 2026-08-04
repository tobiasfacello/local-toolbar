import type { Comment } from '../comments/types.js';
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
 * Everything the location line needs, from a live pick or a stored comment.
 *
 * Named separately because a `Comment` survives serialisation and so cannot
 * hold the live `Element` a `ResolvedContext` carries — but both have to render
 * to the identical line, or an agent ends up parsing two formats.
 */
export interface LocationParts {
	preview: string;
	componentName: string | null;
	source: SourceLocation | null;
	listItemKey: string | null;
}

/**
 * Renders one pick as the line an agent receives.
 *
 * The degraded branch says so out loud instead of emitting a location it does
 * not have — a plausible-looking wrong path is worse than an admitted gap,
 * because the agent will confidently edit the wrong file.
 */
export const formatContext = (context: LocationParts): string => {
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

/**
 * Renders a comment for the agent that will act on it.
 *
 * Same location line as a pick and a finding, with the request hanging off it:
 *
 * ```
 * [<h2 class="title">Sobre mí</h2> in About (at src/About.tsx:24:6)]
 *   comment — Reemplazar el tamaño del font-size
 * ```
 *
 * The body is indented to match, including its continuation lines, so a
 * multi-line request cannot be mistaken for the start of the next comment.
 */
export const formatComment = (comment: Comment): string => {
	const location = formatContext({
		preview: comment.preview,
		componentName: comment.location?.componentName ?? null,
		source: comment.location?.source ?? null,
		listItemKey: comment.location?.listItemKey ?? null,
	});
	const body = comment.body.split('\n').join('\n  ');
	const lines = [location, `  comment — ${body}`];

	// Mirrored in apps/bridge/src/format.js, which its own test pins against this
	// one: an agent that learns to read one line shape must never meet a second.
	if (comment.attachments.length > 0) {
		lines.push(`  attachments — ${comment.attachments.length}`);
	}

	return lines.join('\n');
};

export const formatComments = (comments: Comment[]): string =>
	comments.map(formatComment).join('\n');
