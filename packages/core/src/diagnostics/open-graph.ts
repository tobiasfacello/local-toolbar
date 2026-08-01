import { previewElement } from '../engine/preview.js';
import type { DiagnosticTool, Finding, Severity } from './types.js';

/**
 * What the page claims about itself when something else renders a card for it.
 *
 * Collected from the document rather than fetched, because the point is to
 * check the page you are looking at — including whatever the client rendered
 * after hydration, which a server-side fetch of the same URL would miss.
 */
export interface OpenGraphCard {
	title: string | null;
	description: string | null;
	image: string | null;
	url: string | null;
	type: string | null;
	siteName: string | null;
	twitterCard: string | null;
}

/** Longer than this and every consumer truncates, so the tail is wasted. */
const MAX_TITLE = 60;
const MAX_DESCRIPTION = 200;

const metaFor = (root: ParentNode, name: string): HTMLMetaElement | null =>
	root.querySelector<HTMLMetaElement>(
		`meta[property="${name}"], meta[name="${name}"]`,
	);

const contentOf = (root: ParentNode, name: string): string | null => {
	const value = metaFor(root, name)?.content?.trim();
	return value ? value : null;
};

export const readCard = (root: ParentNode = document): OpenGraphCard => ({
	title: contentOf(root, 'og:title'),
	description: contentOf(root, 'og:description'),
	image: contentOf(root, 'og:image'),
	url: contentOf(root, 'og:url'),
	type: contentOf(root, 'og:type'),
	siteName: contentOf(root, 'og:site_name'),
	twitterCard: contentOf(root, 'twitter:card'),
});

/**
 * Whether a URL is one a scraper on another machine could fetch.
 *
 * The single most common Open Graph mistake, and the one that is invisible
 * locally: a relative `og:image` resolves fine in your browser and not at all
 * for Slack, which has no idea what your origin is.
 */
export const isAbsolute = (value: string): boolean =>
	/^https?:\/\//i.test(value) || value.startsWith('//');

interface Rule {
	id: string;
	tag: string;
	severity: Severity;
	title: string;
	detail: string;
	/** Null when the rule does not apply to this page at all. */
	applies(card: OpenGraphCard): boolean;
}

const RULES: Rule[] = [
	{
		id: 'og-title-missing',
		tag: 'og:title',
		severity: 'serious',
		title: 'og:title: falta el título',
		detail: 'Sin og:title cada consumidor inventa uno desde el <title> o la URL.',
		applies: (card) => card.title === null,
	},
	{
		id: 'og-description-missing',
		tag: 'og:description',
		severity: 'moderate',
		title: 'og:description: falta la descripción',
		detail: 'La tarjeta queda con el título solo, que casi nunca alcanza para un click.',
		applies: (card) => card.description === null,
	},
	{
		id: 'og-image-missing',
		tag: 'og:image',
		severity: 'serious',
		title: 'og:image: falta la imagen',
		detail: 'Sin imagen la tarjeta se degrada a un link de texto en todas las plataformas.',
		applies: (card) => card.image === null,
	},
	{
		id: 'og-image-relative',
		tag: 'og:image',
		severity: 'critical',
		title: 'og:image: la URL es relativa',
		detail:
			'Resuelve bien en tu navegador y no resuelve para el scraper, que no ' +
			'conoce tu origen. Tiene que ser absoluta.',
		applies: (card) => card.image !== null && !isAbsolute(card.image),
	},
	{
		id: 'og-url-relative',
		tag: 'og:url',
		severity: 'serious',
		title: 'og:url: la URL es relativa',
		detail: 'og:url es la URL canónica; relativa no identifica nada fuera de esta máquina.',
		applies: (card) => card.url !== null && !isAbsolute(card.url),
	},
	{
		id: 'og-title-long',
		tag: 'og:title',
		severity: 'minor',
		title: `og:title: más de ${MAX_TITLE} caracteres`,
		detail: 'Se trunca en la mayoría de las plataformas, así que el final se pierde.',
		applies: (card) => (card.title?.length ?? 0) > MAX_TITLE,
	},
	{
		id: 'og-description-long',
		tag: 'og:description',
		severity: 'minor',
		title: `og:description: más de ${MAX_DESCRIPTION} caracteres`,
		detail: 'Se trunca. Lo que importa tiene que entrar antes del corte.',
		applies: (card) => (card.description?.length ?? 0) > MAX_DESCRIPTION,
	},
	{
		id: 'twitter-card-missing',
		tag: 'twitter:card',
		severity: 'minor',
		title: 'twitter:card: sin declarar',
		detail:
			'X cae a `summary`, una tarjeta chica. Con `summary_large_image` la ' +
			'imagen ocupa el ancho completo.',
		applies: (card) => card.image !== null && card.twitterCard === null,
	},
];

const toFindings = (card: OpenGraphCard, root: ParentNode): Finding[] =>
	RULES.filter((rule) => rule.applies(card)).map((rule) => {
		const element = metaFor(root, rule.tag);
		return {
			id: `open-graph:${rule.id}`,
			kind: 'open-graph' as const,
			title: rule.title,
			detail: rule.detail,
			element,
			// A missing tag has no element to preview, so name what is absent
			// rather than leaving the finding without a subject.
			preview: element ? previewElement(element) : `<meta property="${rule.tag}"> — ausente`,
			context: null,
			severity: rule.severity,
			magnitude: null,
			data: { rule: rule.id, tag: rule.tag },
		};
	});

export interface OpenGraphOptions {
	root?: ParentNode;
}

export const createOpenGraphTool = ({
	root = document,
}: OpenGraphOptions = {}): DiagnosticTool => ({
	kind: 'open-graph',
	resolution: 'lazy',
	label: 'Open Graph',

	async start(emit) {
		emit(toFindings(readCard(root), root));
		return () => {};
	},
});

export { toFindings as __toFindings, RULES as __RULES };
