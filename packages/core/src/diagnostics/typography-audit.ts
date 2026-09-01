import { previewElement } from '../engine/preview.js';
import { readTokens } from '../measure/tokens.js';
import { readTypography } from '../measure/typography.js';
import type { DiagnosticTool, Finding } from './types.js';

/** Two sizes this close are a mistake, not a step in a scale. */
const MAX_SIZE_CLASH = 2;

/** Past this, a page has no typographic system left to speak of. */
const MAX_FAMILIES = 3;

export interface SizeClash {
	a: number;
	b: number;
}

/**
 * Distinct sizes that sit within `MAX_SIZE_CLASH` of a neighbour once sorted.
 *
 * Sorting and deduping first is what turns "every pair of nearby elements"
 * into "every pair of nearby values" — the same clash between two sizes used
 * by ten elements each is one finding, not a hundred.
 */
export const nearMissSizes = (sizes: number[]): SizeClash[] => {
	const distinct = [...new Set(sizes)].sort((a, b) => a - b);
	const found: SizeClash[] = [];
	for (let index = 0; index < distinct.length - 1; index += 1) {
		const difference = distinct[index + 1] - distinct[index];
		if (difference > 0 && difference <= MAX_SIZE_CLASH) {
			found.push({ a: distinct[index], b: distinct[index + 1] });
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
			const index = readTokens(view.document);
			const findings: Finding[] = [];
			const sizes: number[] = [];
			const families: string[] = [];

			for (const element of Array.from(view.document.body.querySelectorAll('*'))) {
				if (excludeHost.contains(element)) continue;
				if (!hasOwnText(element)) continue;

				const type = readTypography(element, index, view);
				const size = Number.parseFloat(type.fontSize.value);
				if (Number.isFinite(size)) sizes.push(size);
				families.push(primaryFamily(type.fontFamily.value));

				if (type.fontSize.matches) {
					findings.push({
						id: `type:token:${previewElement(element)}`,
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

			for (const clash of nearMissSizes(sizes)) {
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
