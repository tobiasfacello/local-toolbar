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

/**
 * The bracketed location line every one of this file's formatters opens
 * with — mirrors `formatContext` in packages/core/src/engine/format.ts, for
 * the same reason the file header gives: one output format, two copies of it.
 */
const formatHead = (preview, location) => {
	const loc = location ?? {};
	return loc.componentName && loc.source
		? `[${preview} in ${loc.componentName}` +
			`${loc.listItemKey == null ? '' : ` (key="${loc.listItemKey}")`}` +
			` (at ${formatSource(loc.source)})]`
		: `[${preview} — no React source available]`;
};

export const formatComment = (comment) => {
	const head = formatHead(comment.preview, comment.location);
	const body = String(comment.body).split('\n').join('\n  ');
	const lines = [head, `  comment — ${body}`];

	// A count, not the paths. A listing should not make an agent read locations
	// it may have no interest in; get_comment is where the paths belong.
	const count = (comment.attachments ?? []).length;
	if (count > 0) lines.push(`  attachments — ${count}`);

	return lines.join('\n');
};

export const formatComments = (comments) => comments.map(formatComment).join('\n');

/**
 * Renders one finding, mirroring `formatFinding` in
 * packages/core/src/engine/format.ts.
 *
 * The wire shape it reads differs from that module's own input: over the wire
 * `location` is always present (`LocationParts`, never a live
 * `ResolvedContext`), and the degraded "no React source available" case is
 * already folded into it by `toAgentFinding` in bootstrap.ts rather than
 * signalled by a null `context`. `formatHead` above takes both shapes because
 * it only ever looks at `componentName`/`source`/`listItemKey`, which line up
 * either way.
 */
export const formatFinding = (finding) => {
	const head = formatHead(finding.location?.preview, finding.location);
	const qualifier = finding.severity ? ` ${finding.severity}` : '';
	const lines = [head, `  ${finding.kind}${qualifier} — ${finding.title}`];
	// The half that says what to do about it, which `toAgentFinding` has always
	// put on the wire and no renderer on either side ever read. Indented through
	// its continuation lines like a comment body: axe's detail carries a newline
	// before the guideline link, and an unindented second line reads as the start
	// of the next finding.
	if (finding.detail) lines.push(`  detail — ${String(finding.detail).split('\n').join('\n  ')}`);
	return lines.join('\n');
};

export const formatFindings = (findings) => findings.map(formatFinding).join('\n');
