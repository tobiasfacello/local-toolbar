import { isRendered, pageElements } from '../engine/page-elements.js';
import { elementPath, previewElement } from '../engine/preview.js';
import { readBoxModel } from '../measure/box-model.js';
import { rulesSetting } from '../measure/declarations.js';
import { relate } from '../measure/distance.js';
import { readTokens, tokenFor, type TokenIndex } from '../measure/tokens.js';
import { declarationsFor, readStyleRules, type Winner } from '../measure/typography.js';
import type { EdgeSizes, Rect } from '../measure/types.js';
import type { DiagnosticTool, Finding } from './types.js';

/**
 * Below this a difference is a rounding artefact, not a mistake.
 *
 * Sub-pixel offsets come out of transforms, flex distribution and zoom. Nobody
 * typed them and nobody can fix them.
 */
const MIN_OFFSET = 0.5;

/** Above this the two things are not misaligned, they are in different places. */
const MAX_OFFSET = 4;

/**
 * The widest a gap difference can be and still read as a mistake.
 *
 * 22 next to 24 is a typo. 24 next to 80 is a decision. The auditor's whole
 * value depends on not confusing the two — one false positive per three
 * findings and the user switches it off.
 */
const MAX_GAP_DIFFERENCE = 8;

export interface NearMiss {
	edge: string;
	offBy: number;
	indexA: number;
	indexB: number;
}

/** The edges `relate` reports on the axis a horizontal shift moves. */
const HORIZONTAL_EDGES = new Set(['left', 'right', 'center-x']);

/** The edges `relate` reports on the axis a vertical shift moves. */
const VERTICAL_EDGES = new Set(['top', 'bottom', 'center-y']);

/**
 * How many of a container's children get compared pairwise.
 *
 * The comparison is O(n²) `relate` calls and nothing bounded it: a 500-row table
 * is 124,750 of them inside one synchronous scan, which blocks the main thread
 * long enough that `run_audit` answers "still working" about a page that is merely
 * being measured. Thirty-two covers every hand-authored row, grid and nav; past it
 * the population is generated, where a misalignment is one bug repeated rather
 * than five hundred separate findings, and the first thirty-two children carry it
 * as well as all of them do.
 */
export const MAX_COMPARED = 32;

/**
 * At most one horizontal and one vertical finding per pair.
 *
 * Two same-sized siblings shifted a few pixels near-miss on left, right and
 * center-x all at once — that is one problem restated three times, not three,
 * so only the first match within each axis group survives (`relate` yields
 * edges in a fixed order within a group, making the pick deterministic). But
 * the two groups are independent: a pair can share a row origin (left) while
 * also carrying an unrelated vertical margin bug (top), two real problems
 * that happen to fall on the same pair — collapsing across groups, not just
 * within one, would silently drop whichever axis `relate` lists second.
 */
export const nearMissAlignments = (rects: Rect[]): NearMiss[] => {
	const found: NearMiss[] = [];
	const limit = Math.min(rects.length, MAX_COMPARED);
	for (let a = 0; a < limit; a += 1) {
		for (let b = a + 1; b < limit; b += 1) {
			const alignments = relate(rects[a], rects[b], MAX_OFFSET).alignments.filter(
				(alignment) => alignment.offBy >= MIN_OFFSET,
			);
			for (const group of [HORIZONTAL_EDGES, VERTICAL_EDGES]) {
				const primary = alignments.find((alignment) => group.has(alignment.edge));
				if (primary) found.push({ edge: primary.edge, offBy: primary.offBy, indexA: a, indexB: b });
			}
		}
	}
	return found;
};

export interface GapBreak {
	axis: 'horizontal' | 'vertical';
	value: number;
	/** What its neighbours agree on. */
	expected: number;
	index: number;
}

