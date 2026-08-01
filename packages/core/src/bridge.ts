/**
 * Marker the extension's isolated-world script sets at `document_start`.
 *
 * A DOM attribute rather than a global because the two worlds share the DOM and
 * nothing else: a variable set in the isolated world is invisible in the main
 * world, where the overlay runs.
 */
export const BRIDGE_ATTRIBUTE = 'data-local-toolbar-bridge';

/**
 * Long enough for a service-worker round trip, including a cold start.
 *
 * Only reached when the bridge announced itself and then failed to answer, so
 * it no longer sits in front of every fallback.
 */
const TIMEOUT_MS = 3000;

/**
 * Whether an extension is relaying for this page.
 *
 * Asking is what makes the npm path fast. Before this existed, every storage
 * read and every sync waited out the full timeout before falling back — three
 * seconds per operation on the one install where the bridge is never coming.
 */
export const hasBridge = (): boolean =>
	typeof document !== 'undefined' &&
	document.documentElement.hasAttribute(BRIDGE_ATTRIBUTE);

/**
 * Sends one request over the bridge and waits for its reply.
 *
 * Rejects immediately when no bridge announced itself, so callers can treat
 * "no extension" and "the extension said no" through the same failure path
 * without paying for a timeout to tell them apart.
 */
export const requestViaBridge = <T>(request: string, detail?: unknown): Promise<T> => {
	if (!hasBridge()) return Promise.reject(new Error('no extension bridge on this page'));

	const done = `${request}:done`;
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => {
			document.removeEventListener(done, onDone as EventListener);
			reject(new Error('the extension bridge did not answer'));
		}, TIMEOUT_MS);

		function onDone(event: Event): void {
			clearTimeout(timer);
			document.removeEventListener(done, onDone as EventListener);
			const payload = (event as CustomEvent<{ error: string | null; result?: T }>).detail;
			if (payload?.error) reject(new Error(payload.error));
			else resolve(payload?.result as T);
		}

		document.addEventListener(done, onDone as EventListener, { once: true });
		document.dispatchEvent(new CustomEvent(request, { detail }));
	});
};
