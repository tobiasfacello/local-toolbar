import { createEffect, onCleanup } from 'solid-js';
import type { CommentSession } from '../comments/session.js';
import type { CommentStore } from '../comments/store.js';
import type { CommentRect } from '../comments/types.js';
import { formatContext } from '../engine/format.js';
import { icon } from './icons.js';

export interface CommentHandlers {
	onSubmit(body: string): void;
	onSaveEdit(id: string, body: string): void;
	onResolve(id: string): void;
	onCopyLink(id: string): void;
	onConfirmDelete(id: string): void;
}

const PANEL_WIDTH = 300;
const GAP = 12;

/**
 * Places a panel beside a rect, kept inside the viewport.
 *
 * Flips above when there is no room below and shifts horizontally rather than
 * letting the panel run off-screen — a comment anchored near the right edge is
 * exactly where a fixed-position panel would otherwise become unreachable.
 */
const place = (panel: HTMLElement, rect: { x: number; y: number; height: number }): void => {
	const height = panel.offsetHeight || 160;
	const below = rect.y + rect.height + GAP;
	const top = below + height > window.innerHeight ? Math.max(GAP, rect.y - height - GAP) : below;
	const left = Math.min(
		Math.max(GAP, rect.x),
		Math.max(GAP, window.innerWidth - PANEL_WIDTH - GAP),
	);
	panel.style.transform = `translate3d(${left}px, ${top}px, 0)`;
};

/** Stored rects are in document space; the pin layer is fixed to the viewport. */
const toViewport = (rect: CommentRect) => ({
	x: rect.x - window.scrollX,
	y: rect.y - window.scrollY,
	width: rect.width,
	height: rect.height,
});

const button = (className: string, html: string, label: string): HTMLButtonElement => {
	const element = document.createElement('button');
	element.className = className;
	element.type = 'button';
	element.innerHTML = html;
	element.setAttribute('aria-label', label);
	element.title = label;
	return element;
};

