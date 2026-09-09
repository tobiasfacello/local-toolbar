import { createEffect, onCleanup, type Accessor } from 'solid-js';
import { element } from './dom.js';
import { icon } from './icons.js';

export interface SheetOptions {
	/** The heading in the sheet's own head row. */
	title: string;
	/** True while this is the sheet on screen — they are modal, so only one ever is. */
	visible: Accessor<boolean>;
	close: () => void;
}

/**
 * The shell every sheet shares: a hidden dialog, a titled head row, and the
 * close button in it.
 *
 * Only the body differs between the Open Graph, inspect and findings sheets, so
 * everything around it — the dialog role, the close button, the show/hide
 * effect, the teardown — belongs here once. The caller appends its own content
 * after the head this has already put in place, which is what keeps the title
 * row first without every panel having to remember to append it.
 *
 * A predicate rather than the `Panel` name it would compare against: the shell
 * has no business knowing the panel vocabulary, and taking the name would make
 * `panels-view.ts` import from a module that imports back from it.
 */
export const createSheet = (root: ShadowRoot, options: SheetOptions): HTMLDivElement => {
	const sheet = element('div', 'lt-sheet');
	sheet.hidden = true;
	sheet.setAttribute('role', 'dialog');

	const close = element('button', 'lt-icon-button');
	close.type = 'button';
	close.innerHTML = icon('close');
	close.setAttribute('aria-label', 'Cerrar');
	close.addEventListener('click', options.close);

	const head = element('div', 'lt-sheet-head');
	head.append(element('h2', 'lt-sheet-title', options.title), close);
	sheet.append(head);
	root.append(sheet);

	createEffect(() => {
		sheet.hidden = !options.visible();
	});

	onCleanup(() => {
		sheet.remove();
	});

	return sheet;
};
