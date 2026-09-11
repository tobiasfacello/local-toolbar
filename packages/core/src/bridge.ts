/**
 * Marker the extension's isolated-world script sets at `document_start`.
 *
 * A DOM attribute rather than a global because the two worlds share the DOM and
 * nothing else: a variable set in the isolated world is invisible in the main
 * world, where the overlay runs.
 */
export const BRIDGE_ATTRIBUTE = 'data-local-toolbar-bridge';

/**
 * The attribute's value once the relay echoes a request's own id back with its
 * reply.
 *
 * The reply event is the request's name plus `:done` and carries nothing else, so
 * two requests in flight on one channel were indistinguishable: the first reply
 * to arrive resolved both listeners, and the second request got the first one's
 * answer. That was theoretical while `capture` was the only channel with real
 * concurrency; the agent channel added three more and a second caller on
 * `capture`, and `agent-results` answering `agent-requests`' reply would be a
 * measurement attributed to the wrong request.
 *
 * A version on the marker rather than a flag day, because the page's bundle and
 * the extension are installed and updated separately: an older relay announces
 * `''`, this page then sends the payload bare and accepts the reply the way it
 * always did, and a newer relay handles both shapes from its side. Neither
 * direction breaks, and the correlation is on wherever both halves are new.
 */
export const BRIDGE_CORRELATED = '2';

/**
 * Long enough for a service-worker round trip, including a cold start.
 *
 * Only reached when the bridge announced itself and then failed to answer, so
 * it no longer sits in front of every fallback.
 */
const TIMEOUT_MS = 3000;

/** Distinguishes this page's own in-flight requests from each other, nothing more. */
let sequence = 0;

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
	const correlated =
		document.documentElement.getAttribute(BRIDGE_ATTRIBUTE) === BRIDGE_CORRELATED;
	const ltId = `${++sequence}`;
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => {
			document.removeEventListener(done, onDone as EventListener);
			reject(new Error('the extension bridge did not answer'));
		}, TIMEOUT_MS);

		function onDone(event: Event): void {
			const payload = (event as CustomEvent<{ error: string | null; result?: T; ltId?: string }>)
				.detail;
			// Someone else's answer on this same channel. Ignored rather than
			// resolved, and the listener stays on for the one that is ours — which is
			// also why this can no longer be a `once` listener.
			if (correlated && payload?.ltId !== ltId) return;
			clearTimeout(timer);
			document.removeEventListener(done, onDone as EventListener);
			if (payload?.error) reject(new Error(payload.error));
			else resolve(payload?.result as T);
		}

		document.addEventListener(done, onDone as EventListener);
		document.dispatchEvent(
			new CustomEvent(request, { detail: correlated ? { ltId, payload: detail } : detail }),
		);
	});
};
