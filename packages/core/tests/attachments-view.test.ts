import { describe, expect, it, vi } from 'vitest';
import type { Attachment } from '../src/comments/types.js';
import { createAttachmentsView } from '../src/ui/attachments-view.js';

const image = (id: string): Attachment => ({
	id,
	name: `${id}.png`,
	mime: 'image/png',
	width: 10,
	height: 10,
	data: 'data:image/png;base64,AAAA',
});

describe('the attachments strip', () => {
	it('draws nothing at all when there is nothing attached', () => {
		// The user asked for no reserved space: a composer at rest has to look
		// exactly as it did before this feature existed.
		const view = createAttachmentsView(vi.fn());
		view.render([]);
		expect(view.root.querySelectorAll('.lt-shot-item')).toHaveLength(0);
		expect(view.root.hidden).toBe(true);
	});

	it('draws one thumbnail per attachment', () => {
		const view = createAttachmentsView(vi.fn());
		view.render([image('a'), image('b')]);
		expect(view.root.querySelectorAll('.lt-shot-item')).toHaveLength(2);
		expect(view.root.hidden).toBe(false);
	});

	it('removes the one whose button was pressed', () => {
		const onRemove = vi.fn();
		const view = createAttachmentsView(onRemove);
		view.render([image('a'), image('b')]);
		const buttons = view.root.querySelectorAll<HTMLButtonElement>('.lt-shot-remove');
		buttons[1].click();
		expect(onRemove).toHaveBeenCalledWith('b');
	});

	it('offers no remove button when read only', () => {
		const view = createAttachmentsView(vi.fn(), { readonly: true });
		view.render([image('a')]);
		expect(view.root.querySelectorAll('.lt-shot-remove')).toHaveLength(0);
	});

	it('shows a rejection message and clears it on the next render', () => {
		const view = createAttachmentsView(vi.fn());
		view.render([], 'No entran más de 4 imágenes por comentario.');
		const error = view.root.querySelector('.lt-attach-error') as HTMLElement;
		expect(error.hidden).toBe(false);
		expect(error.textContent).toContain('4');
		// The strip has to be visible for the message to be readable at all, even
		// with nothing attached.
		expect(view.root.hidden).toBe(false);

		view.render([]);
		expect(error.hidden).toBe(true);
		expect(view.root.hidden).toBe(true);
	});

	it('keeps the click off the panel behind it', () => {
		// A click reaching the panel closes the thread, throwing away the draft the
		// user is in the middle of writing.
		const view = createAttachmentsView(vi.fn());
		view.render([image('a')]);
		const seen = vi.fn();
		const panel = document.createElement('div');
		panel.append(view.root);
		panel.addEventListener('click', seen);
		(view.root.querySelector('.lt-shot-remove') as HTMLButtonElement).click();
		expect(seen).not.toHaveBeenCalled();
	});

	it('contains a throw from the remove handler', () => {
		const recovered = vi.spyOn(console, 'error').mockImplementation(() => {});
		const view = createAttachmentsView(() => {
			throw new Error('boom');
		});
		view.render([image('a')]);
		(view.root.querySelector('.lt-shot-remove') as HTMLButtonElement).click();
		// Asserting the guard's own message rather than a call count: jsdom reports
		// an uncaught listener throw through console.error itself, so counting calls
		// passes whether or not anything caught it.
		const contained = recovered.mock.calls.filter(
			([message]) => message === '[local-toolbar] recovered from an unexpected error',
		);
		expect(contained).toHaveLength(1);
		recovered.mockRestore();
	});
});
