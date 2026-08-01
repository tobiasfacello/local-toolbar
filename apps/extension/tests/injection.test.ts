import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Exercises the service worker and the bridge against a fake `chrome`.
 *
 * These cover the logic, not the integration: Chrome 151 refuses
 * `--load-extension`, so an unpacked extension cannot be driven from a script.
 * End-to-end confirmation needs a human loading it once from
 * chrome://extensions.
 */

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(resolve(here, '../src', file), 'utf8');

type Listener = (
	message: unknown,
	sender: unknown,
	sendResponse: (reply: unknown) => void,
) => boolean;

interface FakeChrome {
	listener: Listener | null;
	executeScript: ReturnType<typeof vi.fn>;
	lastError: { message: string } | undefined;
}

const loadServiceWorker = (executeScript: ReturnType<typeof vi.fn>): FakeChrome => {
	const state: FakeChrome = { listener: null, executeScript, lastError: undefined };
	const chrome = {
		runtime: {
			onMessage: {
				addListener: (fn: Listener) => {
					state.listener = fn;
				},
			},
		},
		scripting: { executeScript },
		tabs: { onRemoved: { addListener: () => {} } },
	};
	// eslint-disable-next-line no-new-func
	new Function('chrome', read('service-worker.js'))(chrome);
	return state;
};

const send = (state: FakeChrome, message: unknown, tabId: number | undefined) =>
	new Promise<{ error: string | null }>((resolvePromise) => {
		state.listener?.(message, { tab: tabId === undefined ? undefined : { id: tabId } }, (reply) =>
			resolvePromise(reply as { error: string | null }),
		);
	});

describe('service worker', () => {
	let executeScript: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		executeScript = vi.fn().mockResolvedValue([{ result: false }]);
	});

	it('injects axe into the main world', async () => {
		// ISOLATED would put axe in a window the page cannot see, and the overlay
		// runs in the page's world.
		const state = loadServiceWorker(executeScript);
		await send(state, { type: 'inject-axe' }, 7);

		expect(executeScript).toHaveBeenCalledWith(
			expect.objectContaining({
				target: { tabId: 7 },
				world: 'MAIN',
				files: ['axe.min.js'],
			}),
		);
	});

	it('ignores messages it does not own', async () => {
		const state = loadServiceWorker(executeScript);
		const handled = state.listener?.({ type: 'something-else' }, {}, () => {});
		expect(handled).toBe(false);
		expect(executeScript).not.toHaveBeenCalled();
	});

	it('reports a failed injection instead of leaving the caller waiting', async () => {
		// The overlay shows this reason in place of the tool. Swallowing it would
		// leave an empty panel with no explanation.
		const failing = vi.fn().mockRejectedValue(new Error('Cannot access contents of the page'));
		const state = loadServiceWorker(failing);
		const reply = await send(state, { type: 'inject-axe' }, 7);
		expect(reply.error).toBe('Cannot access contents of the page');
	});

	it('refuses when there is no tab to inject into', async () => {
		const state = loadServiceWorker(executeScript);
		const reply = await send(state, { type: 'inject-axe' }, undefined);
		expect(reply.error).toBe('no tab to inject into');
		expect(executeScript).not.toHaveBeenCalled();
	});

	it('does not re-inject a tab that already has axe', async () => {
		// Re-running a 559 KB file on every panel open would be pure waste.
		const state = loadServiceWorker(executeScript);
		await send(state, { type: 'inject-axe' }, 7);

		executeScript.mockResolvedValue([{ result: true }]);
		executeScript.mockClear();
		await send(state, { type: 'inject-axe' }, 7);

		// Only the presence check runs; no second file injection.
		expect(executeScript).toHaveBeenCalledTimes(1);
		expect(executeScript.mock.calls[0]?.[0]).not.toHaveProperty('files');
	});

	it('re-injects when the tab reports axe is gone', async () => {
		// A navigation wipes the main world. Trusting our own bookkeeping over the
		// tab's actual state would leave the overlay waiting on a library that is
		// no longer there.
		const state = loadServiceWorker(executeScript);
		await send(state, { type: 'inject-axe' }, 7);

		executeScript.mockResolvedValue([{ result: false }]);
		executeScript.mockClear();
		await send(state, { type: 'inject-axe' }, 7);

		expect(executeScript.mock.calls.some((call) => 'files' in (call[0] as object))).toBe(true);
	});
});

/**
 * Each case gets its own event target.
 *
 * Sharing the real `document` leaves the previous test's bridge listening on
 * it, and the first one to answer wins — so the second case would assert
 * against the first case's reply.
 */
const mountBridge = (chrome: unknown) => {
	const target = new EventTarget();
	// eslint-disable-next-line no-new-func
	new Function('chrome', 'document', read('bridge.js'))(chrome, target);

	const reply = new Promise<string | null>((resolvePromise) => {
		target.addEventListener(
			'local-toolbar:load-axe:done',
			(event) => resolvePromise((event as CustomEvent).detail.error),
			{ once: true },
		);
	});
	target.dispatchEvent(new CustomEvent('local-toolbar:load-axe'));
	return reply;
};

describe('bridge', () => {
	it('relays the request and reports the reply back to the page world', async () => {
		const sendMessage = vi.fn((_message, callback: (reply: unknown) => void) =>
			callback({ error: null }),
		);

		expect(await mountBridge({ runtime: { sendMessage, lastError: undefined } })).toBe(null);
		expect(sendMessage).toHaveBeenCalledWith(
			{ type: 'inject-axe' },
			expect.any(Function),
		);
	});

	it('surfaces a runtime error rather than reporting success', async () => {
		// chrome.runtime.lastError is how a dead service worker reports itself. A
		// bridge that ignored it would tell the overlay axe is ready when it is not.
		const chrome = {
			runtime: {
				sendMessage: (_m: unknown, cb: (reply: unknown) => void) => cb(undefined),
				lastError: { message: 'Could not establish connection' },
			},
		};

		expect(await mountBridge(chrome)).toBe('Could not establish connection');
	});
});
