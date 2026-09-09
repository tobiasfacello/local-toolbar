import { pageElements, rendersText } from '../engine/page-elements.js';
import { elementPath, previewElement } from '../engine/preview.js';
import { readTokens } from '../measure/tokens.js';
import { readStyleRules, readTypography } from '../measure/typography.js';
import type { DiagnosticTool, Finding } from './types.js';

/**
 * The first difference that is a step in a scale rather than a mistake, on a page
 * whose root font size is the browser default.
 *
 * Exclusive, so only a 1px difference is a clash. 2px is the smallest step
 * three major systems deliberately take — Tailwind's `text-sm`/`text-base`,
 * Bootstrap's and Material's 14/16 — so a 2px difference cannot be evidence
 * of a mistake, and reporting it turned every correct type scale into four
 * findings. What is left is the class this exists for: 15px typed for 16px.
 */
const MAX_SIZE_CLASH = 2;

/**
 * The rem basis that threshold was calibrated against, and what it is scaled by
 * on a page that sets another.
 *
 * A type scale is authored in rem while this compares computed px, so an absolute
 * threshold means a different thing on every page. Under the
 * `html { font-size: 62.5% }` convention Tailwind's small end computes to
 * 7.5 / 8.75 / 10 / 11.25px, four adjacent pairs exactly 1.25px apart, and an
 * absolute 2px called every one of them a clash — a correct scale reported as
 * four defects. Read relatively the threshold says the same thing everywhere:
 * a difference smaller than an eighth of the root font size is not a step
 * anybody took. It is 2px at a 16px root and 1.25px at 10.
 */
const REFERENCE_ROOT = 16;

/** Past this, a page has no typographic system left to speak of. */
const MAX_FAMILIES = 3;

export interface SizeClash {
	a: number;
	b: number;
}

/**
 * Pairs of sizes that sit closer than `MAX_SIZE_CLASH` to a neighbour once
 * sorted.
 *
 * Sorting alone already turns "every pair of nearby elements" into "every
 * pair of nearby values": equal sizes sort next to each other with a
 * difference of zero, and the `difference > 0` guard skips those — so the
 * same clash used by ten elements each still produces one finding, not a
 * hundred, with no separate dedup step needed.
 */
export const nearMissSizes = (sizes: number[], rootFontSize = REFERENCE_ROOT): SizeClash[] => {
	const limit = (MAX_SIZE_CLASH * rootFontSize) / REFERENCE_ROOT;
	const sorted = [...sizes].sort((a, b) => a - b);
	const found: SizeClash[] = [];
	for (let index = 0; index < sorted.length - 1; index += 1) {
		const difference = sorted[index + 1] - sorted[index];
		if (difference > 0 && difference < limit) {
			found.push({ a: sorted[index], b: sorted[index + 1] });
		}
	}
	return found;
};

/** Every distinct family, once the page names more than `MAX_FAMILIES` of them. */
export const familySprawl = (families: string[]): string[] => {
	const distinct = [...new Set(families)];
	return distinct.length > MAX_FAMILIES ? distinct : [];
};

export interface TypographyOptions {
	/** Excluded from the walk: the overlay must not audit itself. */
	excludeHost: Element;
	view?: Window;
}

/** Elements whose own text makes them worth measuring. */
const hasOwnText = (element: Element): boolean =>
	Array.from(element.childNodes).some(
		(node) => node.nodeType === Node.TEXT_NODE && (node.nodeValue?.trim().length ?? 0) > 0,
	);

/** `font-family: Inter, system-ui, sans-serif` → `Inter`. */
const primaryFamily = (value: string): string => value.split(',')[0].trim().replace(/^['"]|['"]$/g, '');

export const createTypographyTool = ({
	excludeHost,
	view = window,
}: TypographyOptions): DiagnosticTool => ({
	kind: 'typography',
	resolution: 'lazy',
	label: 'Tipografía',

	async start(emit) {
		const scan = (): void => {
			const index = readTokens(view.document, view);
			const root = Number.parseFloat(view.getComputedStyle(view.document.documentElement).fontSize);
			const rootFontSize = Number.isFinite(root) ? root : REFERENCE_ROOT;
			// Flattened once per scan, not once per element: `readTypography` would
			// otherwise re-walk every stylesheet for every texted element on the
			// page, which on a real stylesheet is millions of selector matches.
			const rules = readStyleRules(view.document, view);
			const findings: Finding[] = [];
			const sizes: number[] = [];
			const families: string[] = [];

			for (const element of pageElements(view.document.body, excludeHost)) {
				if (!hasOwnText(element) || !rendersText(element)) continue;

				const type = readTypography(element, index, view, rules);
				const size = Number.parseFloat(type.fontSize.value);
				if (Number.isFinite(size)) sizes.push(size);
				families.push(primaryFamily(type.fontFamily.value));

				if (type.fontSize.matches) {
					findings.push({
						id: `type:token:${elementPath(element)}`,
						kind: 'typography',
						title: `font-size ${type.fontSize.value} debería ser var(${type.fontSize.matches})`,
						detail:
							`El valor está escrito a mano y existe ${type.fontSize.matches} con ` +
							`exactamente ese valor. Un cambio en el token no va a alcanzar a este elemento.`,
						element,
						preview: previewElement(element),
						context: null,
						severity: 'moderate',
						magnitude: null,
						data: { property: 'font-size', token: type.fontSize.matches },
					});
				}
			}

			for (const clash of nearMissSizes(sizes, rootFontSize)) {
				findings.push({
					id: `type:clash:${clash.a}:${clash.b}`,
					kind: 'typography',
					title: `La página usa ${clash.a}px y ${clash.b}px`,
					detail:
						`Dos tamaños a ${clash.b - clash.a}px de distancia no se distinguen a simple ` +
						`vista. Probablemente uno de los dos quiso ser el otro.`,
					element: null,
					preview: `${clash.a}px / ${clash.b}px`,
					context: null,
					severity: 'moderate',
					magnitude: null,
					data: clash,
				});
			}

			const sprawl = familySprawl(families);
			if (sprawl.length > 0) {
				findings.push({
					id: 'type:sprawl',
					kind: 'typography',
					title: `${sprawl.length} familias tipográficas en la página`,
					detail: sprawl.join(', '),
					element: null,
					preview: sprawl.slice(0, 3).join(', '),
					context: null,
					severity: 'minor',
					magnitude: null,
					data: { families: sprawl },
				});
			}

			emit(findings);
		};

		scan();
		return () => {};
	},
});
