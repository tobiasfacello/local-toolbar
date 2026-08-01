/**
 * Injects axe into the page's world, on demand.
 *
 * `chrome.scripting.executeScript` with `world: "MAIN"` is the only route that
 * puts a 559 KB library into the page without bundling it into the content
 * script — which would load it on every localhost tab whether or not anyone
 * opens the accessibility panel — and without going through the page's CSP.
 *
 * Injection is idempotent by check, not by hope: a second request on a tab that
 * already has axe returns immediately instead of re-running the file.
 */

const injected = new Set();

const hasAxe = async (tabId) => {
	const [result] = await chrome.scripting.executeScript({
		target: { tabId },
		world: 'MAIN',
		func: () => typeof window.axe !== 'undefined',
	});
	return result?.result === true;
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
	if (message?.type !== 'inject-axe') return false;

	const tabId = sender.tab?.id;
	if (tabId === undefined) {
		sendResponse({ error: 'no tab to inject into' });
		return false;
	}

	(async () => {
		try {
			if (injected.has(tabId) && (await hasAxe(tabId))) {
				sendResponse({ error: null });
				return;
			}
			await chrome.scripting.executeScript({
				target: { tabId },
				world: 'MAIN',
				files: ['axe.min.js'],
			});
			injected.add(tabId);
			sendResponse({ error: null });
		} catch (error) {
			sendResponse({ error: error?.message ?? String(error) });
		}
	})();

	// Keeps the message channel open for the async reply above.
	return true;
});

chrome.tabs.onRemoved.addListener((tabId) => injected.delete(tabId));
