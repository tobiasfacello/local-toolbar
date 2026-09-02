import { createEffect, onCleanup, type Accessor } from 'solid-js';
import type { Finding } from '../diagnostics/types.js';
import type { OpenGraphCard } from '../diagnostics/open-graph.js';
import { element } from './dom.js';
import { icon } from './icons.js';

/** Which sheet is on screen. Only one at a time: they are all modal. */
export type Panel = 'none' | 'open-graph' | 'palette' | 'inspect' | 'findings';

export interface PanelsSource {
	panel: Accessor<Panel>;
	close: () => void;
	card: Accessor<OpenGraphCard | null>;
	findings: Accessor<Finding[]>;
	/** Message shown briefly when the toolbar is switched off. */
	toast: Accessor<string | null>;
}

/** The origin a card would be attributed to, as consumers display it. */
const hostOf = (card: OpenGraphCard): string => {
	try {
		return new URL(card.url ?? location.href).host.toUpperCase();
	} catch {
		return location.host.toUpperCase();
	}
};

export const createPanelsView = (source: PanelsSource, root: ShadowRoot) => {
	const closeButton = (): HTMLButtonElement => {
		const button = element('button', 'lt-icon-button');
		button.type = 'button';
		button.innerHTML = icon('close');
		button.setAttribute('aria-label', 'Cerrar');
		button.addEventListener('click', source.close);
		return button;
	};

	// ------------------------------------------------------------ open graph
	const openGraph = element('div', 'lt-sheet');
	openGraph.hidden = true;
	openGraph.setAttribute('role', 'dialog');
	const ogHead = element('div', 'lt-sheet-head');
	ogHead.append(element('h2', 'lt-sheet-title', 'Open Graph'), closeButton());

	const card = element('div', 'lt-og');
	const image = element('img', 'lt-og-image');
	image.alt = 'og:image';
	const noImage = element('div', 'lt-og-empty', 'sin og:image');
	const host = element('div', 'lt-og-host');
	const title = element('p', 'lt-og-title');
	const description = element('p', 'lt-og-description');
	card.append(image, noImage, host, title, description);

	const issues = element('ul', 'lt-issues');
	const clean = element('p', 'lt-note', 'Sin problemas: la tarjeta está completa.');
	openGraph.append(ogHead, card, issues, clean);

	// ----------------------------------------------------------------- toast
	const toast = element('div', 'lt-toast');
	toast.hidden = true;

	root.append(openGraph, toast);

	createEffect(() => {
		const panel = source.panel();
		openGraph.hidden = panel !== 'open-graph';
	});

	createEffect(() => {
		if (source.panel() !== 'open-graph') return;
		const value = source.card();
		if (!value) return;

		const hasImage = Boolean(value.image);
		image.hidden = !hasImage;
		noImage.hidden = hasImage;
		if (hasImage && value.image) image.src = value.image;
		else image.removeAttribute('src');

		host.textContent = hostOf(value);
		// The fallbacks name what a consumer would do, rather than leaving a blank
		// line that reads as "this is fine".
		title.textContent = value.title ?? '(sin og:title — se usará el <title>)';
		description.textContent = value.description ?? '(sin og:description)';
	});

	createEffect(() => {
		if (source.panel() !== 'open-graph') return;
		const found = source.findings();
		issues.replaceChildren();
		clean.hidden = found.length > 0;

		for (const finding of found) {
			const row = element('li', 'lt-issue');
			const badge = element('span', 'lt-badge', finding.severity ?? 'info');
			if (finding.severity) badge.dataset.severity = finding.severity;
			const body = element('div');
			body.append(
				element('div', undefined, finding.title),
				element('div', 'lt-issue-detail', finding.detail),
			);
			row.append(badge, body);
			issues.append(row);
		}
	});

	createEffect(() => {
		const message = source.toast();
		toast.hidden = message === null;
		if (message) toast.textContent = message;
	});

	onCleanup(() => {
		openGraph.remove();
		toast.remove();
	});
};
