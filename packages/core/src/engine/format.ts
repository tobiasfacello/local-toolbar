import type { Comment } from '../comments/types.js';
import type { Finding } from '../diagnostics/types.js';
import type { ColorReading } from '../measure/color.js';
import type { Guide } from '../measure/guides.js';
import type { BoxModel, EdgeSizes, Gap } from '../measure/types.js';
import type { Typography } from '../measure/typography.js';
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
 *
 * `detail` is the half that says what to do about it — axe's explanation and its
 * link to the guideline, the token the spacing missed. It crossed to the agent in
 * `toAgentFinding` and was then dropped by every renderer on both sides, so the
 * agent was handed `image-alt: Images must have alternate text` and had to know
 * the rest already. Omitted when empty rather than left as a bare dash: the
 * auditors that measure a quantity have nothing to add to their own title.
 */
export const formatFinding = (finding: Finding): string => {
	const location = finding.context
		? formatContext(finding.context)
		: `[${finding.preview} — no React source available]`;
	const qualifier = finding.severity ? ` ${finding.severity}` : '';
	const lines = [location, `  ${finding.kind}${qualifier} — ${finding.title}`];
	// Indented through its continuation lines, the way a comment body already is:
	// axe's own detail carries a newline before the guideline link, and an
	// unindented second line reads as the start of the next finding.
	if (finding.detail) lines.push(`  detail — ${finding.detail.split('\n').join('\n  ')}`);
	return lines.join('\n');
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

export interface Measurement {
	location: LocationParts;
	box: BoxModel;
	typography: Typography | null;
	color: ColorReading | null;
	/** The gap to a second element, when one was picked to compare against. */
	relation: { gap: Gap; to: string } | null;
}

const round = (value: number): number => Math.round(value * 10) / 10;

/**
 * Padding cannot go negative — an invalid declaration is simply ignored — so
 * only margin ever needs this. The drawn band (`box-model.ts`'s `outward`)
 * necessarily shows the *magnitude*, same as a positive margin would; this
 * text is the one place precise enough to say what the band cannot: that the
 * box overlaps a neighbour here instead of reserving space from it.
 */
const OVERLAP_NOTE = ' (se superpone)';
const overlapNote = (property: string, ...values: number[]): string =>
	property === 'margin' && values.some((value) => value < 0) ? OVERLAP_NOTE : '';

/**
 * Names an edge set the way CSS shorthand does when it can, side by side when
 * it cannot.
 *
 * `padding 12px 24px` is what someone would type; four numbers that happen to
 * pair up would make a reader check whether they do. A zero side is excluded
 * from that pairing on purpose — `margin-top 16px, margin-bottom 16px` says
 * there is no margin on the other axis, where `margin 16px 0px` would leave
 * the reader to notice the 0 means that.
 */
const describeEdges = (edges: EdgeSizes, property: string): string[] => {
	const { top, right, bottom, left } = edges;
	if (top === 0 && right === 0 && bottom === 0 && left === 0) return [];
	if (top !== 0 && right !== 0 && top === bottom && left === right) {
		const base = top === left ? `${property} ${round(top)}px` : `${property} ${round(top)}px ${round(left)}px`;
		return [`${base}${overlapNote(property, top, left)}`];
	}
	return (['top', 'right', 'bottom', 'left'] as const)
		.filter((side) => edges[side] !== 0)
		.map((side) => `${property}-${side} ${round(edges[side])}px${overlapNote(property, edges[side])}`);
};

/** The five measured properties, in the order the type line reads them. */
const TYPOGRAPHY_FIELDS = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing'] as const;

const describeTypography = (type: Typography): string[] => {
	const family = type.fontFamily.value.split(',')[0].trim().replace(/^['"]|['"]$/g, '');
	const tokens = [type.fontSize.via, type.fontWeight.via, type.lineHeight.via]
		.filter((name): name is string => name !== null)
		.map((name) => `var(${name})`);
	const suffix = tokens.length > 0 ? ` (${tokens.join(', ')})` : '';
	const lines = [
		`  type — ${family} ${type.fontSize.value}/${type.lineHeight.value} ${type.fontWeight.value}${suffix}`,
	];

	// One line per hardcoded property, not one line for the element: an agent
	// reading a single measurement should not have to cross-reference the
	// scale to know which of the five properties is the one somebody typed by
	// hand.
	for (const field of TYPOGRAPHY_FIELDS) {
		const entry = type[field];
		if (entry.matches) lines.push(`  token — ${entry.value} está hardcodeado; existe var(${entry.matches})`);
	}
	return lines;
};

export const formatMeasurement = (measurement: Measurement): string => {
	const lines = [formatContext(measurement.location)];

	const size = `${round(measurement.box.border.width)}×${round(measurement.box.border.height)}`;
	const box = [
		size,
		...describeEdges(measurement.box.edges.padding, 'padding'),
		...describeEdges(measurement.box.edges.margin, 'margin'),
	];
	lines.push(`  box — ${box.join(', ')}`);

	if (measurement.typography) lines.push(...describeTypography(measurement.typography));

	if (measurement.color) {
		const { foreground, background, contrast, unresolved } = measurement.color;
		// No ratio at all rather than a ratio against a background that is not on
		// screen: an agent handed `#ffffff sobre #ffffff (1:1)` for white text on a
		// gradient hero goes and fixes a failure that does not exist. Whichever
		// side did resolve is still worth reporting, so it rides along.
		if (contrast === null) {
			const known = [foreground && `texto ${foreground}`, background && `fondo ${background}`]
				.filter(Boolean)
				.join(', ');
			lines.push(`  color — sin contraste: ${unresolved}${known ? ` (${known})` : ''}`);
		} else {
			lines.push(`  color — ${foreground} sobre ${background} (${round(contrast)}:1)`);
		}
	}

	if (measurement.relation) {
		const { gap, to } = measurement.relation;
		lines.push(`  gap — ${round(gap.value)}px ${gap.axis === 'vertical' ? 'a' : 'de'} ${to}`);
	}

	return lines.join('\n');
};

/**
 * Renders a guide as which elements honour it, not merely where it sits.
 *
 * A guide is a claim a human made about alignment — "these should line up
 * here" — and the elements that meet it are just a count, because there is
 * nothing to act on there. The ones that miss are the point: each gets its
 * own location line, because that miss is exactly the edit an agent needs to
 * make.
 *
 * The offset reads as part of the same location note, not a second line, so
 * it goes inside `formatContext`'s own bracket rather than after it — the
 * same idiom `formatContext`'s own degraded branch already uses to tuck an
 * explanation in there instead of opening a new line for it.
 *
 * With the direction, not only the distance: `guideOffset` signs its answer
 * because "3px" alone leaves an agent unable to tell whether the element has to
 * move towards the line or away from it, which is the whole edit being asked for.
 */
export const formatGuide = (
	guide: Guide,
	along: Array<{ location: LocationParts; offBy: number }>,
): string => {
	const aligned = along.filter((entry) => entry.offBy === 0);
	const missed = along.filter((entry) => entry.offBy !== 0);
	const [before, after] =
		guide.orientation === 'vertical'
			? ['a la izquierda', 'a la derecha']
			: ['arriba', 'abajo'];

	const lines = [
		`guide ${guide.orientation} @ ${round(guide.position)}px`,
		aligned.length === 1 ? '1 elemento alinea' : `${aligned.length} elementos alinean`,
	];

	for (const entry of missed) {
		const location = formatContext(entry.location);
		const side = entry.offBy < 0 ? before : after;
		lines.push(`  ${location.slice(0, -1)} está a ${round(Math.abs(entry.offBy))}px ${side}]`);
	}

	return lines.join('\n');
};
