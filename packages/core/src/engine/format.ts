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
