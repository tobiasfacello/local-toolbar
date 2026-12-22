import { createEffect, onCleanup } from 'solid-js';
import { acceptImages } from '../comments/attachments.js';
import { hasFiles, imagesFrom } from '../comments/drop.js';
import type { CommentSession } from '../comments/session.js';
import type { CommentStore } from '../comments/store.js';
import type { Attachment, CommentRect } from '../comments/types.js';
import { formatContext } from '../engine/format.js';
import { guard } from '../guard.js';
import { describeChanges, type Trial } from '../tweak/trial.js';
import { createAttachmentsView } from './attachments-view.js';
import { icon } from './icons.js';
import { createTweakView } from './tweak-view.js';

export interface CommentHandlers {
	/** `trial` still has its changes on the page: whoever takes it takes them off. */
	onSubmit(body: string, attachments: Attachment[], trial: Trial | null): void;
	/** A tried change altered the element on the page. */
	onTweak(): void;
	onSaveEdit(id: string, body: string, attachments: Attachment[]): void;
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

/**
 * Docks a panel to a side of the screen, clear of the element when it can be.
 *
 * Following the element would not do here: trying a size moves it, and controls
 * that slide away while being used cannot be used. The right wins when neither
 * side has room, because text starts on the left.
 */
const dock = (panel: HTMLElement, rect: { x: number; width: number }): void => {
	const room = PANEL_WIDTH + GAP * 2;
	const onLeft = window.innerWidth - rect.x - rect.width < room && rect.x >= room;
	const left = onLeft ? GAP : Math.max(GAP, window.innerWidth - PANEL_WIDTH - GAP);
	panel.style.transform = `translate3d(${left}px, ${GAP}px, 0)`;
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
	const tweakToggle = button('lt-icon-button', icon('sliders'), 'Ajustar estilos');
	const composerActions = document.createElement('div');
	composerActions.className = 'lt-actions';
	composerActions.append(tweakToggle, send);
	composerRow.append(hint, composerActions);

	const tweaks = createTweakView({
		onChange: () => handlers.onTweak(),
		onSubmit: () => submit(),
	});

	/** Images on the draft, held here because a draft is not a stored comment yet. */
	let draftAttachments: Attachment[] = [];
	const composerShots = createAttachmentsView((id) => {
		draftAttachments = draftAttachments.filter((item) => item.id !== id);
		composerShots.render(draftAttachments);
	});
	composer.append(composerWhere, tweaks.root, input, composerShots.root, composerRow);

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

	/**
	 * Images on the comment being edited.
	 *
	 * Seeded from the stored comment each time editing starts, so cancelling an
	 * edit discards image changes exactly the way it discards text changes.
	 */
	let editAttachments: Attachment[] = [];

	// Two strips for the same reason the thread has both a <p> and a <textarea>:
	// reading and editing are different states, and a read-only strip must not
	// offer a remove button that would edit without an edit.
	const threadShots = createAttachmentsView(() => {}, { readonly: true });
	const editShots = createAttachmentsView((id) => {
		editAttachments = editAttachments.filter((item) => item.id !== id);
		editShots.render(editAttachments);
	});

	thread.append(
		threadHead,
		bodyText,
		editInput,
		shot,
		threadShots.root,
		editShots.root,
		editRow,
		menu,
	);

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

	// ----------------------------------------------------------- attachments
	/**
	 * Which panel is taking files right now, or null when none is.
	 *
	 * Reading a comment is not a moment for attaching to it: the thread only
	 * accepts images once it is actually in edit mode.
	 */
	const target = (): 'composer' | 'edit' | null => {
		if (session.mode() === 'composing') return 'composer';
		return session.editing() ? 'edit' : null;
	};

	const panelFor = (where: 'composer' | 'edit'): HTMLElement =>
		where === 'composer' ? composer : thread;

	const show = (where: 'composer' | 'edit', message: string | null): void => {
		if (where === 'composer') composerShots.render(draftAttachments, message);
		else editShots.render(editAttachments, message);
	};

	const take = async (files: File[]): Promise<void> => {
		const where = target();
		if (where === null || files.length === 0) return;
		const current = where === 'composer' ? draftAttachments : editAttachments;
		const { accepted, rejected } = await acceptImages(files, current);
		if (where === 'composer') draftAttachments = [...current, ...accepted];
		else editAttachments = [...current, ...accepted];
		show(where, rejected[0] ?? null);
	};

	const onPaste = guard((event: Event) => {
		const files = imagesFrom((event as ClipboardEvent).clipboardData);
		if (files.length === 0) return;
		// Only claimed when there is an image on the clipboard, so pasting text
		// into the comment still behaves like pasting text.
		event.preventDefault();
		void take(files);
	});

	const onDragOver = guard((event: Event) => {
		const drag = event as DragEvent;
		const where = target();
		if (where === null || !hasFiles(drag.dataTransfer)) return;
		// Without this the drop event never fires at all.
		event.preventDefault();
		panelFor(where).dataset.dropping = 'true';
	});

	const onDragLeave = guard((event: Event) => {
		const where = target();
		if (where === null) return;
		// dragleave fires when the pointer crosses onto a child, too. Only a
		// departure that lands outside the panel counts as leaving it.
		const panel = panelFor(where);
		const next = (event as DragEvent).relatedTarget as Node | null;
		if (next && panel.contains(next)) return;
		delete panel.dataset.dropping;
	});

	const onDrop = guard((event: Event) => {
		const drag = event as DragEvent;
		const where = target();
		if (where === null || !hasFiles(drag.dataTransfer)) return;
		// Cancelled wherever it landed while a panel is open: a file dropped a few
		// pixels beside the panel would otherwise navigate the page to that file
		// and take the unsent draft with it.
		event.preventDefault();
		delete panelFor(where).dataset.dropping;

		const files = imagesFrom(drag.dataTransfer);
		if (files.length === 0) {
			show(where, 'Sólo se pueden adjuntar imágenes.');
			return;
		}
		void take(files);
	});

	input.addEventListener('paste', onPaste);
	editInput.addEventListener('paste', onPaste);
	document.addEventListener('dragover', onDragOver);
	document.addEventListener('dragleave', onDragLeave);
	document.addEventListener('drop', onDrop);

	// ---------------------------------------------------------------- wiring
	const submit = (): void => {
		const note = input.value.trim();
		const trial = tweaks.take();
		if (!note && !trial) return;
		const body = [note, trial ? describeChanges(trial.changes()) : ''];
		handlers.onSubmit(body.filter(Boolean).join('\n\n'), draftAttachments, trial);
		input.value = '';
		draftAttachments = [];
		composerShots.render([]);
	};

	const onSend = () => submit();
	const onTweakToggle = () => session.setTweaking(!session.tweaking());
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
		editAttachments = [...comment.attachments];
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
		handlers.onSaveEdit(id, value, editAttachments);
		session.setEditing(false);
	};
	const onCancelDelete = () => session.escape();
	const onConfirmDelete = () => {
		const id = session.openId();
		if (id) handlers.onConfirmDelete(id);
	};

