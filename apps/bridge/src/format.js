/**
 * Renders a comment the way the overlay renders a pick.
 *
 * Deliberately a copy of `formatComment` from the core package rather than an
 * import: core builds to a browser bundle that pulls in Solid and bippy, and
 * this process has no DOM. The shared thing is the output format, not the code,
 * so it is pinned by a test on both sides — an agent that learns to read one
 * line shape must never receive a second.
 */

/** Mirrors `normalizeFilePath` in packages/core/src/engine/paths.ts. */
const normalizeFilePath = (fileName) => {
	const withoutQuery = fileName.split('?')[0];
	return withoutQuery.startsWith('/@fs/') ? withoutQuery.slice('/@fs'.length) : withoutQuery;
};

const formatSource = (source) => {
	const parts = [normalizeFilePath(source.fileName)];
	if (source.lineNumber !== undefined) parts.push(String(source.lineNumber));
	if (source.lineNumber !== undefined && source.columnNumber !== undefined) {
		parts.push(String(source.columnNumber));
	}
	return parts.join(':');
};

export const formatComment = (comment) => {
	const location = comment.location ?? {};
	const head =
		location.componentName && location.source
			? `[${comment.preview} in ${location.componentName}` +
				`${location.listItemKey == null ? '' : ` (key="${location.listItemKey}")`}` +
				` (at ${formatSource(location.source)})]`
			: `[${comment.preview} — no React source available]`;
	const body = String(comment.body).split('\n').join('\n  ');
	const lines = [head, `  comment — ${body}`];

	// A count, not the paths. A listing should not make an agent read locations
	// it may have no interest in; get_comment is where the paths belong.
	const count = (comment.attachments ?? []).length;
	if (count > 0) lines.push(`  attachments — ${count}`);

	return lines.join('\n');
};

export const formatComments = (comments) => comments.map(formatComment).join('\n');
