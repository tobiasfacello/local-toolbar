import { createRoot } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommentSession } from '../src/comments/session.js';
import { createCommentStore } from '../src/comments/store.js';
import type { Comment } from '../src/comments/types.js';
import { createCommentsView } from '../src/ui/comments-view.js';

const PAGE = 'http://localhost:3000/';

const stored = (id: string): Comment => ({
	id,
	body: 'original',
	status: 'open',
	createdAt: 1,
	updatedAt: 1,
	url: PAGE,
	selector: 'div',
	rect: { x: 0, y: 0, width: 1, height: 1 },
	viewport: { width: 1, height: 1 },
	location: null,
	preview: '<div>',
	screenshot: null,
	attachments: [
		{ id: 'att', name: 'ref.png', mime: 'image/png', width: 1, height: 1, data: 'data:x' },
	],
});

/**
 * Every mount adds listeners to the host page's document, and clearing the body
 * does not take those with it. Without disposing between tests, a composer left
 * open by an earlier test keeps answering drags in the next one.
 */
const mounted: Array<() => void> = [];

const mount = (seed: Comment[] = []) => {
	const host = document.createElement('div');
	const shadow = host.attachShadow({ mode: 'open' });
	document.body.append(host);
	const store = createCommentStore({ load: async () => seed, save: async () => {} });
	const session = createCommentSession();
	const handlers = {
		onSubmit: vi.fn(),
		onTweak: vi.fn(),
		onSaveEdit: vi.fn(),
		onResolve: vi.fn(),
		onCopyLink: vi.fn(),
		onConfirmDelete: vi.fn(),
	};
	let dispose = () => {};
	createRoot((d) => {
		dispose = d;
		createCommentsView(store, session, shadow as unknown as ShadowRoot, handlers);
	});
	mounted.push(dispose);
	const panels = shadow.querySelectorAll<HTMLElement>('.lt-panel');
	return { shadow, store, session, handlers, dispose, composer: panels[0], thread: panels[1] };
};