	send.addEventListener('click', onSend);
	tweakToggle.addEventListener('click', onTweakToggle);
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
			if (session.tweaking()) dock(composer, rect);
			else place(composer, rect);
			composerWhere.textContent = 'Anchored to the highlighted element';
			input.focus();
		}
	});

	createEffect(() => {
		const draft = session.draft();
		const tweaking = session.tweaking();
		tweaks.root.hidden = !tweaking;
		tweakToggle.setAttribute('aria-pressed', String(tweaking));
		// Leaving the draft by any route takes its changes off the page.
		if (!draft) tweaks.discard();
		else if (tweaking) tweaks.open(draft.element);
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

		// Exactly one strip is live at a time. Driving both from here rather than
		// from onEditClick keeps them right however editing ends — Save, Cancel, or
		// Escape unwinding the whole flow — since only this effect sees all three.
		const id = session.openId();
		const comment = id ? store.byId(id) : null;
		editShots.render(editing ? editAttachments : []);
		threadShots.render(editing ? [] : (comment?.attachments ?? []));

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
		document.removeEventListener('dragover', onDragOver);
		document.removeEventListener('dragleave', onDragLeave);
		document.removeEventListener('drop', onDrop);
		input.removeEventListener('paste', onPaste);
		editInput.removeEventListener('paste', onPaste);
		tweaks.discard();
		send.removeEventListener('click', onSend);
		tweakToggle.removeEventListener('click', onTweakToggle);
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

	return {
		/** Whether the open draft has changes on the page that leaving would lose. */
		tweaked: tweaks.dirty,
	};
};