/**
 * Gaps between consecutive siblings that break an otherwise uniform run.
 *
 * "Expected" is the most common gap rather than the mean: a single wrong value
 * drags a mean, and then every gap looks slightly wrong.
 *
 * One norm per axis, never one across both. A grid or a wrapped flex row with
 * `gap: 24px 20px` alternates 24 down and 20 across; a mode drawn from the
 * mixed population picks whichever is more numerous, and every gap on the other
 * axis then reports as a break of 4 — a `serious` finding on a deliberate,
 * extremely common layout. The `frequency >= 2` floor is per axis for the same
 * reason: two gaps on one axis are not made a norm by a third on the other.
 */
export const inconsistentGaps = (rects: Rect[]): GapBreak[] => {
	if (rects.length < 3) return [];

	const gaps: Array<{ axis: GapBreak['axis']; value: number; index: number }> = [];
	for (let index = 0; index < rects.length - 1; index += 1) {
		const relation = relate(rects[index], rects[index + 1]);
		const gap = relation.vertical ?? relation.horizontal;
		if (gap) gaps.push({ axis: gap.axis, value: Math.round(gap.value), index });
	}
	if (gaps.length < 2) return [];

	const breaks: GapBreak[] = [];
	for (const axis of ['horizontal', 'vertical'] as const) {
		const onAxis = gaps.filter((gap) => gap.axis === axis);
		if (onAxis.length < 2) continue;

		const counts = new Map<number, number>();
		for (const gap of onAxis) counts.set(gap.value, (counts.get(gap.value) ?? 0) + 1);
		const [expected, frequency] = [...counts].sort((a, b) => b[1] - a[1])[0];
		// Nothing is the norm if the most common value only appears once.
		if (frequency < 2) continue;

		for (const gap of onAxis) {
			const difference = Math.abs(gap.value - expected);
			if (difference > 0 && difference < MAX_GAP_DIFFERENCE) {
				breaks.push({ axis, value: gap.value, expected, index: gap.index });
			}
		}
	}
	// Back into sibling order, so the panel reads down the container the way the
	// user does rather than by whichever axis was walked first.
	return breaks.sort((a, b) => a.index - b.index);
};

export interface OffScale {
	side: keyof EdgeSizes;
	property: 'padding' | 'margin';
	value: string;
}

/**
 * Below this an edge is not a spacing decision.
 *
 * What it excludes is not authored at all: the 1px and 2px padding a user agent
 * gives form controls, and the hairline offsets borders and rounding leave
 * behind. Measuring those against a token scale produces a finding that is
 * literally true and useless — thirteen of the fourteen false positives one
 * playground page produced were exactly this. `nearMissAlignments` draws the
 * same line with `MIN_SIZE` and `MIN_OFFSET`.
 *
 * Unconditional, including on a page whose own scale reaches below it. The
 * alternative — floor only while no declared token is smaller — buys the
 * ability to report a 1px miss against a `--space-1: 2px`, the least
 * actionable finding this auditor can make, and pays for it by re-admitting
 * every user-agent default on every page that happens to declare one small
 * token.
 */
const MIN_EDGE = 4;

/** The eight edges this check reads, spelled as a declaration would name them. */
export const EDGE_PROPERTIES = (['padding', 'margin'] as const).flatMap((property) =>
	(['top', 'right', 'bottom', 'left'] as const).map((side) => `${property}-${side}`),
);

/**
 * The values `auto` resolves to are the layout's, not a decision.
 *
 * `margin: 0 auto` computes to whatever half the leftover space happens to be —
 * 70px on a Bootstrap container, 192px on a centred Tailwind `main` — and
 * measuring that against a spacing scale measures the viewport. The inherit
 * family is here for the same reason: the number comes from somewhere else.
 */
const NOT_A_LENGTH = new Set(['auto', 'inherit', 'initial', 'unset', 'revert', 'revert-layer']);

