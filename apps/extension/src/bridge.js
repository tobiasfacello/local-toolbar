/**
 * Carries requests from the page's world to the extension's.
 *
 * The overlay runs in `world: "MAIN"`, where `chrome.runtime` does not exist —
 * it is extension API and the main world has none of it. This script runs in the
 * isolated world, where it does, and relays between the two over DOM events.
 *
 * The alternative was publishing the axe URL on a dataset attribute and letting
 * the overlay `import()` it directly. That leaves two holes: the execution order
 * between content scripts in different worlds is not guaranteed, and a page with
 * a strict CSP can refuse an import from a `chrome-extension://` origin. Asking
 * the service worker to act has neither problem — extension requests are not
 * subject to the page's CSP, which is also why comment sync goes this way rather
 * than fetching localhost straight from the page.
 */

/**
 * Every request the page can make, and the message it becomes.
 *
 * One table rather than a listener per feature: each entry is a DOM event name
 * and the runtime message type it turns into, and the relay below stays the only
 * place that touches `chrome.runtime`. The reply event is always the request
 * name plus `:done`, so the page side never has to be told two names.
 */
const CHANNELS = [
	{ request: 'local-toolbar:load-axe', type: 'inject-axe' },
	{ request: 'local-toolbar:agent-sync', type: 'agent-sync' },
	{ request: 'local-toolbar:agent-acks', type: 'agent-acks' },
	{ request: 'local-toolbar:agent-requests', type: 'agent-requests' },
	{ request: 'local-toolbar:agent-results', type: 'agent-results' },
	{ request: 'local-toolbar:agent-health', type: 'agent-health' },
	{ request: 'local-toolbar:capture', type: 'capture' },
	{ request: 'local-toolbar:storage', type: 'storage' },
];

/**
 * Announces the bridge to the main world, and says which protocol it speaks.
 *
 * The two worlds share the DOM and nothing else, so an attribute is the only
 * thing the overlay can see from here. Without it the overlay has no way to
 * distinguish "the extension is thinking" from "there is no extension", and
 * would wait out a timeout on every storage read of every npm-path install.
 *
 * `'2'` says this relay echoes a request's own id back with its reply — see
 * `BRIDGE_CORRELATED` in packages/core/src/bridge.ts. The value is what an older
 * page bundle ignores while still seeing the attribute, which is why the version
 * lives here rather than in a second attribute nobody would look for.
 */
document.documentElement.setAttribute('data-local-toolbar-bridge', '2');

for (const channel of CHANNELS) {
	document.addEventListener(channel.request, (event) => {
		const sent = event instanceof CustomEvent ? event.detail : undefined;
		// An envelope from a page bundle that correlates its replies, or the bare
		// payload from one that does not. Both, because the bundle and this extension
		// are installed and updated separately, so either can be the older half.
		const envelope = sent && typeof sent === 'object' && 'ltId' in sent ? sent : null;
		const detail = envelope ? envelope.payload : sent;
		const respond = (payload) =>
			document.dispatchEvent(
				new CustomEvent(`${channel.request}:done`, {
					detail: envelope ? { ...payload, ltId: envelope.ltId } : payload,
				}),
			);

		try {
			chrome.runtime.sendMessage({ type: channel.type, payload: detail }, (reply) => {
				// lastError has to be read inside the callback or Chrome logs it as an
				// unchecked error, and the page sees a hang instead of a reason.
				const error = chrome.runtime.lastError?.message ?? reply?.error ?? null;
				respond({ error, result: reply?.result ?? null });
			});
		} catch (error) {
			// The extension can be reloaded or disabled while a page is open, which
			// invalidates this context. The overlay has to fall back, not hang.
			respond({ error: error?.message ?? String(error), result: null });
		}
	});
}
