import { createEffect, onCleanup, type Accessor } from 'solid-js';
import type { Finding } from '../diagnostics/types.js';
import type { OpenGraphCard } from '../diagnostics/open-graph.js';
import { SHORTCUTS } from '../settings.js';
import { icon } from './icons.js';

/** Which sheet is on screen. Only one at a time: they are all modal. */
export type Panel = 'none' | 'shortcuts' | 'open-graph';

export interface PanelsSource {
	panel: Accessor<Panel>;
	close: () => void;
	card: Accessor<OpenGraphCard | null>;
	findings: Accessor<Finding[]>;
	/** Message shown briefly when the toolbar is switched off. */
	toast: Accessor<string | null>;
	/**
	 * Turning the toolbar off lives in the shortcuts sheet on purpose.
	 *
	 * The recording is explicit that no dropdown is needed, but an action with no
	 * surface at all is one nobody finds. The panel that explains the toolbar is
	 * the honest place to also let you switch it off — and to show the one
	 * shortcut that brings it back.
	 */
	disableForSession: () => void;
	disableForOrigin: () => void;
}

const element = <K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className?: string,
	text?: string,
): HTMLElementTagNameMap[K] => {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
};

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

	// ------------------------------------------------------------- shortcuts
	const shortcuts = element('div', 'lt-sheet');
	shortcuts.hidden = true;
	shortcuts.setAttribute('role', 'dialog');
	const shortcutsHead = element('div', 'lt-sheet-head');
	shortcutsHead.append(element('h2', 'lt-sheet-title', 'Atajos'), closeButton());
	const keys = element('dl', 'lt-keys');
	for (const entry of SHORTCUTS) {
		keys.append(element('dt', undefined, entry.keys), element('dd', undefined, entry.action));
	}

	const offRow = element('div', 'lt-actions');
	const offSession = element('button', 'lt-button', 'Deshabilitar en esta sesión');
	offSession.type = 'button';
	offSession.addEventListener('click', source.disableForSession);
	const offOrigin = element('button', 'lt-button', `Deshabilitar en ${location.host}`);
	offOrigin.type = 'button';
	offOrigin.addEventListener('click', source.disableForOrigin);
	offRow.append(offSession, offOrigin);

	const offNote = element(
		'p',
		'lt-note',
		'Alt+Shift+L la vuelve a habilitar, incluso estando apagada.',
	);
	shortcuts.append(shortcutsHead, keys, offRow, offNote);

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

	root.append(shortcuts, openGraph, toast);

	createEffect(() => {
		const panel = source.panel();
		shortcuts.hidden = panel !== 'shortcuts';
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
		offSession.removeEventListener('click', source.disableForSession);
		offOrigin.removeEventListener('click', source.disableForOrigin);
		shortcuts.remove();
		openGraph.remove();
		toast.remove();
	});
};