/**
 * Edge values a declaration on this element wrote by hand, and that correspond
 * to no token.
 *
 * The winning declaration decides most of it, and that is the question this check
 * used to get wrong by not asking: an edge with no winner is not declared here at
 * all — a user-agent padding, a browser's own heading margin — and an edge whose
 * winner names a token came *through* the scale, whatever the resulting number
 * looks like. Only a declaration that named nothing is a value somebody typed.
 *
 * That is what lets this be correct on a generated scale rather than merely
 * silent. Tailwind v4 declares one `--spacing: 0.25rem` and writes every utility
 * as `calc(var(--spacing) * 4)`, so there is no `--space-4` for 16px to match
 * and the reverse index answers nothing for values that are perfectly on scale.
 * Asked through `via`, the same declaration names `--spacing` and there is
 * simply nothing to report — while `p-[13px]` compiles to a literal `padding:
 * 13px`, names nothing, and is still caught.
 *
 * Silent when the page declares no tokens at all: without a scale there is
 * nothing to be off, and reporting every padding on an unstyled page would bury
 * the findings that mean something.
 */
export const offScaleValues = (
	edges: EdgeSizes,
	property: 'padding' | 'margin',
	index: TokenIndex,
	winners: Map<string, Winner>,
): OffScale[] => {
	if (index.byValue.size === 0) return [];
	const found: OffScale[] = [];
	for (const side of ['top', 'right', 'bottom', 'left'] as const) {
		// Undeclared, declared through a token, or declared as a keyword: in none of
		// the three is there a number on this element for anybody to change.
		const winner = winners.get(`${property}-${side}`);
		if (!winner || winner.token !== null || NOT_A_LENGTH.has(winner.value)) continue;
		const size = edges[side];
		// Magnitude, not the signed value: a negative margin is as deliberate as
		// a positive one, and only its size says whether anybody chose it.
		if (Math.abs(size) < MIN_EDGE) continue;
		// The same policy applied to the lookup, which is where it was being
		// contradicted: `byValue` holds `24px`, so a `margin-left: -24px` pulled
		// from a declared `--space-6` was queried as `-24px`, matched nothing and
		// was reported off-scale. The finding still quotes what the CSS says — the
		// index is asked about the size, the reader is told about the value.
		if (tokenFor(index, `${Math.abs(size)}px`, property) === null) {
			found.push({ side, property, value: `${size}px` });
		}
	}
	return found;
};

/** Distributions where unequal gaps are the point, not a mistake. */
const SPREAD = new Set(['space-between', 'space-around', 'space-evenly']);

export interface LayoutOptions {
	/** Excluded from the walk: the overlay must not audit itself. */
	excludeHost: Element;
	view?: Window;
	/**
	 * Told what this scan could not judge, in the user's language.
	 *
	 * Not "layout failed": alignment and gaps are still measured and still
	 * reported. It is the one part of the audit that went quiet, and a zero
	 * nobody can explain is indistinguishable from a dead auditor.
	 */
	onSuppressed?: (reason: string) => void;
}

const toRect = (element: Element): Rect => {
	const measured = element.getBoundingClientRect();
	return { left: measured.left, top: measured.top, width: measured.width, height: measured.height };
};

/**
 * Below this an element is decorative — a hairline divider, an icon glyph —
 * rather than something laid out to line up with its siblings.
 */
const MIN_SIZE = 8;

