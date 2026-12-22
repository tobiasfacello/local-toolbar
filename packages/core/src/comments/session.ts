import { createSignal } from 'solid-js';

/**
 * Where the user is inside the comment flow.
 *
 * `pointing` is the mode the `C` key turns on: the cursor has changed and the
 * next click picks a target. `composing` holds a draft against that target.
 * `thread` is reading an existing comment. `confirming` is the delete modal.
 */
export type CommentMode = 'off' | 'pointing' | 'composing' | 'thread' | 'confirming';

export interface Draft {
	element: Element;
	rect: DOMRect;
}

export const createCommentSession = () => {
	const [mode, setMode] = createSignal<CommentMode>('off');
	const [draft, setDraft] = createSignal<Draft | null>(null);
	const [openId, setOpenId] = createSignal<string | null>(null);
	const [editing, setEditing] = createSignal(false);
	/** Whether the composer shows the style controls. Lasts until the flow is left. */
	const [tweaking, setTweaking] = createSignal(false);

	const point = (): void => {
		setDraft(null);
		setOpenId(null);
		setEditing(false);
		setMode('pointing');
	};

	const compose = (element: Element): void => {
		setDraft({ element, rect: element.getBoundingClientRect() });
		setMode('composing');
	};

	const openThread = (id: string): void => {
		setDraft(null);
		setOpenId(id);
		setEditing(false);
		setMode('thread');
	};

	const confirmDelete = (): void => {
		if (openId()) setMode('confirming');
	};

	const off = (): void => {
		setMode('off');
		setTweaking(false);
		setDraft(null);
		setOpenId(null);
		setEditing(false);
	};

	/**
	 * Steps back exactly one level.
	 *
	 * The rule the recording asks for: `Escape` cancels what is open, it does not
	 * dump you out of the whole mode. Cancelling a draft leaves you still
	 * pointing, ready for the next target, which is what makes the mode usable
	 * for more than one comment at a time.
	 */
	const escape = (): boolean => {
		switch (mode()) {
			case 'confirming':
				setMode('thread');
				return true;
			case 'thread':
				setOpenId(null);
				setEditing(false);
				setMode('pointing');
				return true;
			case 'composing':
				setDraft(null);
				setMode('pointing');
				return true;
			case 'pointing':
				off();
				return true;
			default:
				return false;
		}
	};

	/** True while the flow owns the pointer, so the host page must not receive it. */
	const capturing = (): boolean => mode() !== 'off';

	return {
		mode,
		draft,
		openId,
		editing,
		setEditing,
		tweaking,
		setTweaking,
		point,
		compose,
		openThread,
		confirmDelete,
		escape,
		off,
		capturing,
	};
};

export type CommentSession = ReturnType<typeof createCommentSession>;