export const createCommentsView = (
	store: CommentStore,
	session: CommentSession,
	root: ShadowRoot,
	handlers: CommentHandlers,
) => {
	const pins = document.createElement('div');
	pins.className = 'lt-pins';

	// ------------------------------------------------------------- composer
	const composer = document.createElement('div');
	composer.className = 'lt-panel';
	composer.hidden = true;
	const composerWhere = document.createElement('div');
	composerWhere.className = 'lt-panel-where';
	const input = document.createElement('textarea');
	input.className = 'lt-input';
	input.placeholder = 'What should the agent change here?';
	const composerRow = document.createElement('div');
	composerRow.className = 'lt-row';
	const hint = document.createElement('span');
	hint.className = 'lt-panel-where';
	hint.textContent = 'Esc to cancel';
	const send = button('lt-button', 'Send', 'Send comment');
	send.dataset.variant = 'primary';
	composerRow.append(hint, send);
	composer.append(composerWhere, input, composerRow);

	// --------------------------------------------------------------- thread
	const thread = document.createElement('div');
	thread.className = 'lt-panel';
	thread.hidden = true;
	const threadHead = document.createElement('div');
	threadHead.className = 'lt-row';
	const threadWhere = document.createElement('div');
	threadWhere.className = 'lt-panel-where';
	const threadActions = document.createElement('div');
	threadActions.className = 'lt-actions';
	const resolveButton = button('lt-icon-button', icon('check'), 'Mark resolved');
	const linkButton = button('lt-icon-button', icon('link'), 'Copy link');
	const menuButton = button('lt-icon-button', icon('more'), 'More actions');
	threadActions.append(resolveButton, linkButton, menuButton);
	threadHead.append(threadWhere, threadActions);

	const bodyText = document.createElement('p');
	bodyText.className = 'lt-body';
	const editInput = document.createElement('textarea');
	editInput.className = 'lt-input';
	editInput.hidden = true;
	const shot = document.createElement('img');
	shot.className = 'lt-shot';
	shot.alt = 'Captured context';
	shot.hidden = true;

	const editRow = document.createElement('div');
	editRow.className = 'lt-row';
	editRow.hidden = true;
	const cancelEdit = button('lt-button', 'Cancel', 'Cancel edit');
	const saveEdit = button('lt-button', 'Save', 'Save edit');
	saveEdit.dataset.variant = 'primary';
	editRow.append(cancelEdit, saveEdit);

	const menu = document.createElement('div');
	menu.className = 'lt-menu';
	menu.hidden = true;
	const editItem = button('lt-menu-item', `${icon('pencil')}<span>Edit</span>`, 'Edit');
	const deleteItem = button('lt-menu-item', `${icon('trash')}<span>Delete</span>`, 'Delete');
	deleteItem.dataset.variant = 'danger';
	menu.append(editItem, deleteItem);

	thread.append(threadHead, bodyText, editInput, shot, editRow, menu);

	// ---------------------------------------------------------------- modal
	const scrim = document.createElement('div');
	scrim.className = 'lt-scrim';
	scrim.hidden = true;
	const modal = document.createElement('div');
	modal.className = 'lt-modal';
	modal.setAttribute('role', 'alertdialog');
	const modalTitle = document.createElement('p');
	modalTitle.className = 'lt-modal-title';
	modalTitle.textContent = 'Are you sure you want to delete?';
	const modalNote = document.createElement('p');
	modalNote.className = 'lt-modal-note';
	modalNote.textContent = 'There is no way to undo this action.';
	const modalActions = document.createElement('div');
	modalActions.className = 'lt-modal-actions';
	const cancelDelete = button('lt-button', 'Cancel', 'Cancel');
	const confirmDelete = button('lt-button', 'Delete', 'Delete');
	confirmDelete.dataset.variant = 'danger';
	modalActions.append(cancelDelete, confirmDelete);
	modal.append(modalTitle, modalNote, modalActions);
	scrim.append(modal);

	root.append(pins, composer, thread, scrim);

	// ---------------------------------------------------------------- wiring
	const submit = (): void => {
		const value = input.value.trim();
		if (!value) return;
		handlers.onSubmit(value);
		input.value = '';
	};

	const onSend = () => submit();
	const onComposerKey = (event: KeyboardEvent): void => {
		// Enter sends, Shift+Enter breaks the line: the shape every comment box
		// has, and the reason the send button is not the only way out.
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault();
			submit();
		}
	};

	const onResolveClick = () => {
		const id = session.openId();
		if (id) handlers.onResolve(id);
	};
	const onLinkClick = () => {
		const id = session.openId();
		if (id) handlers.onCopyLink(id);
	};
	const onMenuClick = () => {
		menu.hidden = !menu.hidden;
	};
	const onEditClick = () => {
		menu.hidden = true;
		const id = session.openId();
		const comment = id ? store.byId(id) : null;
		if (!comment) return;
		editInput.value = comment.body;
		session.setEditing(true);
	};
	const onDeleteClick = () => {
		menu.hidden = true;
		session.confirmDelete();
	};
	const onCancelEdit = () => session.setEditing(false);
	const onSaveEdit = () => {
		const id = session.openId();
		const value = editInput.value.trim();
		if (!id || !value) return;
		handlers.onSaveEdit(id, value);
		session.setEditing(false);
	};
	const onCancelDelete = () => session.escape();
	const onConfirmDelete = () => {
		const id = session.openId();
		if (id) handlers.onConfirmDelete(id);
	};

	send.addEventListener('click', onSend);
	input.addEventListener('keydown', onComposerKey);
	resolveButton.addEventListener('click', onResolveClick);
	linkButton.addEventListener('click', onLinkClick);
	menuButton.addEventListener('click', onMenuClick);
	editItem.addEventListener('click', onEditClick);
	deleteItem.addEventListener('click', onDeleteClick);
	cancelEdit.addEventListener('click', onCancelEdit);
	saveEdit.addEventListener('click', onSaveEdit);
	cancelDelete.addEventListener('click', onCancelDelete);
	confirmDelete.addEventListener('click', onConfirmDelete);

	// ----------------------------------------------------------- pin drawing
	const paintPins = (entries = store.visible()): void => {
		pins.replaceChildren();
		for (const entry of entries) {
			const rect = entry.element
				? entry.element.getBoundingClientRect()
				: toViewport(entry.comment.rect);
			const pin = button('lt-pin', String(entry.index), `Comment ${entry.index}`);
			pin.dataset.orphan = String(entry.element === null);
			pin.style.left = `${rect.x}px`;
			pin.style.top = `${rect.y}px`;
			pin.addEventListener('click', (event) => {
				event.stopPropagation();
				session.openThread(entry.comment.id);
			});
			pins.append(pin);
		}
	};

	const schedulePaint = () => requestAnimationFrame(() => paintPins());

	createEffect(() => {
		// Read inside the effect, not inside the frame callback: `visible()` is
		// what depends on the anchor map, and a read from within
		// requestAnimationFrame happens outside the tracking scope — so a
		// re-anchor would update the pins' orphan state without ever repainting.
		const entries = store.visible();
		session.mode();
		requestAnimationFrame(() => paintPins(entries));
	});

	// ------------------------------------------------------------- panels
	createEffect(() => {
		const mode = session.mode();
		const draft = session.draft();

		composer.hidden = mode !== 'composing';
		if (mode === 'composing' && draft) {
			const rect = draft.element.getBoundingClientRect();
			place(composer, rect);
			composerWhere.textContent = 'Anchored to the highlighted element';
			input.focus();
		}
	});

	createEffect(() => {
		const mode = session.mode();
		const id = session.openId();
		const showing = mode === 'thread' || mode === 'confirming';
		thread.hidden = !showing;
		if (!showing) {
			menu.hidden = true;
			return;
		}

		const comment = id ? store.byId(id) : null;
		if (!comment) return;

		threadWhere.textContent = formatContext({
			preview: comment.preview,
			componentName: comment.location?.componentName ?? null,
			source: comment.location?.source ?? null,
			listItemKey: comment.location?.listItemKey ?? null,
		});
		threadWhere.dataset.state = comment.location?.source ? 'resolved' : 'degraded';

		bodyText.textContent = comment.body;
		if (comment.screenshot) {
			shot.src = comment.screenshot;
			shot.hidden = false;
		} else {
			shot.removeAttribute('src');
			shot.hidden = true;
		}

		const entry = store.visible().find((item) => item.comment.id === comment.id);
		const rect = entry?.element
			? entry.element.getBoundingClientRect()
			: toViewport(comment.rect);
		place(thread, rect);
	});

	createEffect(() => {
		const editing = session.editing();
		bodyText.hidden = editing;
		editInput.hidden = !editing;
		editRow.hidden = !editing;
		if (editing) editInput.focus();
	});

	createEffect(() => {
		scrim.hidden = session.mode() !== 'confirming';
	});

	window.addEventListener('scroll', schedulePaint, { passive: true, capture: true });
	window.addEventListener('resize', schedulePaint, { passive: true });

	onCleanup(() => {
		window.removeEventListener('scroll', schedulePaint, { capture: true });
		window.removeEventListener('resize', schedulePaint);
		send.removeEventListener('click', onSend);
		input.removeEventListener('keydown', onComposerKey);
		resolveButton.removeEventListener('click', onResolveClick);
		linkButton.removeEventListener('click', onLinkClick);
		menuButton.removeEventListener('click', onMenuClick);
		editItem.removeEventListener('click', onEditClick);
		deleteItem.removeEventListener('click', onDeleteClick);
		cancelEdit.removeEventListener('click', onCancelEdit);
		saveEdit.removeEventListener('click', onSaveEdit);
		cancelDelete.removeEventListener('click', onCancelDelete);
		confirmDelete.removeEventListener('click', onConfirmDelete);
		pins.remove();
		composer.remove();
		thread.remove();
		scrim.remove();
	});
};