export const createLayoutTool = ({
	excludeHost,
	view = window,
	onSuppressed,
}: LayoutOptions): DiagnosticTool => ({
	kind: 'layout',
	resolution: 'lazy',
	label: 'Layout',

	async start(emit) {
		const scan = (): void => {
			const index = readTokens(view.document, view);
			// Collected rather than announced one at a time: `markUnavailable` holds
			// one reason per tool, so a second call would silently replace the first
			// on a page that hits both.
			const suppressed: string[] = [];
			const findings: Finding[] = [];
			let crowded = 0;

			for (const container of pageElements(view.document.body, excludeHost)) {
				const children = Array.from(container.children).filter((child) => {
					if (excludeHost.contains(child)) return false;
					const rect = child.getBoundingClientRect();
					return rect.width >= MIN_SIZE && rect.height >= MIN_SIZE;
				});
				if (children.length < 2) continue;
				if (children.length > MAX_COMPARED) crowded += 1;

				const rects = children.map(toRect);

				for (const miss of nearMissAlignments(rects)) {
					const element = children[miss.indexB];
					findings.push({
						// Both elements, because the finding is about the pair: the same
						// element near-misses several siblings on the same edge, and the
						// container it happens to sit in is not what identifies either.
						id: `layout:align:${miss.edge}:${elementPath(children[miss.indexA])}:${elementPath(element)}`,
						kind: 'layout',
						title: `Alineación por ${miss.offBy}px`,
						detail:
							`Este elemento y su hermano casi alinean por ${miss.edge}, pero ` +
							`están a ${miss.offBy}px. Una diferencia tan chica casi nunca es deliberada.`,
						element,
						preview: previewElement(element),
						context: null,
						severity: 'serious',
						magnitude: miss.offBy,
						data: miss,
					});
				}

				const distribution = view.getComputedStyle(container).justifyContent;
				if (!SPREAD.has(distribution)) {
					for (const gap of inconsistentGaps(rects)) {
						const element = children[gap.index + 1];
						findings.push({
							id: `layout:gap:${elementPath(element)}`,
							kind: 'layout',
							title: `Separación de ${gap.value}px entre ${gap.expected}px`,
							detail:
								`Los hermanos de este contenedor están separados por ${gap.expected}px, ` +
								`y este por ${gap.value}px.`,
							element,
							preview: previewElement(element),
							context: null,
							severity: 'serious',
							magnitude: Math.abs(gap.value - gap.expected),
							data: gap,
						});
					}
				}

			}

			// Only the rules that set an edge at all, filtered once, because the
			// question below is asked of every rendered element and most of a real
			// stylesheet has nothing to say about spacing.
			const edgeRules = rulesSetting(readStyleRules(view.document, view), EDGE_PROPERTIES);

			// A pass of its own, over every rendered element rather than over the
			// children of containers that qualified for the pairwise comparison
			// above. Nested inside that loop, `children.length < 2` and
			// `MIN_SIZE >= 8` silently excluded an only child and every small element
			// from what is meant to be a per-element check — a spacing decision is
			// one whether or not the element has a sibling to line up with.
			for (const element of pageElements(view.document.body, excludeHost)) {
				if (!isRendered(element)) continue;
				// What the page's own CSS says about this element's edges, which is what
				// separates a spacing decision from the `16px` a browser gives a `<p>`,
				// the `40px` it gives a list, or a value that came through a token.
				const { winners } = declarationsFor(element, edgeRules, EDGE_PROPERTIES, false);
				if (winners.size === 0) continue;
				const box = readBoxModel(element, view);
				for (const off of [
					...offScaleValues(box.edges.padding, 'padding', index, winners),
					...offScaleValues(box.edges.margin, 'margin', index, winners),
				]) {
					findings.push({
						id: `layout:scale:${off.property}:${off.side}:${elementPath(element)}`,
						kind: 'layout',
						title: `${off.property}-${off.side}: ${off.value} fuera de la escala`,
						detail: `${off.value} no corresponde a ningún token declarado en la página.`,
						element,
						preview: previewElement(element),
						context: null,
						severity: 'minor',
						magnitude: null,
						data: off,
					});
				}
			}

			if (crowded > 0) {
				suppressed.push(
					`comparó sólo los primeros ${MAX_COMPARED} hermanos en ${crowded} ` +
						`contenedor${crowded === 1 ? '' : 'es'}: la comparación es de a pares, ` +
						`y sin tope una lista larga congela la pestaña`,
				);
			}
			if (suppressed.length > 0) onSuppressed?.(suppressed.join('; '));

			emit(findings);
		};

		scan();
		return () => {};
	},
});