const drag = (type: string, types: string[], files: File[] = []) => {
	const event = new Event(type, { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'dataTransfer', {
		value: { types, files, items: [] } as unknown as DataTransfer,
	});
	return event;
};

beforeEach(() => document.body.replaceChildren());

afterEach(() => {
	for (const dispose of mounted.splice(0)) dispose();
});

describe('dragging a file while composing', () => {
	it('reveals the drop surface for a file drag', () => {
		const { session, composer } = mount();
		session.compose(document.createElement('div'));
		document.dispatchEvent(drag('dragover', ['Files']));
		expect(composer.dataset.dropping).toBe('true');
	});

	it('ignores a drag of text from the host page', () => {
		// Dragging a selection inside the host app is not an attempt to attach it.
		const { session, composer } = mount();
		session.compose(document.createElement('div'));
		document.dispatchEvent(drag('dragover', ['text/plain']));
		expect(composer.dataset.dropping).toBeUndefined();
	});

	it('draws nothing while no panel is open', () => {
		const { composer } = mount();
		document.dispatchEvent(drag('dragover', ['Files']));
		expect(composer.dataset.dropping).toBeUndefined();
	});

	it('cancels a drop so the browser does not navigate away', () => {
		// Dropping a file on a page replaces the page with that file, which would
		// take the unsent draft with it — the worst possible moment for it.
		const { session } = mount();
		session.compose(document.createElement('div'));
		const drop = drag('drop', ['Files']);
		document.dispatchEvent(drop);
		expect(drop.defaultPrevented).toBe(true);
	});

	it('lets a drop through when no panel is open', () => {
		// Outside the comment flow the host page's own drop handling is none of
		// our business.
		mount();
		const drop = drag('drop', ['Files']);
		document.dispatchEvent(drop);
		expect(drop.defaultPrevented).toBe(false);
	});

	it('clears the drop surface once the pointer really leaves', () => {
		const { session, composer } = mount();
		session.compose(document.createElement('div'));
		document.dispatchEvent(drag('dragover', ['Files']));
		document.dispatchEvent(drag('dragleave', ['Files']));
		expect(composer.dataset.dropping).toBeUndefined();
	});

	it('keeps the drop surface while crossing onto a child of the panel', () => {
		// dragleave fires on every internal boundary too. Reacting to those makes
		// the overlay flicker on and off as the pointer moves across the panel.
		const { session, composer, shadow } = mount();
		session.compose(document.createElement('div'));
		document.dispatchEvent(drag('dragover', ['Files']));

		const leave = drag('dragleave', ['Files']);
		Object.defineProperty(leave, 'relatedTarget', {
			value: shadow.querySelector('.lt-input'),
		});
		document.dispatchEvent(leave);
		expect(composer.dataset.dropping).toBe('true');
	});

	it('says so when what was dropped is not an image', () => {
		const { session, shadow } = mount();
		session.compose(document.createElement('div'));
		const pdf = new File(['x'], 'notes.pdf', { type: 'application/pdf' });
		document.dispatchEvent(drag('drop', ['Files'], [pdf]));
		const error = shadow.querySelector('.lt-attach-error') as HTMLElement;
		expect(error.hidden).toBe(false);
		expect(error.textContent).toContain('imágenes');
	});
});

describe('sending and editing', () => {
	it('hands the attachments over with the body', () => {
		const { shadow, session, handlers } = mount();
		session.compose(document.createElement('div'));
		const input = shadow.querySelector('.lt-input') as HTMLTextAreaElement;
		input.value = 'arreglá esto';
		(shadow.querySelector('.lt-button[data-variant="primary"]') as HTMLButtonElement).click();
		expect(handlers.onSubmit).toHaveBeenCalledWith('arreglá esto', [], null);
	});

	it('shows a stored comment’s images without a way to remove them', async () => {
		// Reading is not editing: a remove button here would edit the comment
		// without ever entering edit mode.
		const { shadow, store, session } = mount([stored('a')]);
		await store.load(PAGE);
		session.openThread('a');
		expect(shadow.querySelectorAll('.lt-shot-item')).toHaveLength(1);
		expect(shadow.querySelectorAll('.lt-shot-remove')).toHaveLength(0);
	});

	it('lets editing remove an image and saves what is left', async () => {
		const { shadow, store, session, handlers } = mount([stored('a')]);
		await store.load(PAGE);
		session.openThread('a');
		(shadow.querySelector('.lt-menu-item') as HTMLButtonElement).click();

		expect(shadow.querySelectorAll('.lt-shot-remove')).toHaveLength(1);
		(shadow.querySelector('.lt-shot-remove') as HTMLButtonElement).click();

		const buttons = [...shadow.querySelectorAll<HTMLButtonElement>('.lt-button')];
		buttons.find((button) => button.textContent === 'Save')?.click();
		expect(handlers.onSaveEdit).toHaveBeenCalledWith('a', 'original', []);
	});

	it('discards image changes when the edit is cancelled', async () => {
		const { shadow, store, session } = mount([stored('a')]);
		await store.load(PAGE);
		session.openThread('a');
		(shadow.querySelector('.lt-menu-item') as HTMLButtonElement).click();
		(shadow.querySelector('.lt-shot-remove') as HTMLButtonElement).click();

		const buttons = [...shadow.querySelectorAll<HTMLButtonElement>('.lt-button')];
		buttons.find((button) => button.textContent === 'Cancel')?.click();

		// Back to reading, and the image the edit removed is still there.
		expect(shadow.querySelectorAll('.lt-shot-item')).toHaveLength(1);
		expect(shadow.querySelectorAll('.lt-shot-remove')).toHaveLength(0);
	});

	it('stops listening to the document once disposed', () => {
		// These are on the host page's document, not inside the shadow root, so a
		// leak here outlives the overlay itself.
		const { session, composer, dispose } = mount();
		session.compose(document.createElement('div'));
		dispose();
		document.dispatchEvent(drag('dragover', ['Files']));
		expect(composer.dataset.dropping).toBeUndefined();
	});
});

describe('style controls', () => {
	it('says the element changed back when a draft with changes is cancelled', () => {
		// The highlight is drawn from the element's bounds, so without this it stays
		// around the size that was being tried.
		const { shadow, session, handlers } = mount();
		const target = document.createElement('div');
		document.body.append(target);
		session.setTweaking(true);
		session.compose(target);
		const input = shadow.querySelector('[title="padding-top"]') as HTMLInputElement;
		input.value = '16';
		input.dispatchEvent(new Event('input'));
		expect(handlers.onTweak).toHaveBeenCalledTimes(1);
		session.escape();
		expect(handlers.onTweak).toHaveBeenCalledTimes(2);
	});

	it('opens from a plain comment without losing the note', () => {
		const { shadow, session } = mount();
		session.compose(document.body.appendChild(document.createElement('div')));
		const controls = shadow.querySelector('.lt-tweaks') as HTMLElement;
		const note = shadow.querySelector('.lt-input') as HTMLTextAreaElement;
		note.value = 'una nota';
		expect(controls.hidden).toBe(true);
		(shadow.querySelector('[aria-label="Ajustar estilos"]') as HTMLButtonElement).click();
		expect(controls.hidden).toBe(false);
		expect(note.value).toBe('una nota');
	});
});
