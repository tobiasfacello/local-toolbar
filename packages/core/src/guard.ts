/**
 * Keeps a throw inside a callback from reaching the host application.
 *
 * This is a dev overlay injected into someone else's app. Taking their page
 * down because our own code failed is the worst outcome available to us, so
 * every entry point an end user can trigger — a keystroke, a click, a palette
 * row, the pill's own buttons — runs through this. It used to live only on
 * `bootstrap.ts`'s document-level listeners; the palette and the pill are
 * interactive surfaces too, and a command that throws from either of them
 * deserves the same containment a keyboard shortcut already gets.
 */
export const guard =
	<T extends unknown[]>(fn: (...args: T) => void) =>
	(...args: T): void => {
		try {
			fn(...args);
		} catch (error) {
			console.error('[local-toolbar] recovered from an unexpected error', error);
		}
	};
