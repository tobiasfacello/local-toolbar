/**
 * Does the things the page's world cannot.
 *
 * Each capability here is present for the same underlying reason: the overlay
 * runs inside the page, where the page's CSP applies and extension APIs do not
 * exist. This worker has neither constraint.
 *
 * - injects axe on demand, without bundling 559 KB into every localhost tab
 * - captures an element as an image, which only the compositor can do faithfully
 * - reaches the agent daemon on loopback, which a strict `connect-src` would block
 * - reads and writes extension storage, which outlives the page's own
 */

const DAEMON_ORIGIN = 'http://127.0.0.1:7331';
/** Beyond this the data URI costs more than the extra detail is worth. */
const MAX_SHOT_EDGE = 1200;

const injected = new Set();

const hasAxe = async (tabId) => {
	const [result] = await chrome.scripting.executeScript({
		target: { tabId },
		world: 'MAIN',
		func: () => typeof window.axe !== 'undefined',
	});
	return result?.result === true;
};

/**
 * Idempotent by check, not by hope.
 *
 * The worker is evicted between requests, so its own bookkeeping can be empty
 * while the tab still has axe — and re-running a 559 KB file would be a visible
 * stall on every audit.
 */
const injectAxe = async (tabId) => {
	if (injected.has(tabId) && (await hasAxe(tabId))) return null;
	await chrome.scripting.executeScript({
		target: { tabId },
		world: 'MAIN',
		files: ['axe.min.js'],
	});
	injected.add(tabId);
	return null;
};

const toDataUrl = async (blob) => {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let binary = '';
	// Chunked: spreading a whole screenshot into String.fromCharCode overflows
	// the argument limit, which a full-width capture reaches easily.
	for (let index = 0; index < bytes.length; index += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
	}
	return `data:image/png;base64,${btoa(binary)}`;
};

/**
 * Crops the visible tab down to one element.
 *
 * `captureVisibleTab` returns what the compositor actually drew, which is the
 * point. A DOM-to-canvas library re-implements layout and gets gradients,
 * `backdrop-filter` and web fonts wrong — and a subtly wrong screenshot is worse
 * than none when the entire purpose is showing an agent what the user sees.
 */
const capture = async (tab, payload) => {
	const { rect, scrollX = 0, scrollY = 0, ratio = 1 } = payload ?? {};
	if (!rect) throw new Error('capture needs a rect');

	const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
	const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());

	// The rect is in document space; the capture is of the viewport.
	const sx = Math.max(0, Math.round((rect.x - scrollX) * ratio));
	const sy = Math.max(0, Math.round((rect.y - scrollY) * ratio));
	const sw = Math.max(1, Math.min(Math.round(rect.width * ratio), bitmap.width - sx));
	const sh = Math.max(1, Math.min(Math.round(rect.height * ratio), bitmap.height - sy));

	const shrink = Math.min(1, MAX_SHOT_EDGE / Math.max(sw, sh));
	const dw = Math.max(1, Math.round(sw * shrink));
	const dh = Math.max(1, Math.round(sh * shrink));

	const canvas = new OffscreenCanvas(dw, dh);
	canvas.getContext('2d').drawImage(bitmap, sx, sy, sw, sh, 0, 0, dw, dh);
	bitmap.close();

	return toDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
};

const agentSync = async (payload) => {
	const response = await fetch(`${DAEMON_ORIGIN}/comments`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(payload ?? {}),
	});
	if (!response.ok) throw new Error(`daemon answered ${response.status}`);
	// The reply carries what the agent resolved on its side. Dropping it would
	// leave those pins on the page forever.
	return response.json();
};

/**
 * What the agent resolved that this origin has not applied yet.
 *
 * The page asks on a timer, because the reply to its own push is otherwise the
 * only channel a resolution has — and the page pushes on mutation and on load
 * only, so closing a comment from the agent side waited for a reload.
 */
const agentAcks = async (payload) => {
	const origin = payload?.origin ?? '';
	const response = await fetch(`${DAEMON_ORIGIN}/acks?origin=${encodeURIComponent(origin)}`);
	if (!response.ok) throw new Error(`daemon answered ${response.status}`);
	return response.json();
};

/**
 * What the agent is asking the browser to do — an audit, an inspection, a
 * measurement — queued the same way a resolution already is, and polled the
 * same way: on the page's own timer, since there is no other channel that
 * pushes from the daemon to a tab that never asked.
 */
const agentRequests = async (payload) => {
	const origin = payload?.origin ?? '';
	const response = await fetch(`${DAEMON_ORIGIN}/requests?origin=${encodeURIComponent(origin)}`);
	if (!response.ok) throw new Error(`daemon answered ${response.status}`);
	return response.json();
};

/** Hands the daemon the answer to one request it queued, so the agent's `await` on the other end can stop waiting. */
const agentResults = async (payload) => {
	const response = await fetch(`${DAEMON_ORIGIN}/results`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(payload ?? {}),
	});
	if (!response.ok) throw new Error(`daemon answered ${response.status}`);
	return response.json();
};

/**
 * Whether a daemon is there at all, asked with nothing origin-specific about
 * it.
 *
 * The page's own poll reaches for this only when it has no comments held and
 * has not already confirmed a daemon — a comment push can never speak to that
 * question on its own, since having nothing to send is not evidence either
 * way about a daemon existing.
 */
const agentHealth = async () => {
	const response = await fetch(`${DAEMON_ORIGIN}/health`);
	if (!response.ok) throw new Error(`daemon answered ${response.status}`);
	return response.json();
};

const storage = async (payload) => {
	const { action, key, value } = payload ?? {};
	if (action === 'get') return (await chrome.storage.local.get(key))?.[key] ?? null;
	if (action === 'set') {
		await chrome.storage.local.set({ [key]: value });
		return null;
	}
	throw new Error(`unknown storage action: ${action}`);
};

const HANDLERS = {
	'inject-axe': (tab) => injectAxe(tab.id),
	capture: (tab, payload) => capture(tab, payload),
	'agent-sync': (_tab, payload) => agentSync(payload),
	'agent-acks': (_tab, payload) => agentAcks(payload),
	'agent-requests': (_tab, payload) => agentRequests(payload),
	'agent-results': (_tab, payload) => agentResults(payload),
	'agent-health': () => agentHealth(),
	storage: (_tab, payload) => storage(payload),
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
	const handler = HANDLERS[message?.type];
	if (!handler) return false;

	const tab = sender.tab;
	if (!tab || tab.id === undefined) {
		sendResponse({ error: 'no tab to act on', result: null });
		return false;
	}

	(async () => {
		try {
			sendResponse({ error: null, result: await handler(tab, message.payload) });
		} catch (error) {
			sendResponse({ error: error?.message ?? String(error), result: null });
		}
	})();

	// Keeps the message channel open for the async reply above.
	return true;
});

chrome.tabs.onRemoved.addListener((tabId) => injected.delete(tabId));
