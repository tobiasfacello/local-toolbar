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
 * the service worker to inject has neither problem — extension injections are
 * not subject to the page's CSP.
 */

const REQUEST = 'local-toolbar:load-axe';
const RESPONSE = 'local-toolbar:load-axe:done';

document.addEventListener(REQUEST, () => {
	chrome.runtime.sendMessage({ type: 'inject-axe' }, (reply) => {
		const error = chrome.runtime.lastError?.message ?? reply?.error ?? null;
		document.dispatchEvent(new CustomEvent(RESPONSE, { detail: { error } }));
	});
});
