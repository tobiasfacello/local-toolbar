import type { Attachment } from '../comments/types.js';
import { guard } from '../guard.js';
import { element } from './dom.js';
import { icon } from './icons.js';

export interface AttachmentsView {
	root: HTMLElement;
	/** Redraws the strip, and the rejection message when there is one. */
	render(list: Attachment[], error?: string | null): void;
}

/**
 * The images on a comment.
 *
 * Nothing is reserved: with no attachments and nothing to report the whole strip
 * is hidden, so a composer at rest looks exactly as it did before this existed.
 * The drop surface is drawn by the panel itself — see `data-dropping` in
 * `styles.ts` — because a drop has to be catchable anywhere on the panel, not
 * only over the strip that may not be there yet.
 */
export const createAttachmentsView = (
	onRemove: (id: string) => void,
	options: { readonly?: boolean } = {},
): AttachmentsView => {
	const root = element('div', 'lt-shots');
	root.hidden = true;
	const strip = element('div', 'lt-shots-strip');
	const error = element('p', 'lt-attach-error');
	error.hidden = true;
	root.append(strip, error);

	// The same containment rule the palette's rows follow: this runs on someone
	// else's page, and a throw from here must not reach their window.onerror.
	const remove = guard((id: string) => onRemove(id));

	const render = (list: Attachment[], message: string | null = null): void => {
		strip.replaceChildren();
		for (const item of list) {
			const cell = element('div', 'lt-shot-item');
			const thumb = document.createElement('img');
			thumb.className = 'lt-shot-thumb';
			thumb.src = item.data;
			thumb.alt = item.name ?? 'Imagen adjunta';
			cell.append(thumb);

			if (!options.readonly) {
				const button = document.createElement('button');
				button.type = 'button';
				button.className = 'lt-shot-remove';
				button.innerHTML = icon('close');
				button.setAttribute('aria-label', `Quitar ${item.name ?? 'la imagen'}`);
				button.title = 'Quitar';
				button.addEventListener('click', (event) => {
					// The panel closes on a click that reaches it, which would throw
					// away the draft the user is still writing.
					event.stopPropagation();
					remove(item.id);
				});
				cell.append(button);
			}
			strip.append(cell);
		}

		error.textContent = message ?? '';
		error.hidden = !message;
		// A message with no attachments still has to be readable.
		root.hidden = list.length === 0 && !message;
	};

	return { root, render };
};
