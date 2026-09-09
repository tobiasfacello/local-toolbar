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
	store: Record<string, unknown>;
}

interface WorkerOverrides {
	storage?: Record<string, unknown>;
	fetch?: ReturnType<typeof vi.fn>;
}

const loadServiceWorker = (
	executeScript: ReturnType<typeof vi.fn>,
	overrides: WorkerOverrides = {},
): FakeChrome => {
	const state: FakeChrome = {
		listener: null,
		executeScript,
		lastError: undefined,
		store: overrides.storage ?? {},
	};
	const chrome = {
		runtime: {
			onMessage: {
				addListener: (fn: Listener) => {
					state.listener = fn;
				},
			},
		},
		scripting: { executeScript },
		storage: {
			local: {
				get: async (key: string) => ({ [key]: state.store[key] }),
				set: async (bag: Record<string, unknown>) => {
					Object.assign(state.store, bag);
				},
			},
		},
		tabs: {
			onRemoved: { addListener: () => {} },
			captureVisibleTab: async () => 'data:image/png;base64,AAAA',
		},
	};
	// eslint-disable-next-line no-new-func
	new Function('chrome', 'fetch', read('service-worker.js'))(chrome, overrides.fetch ?? fetch);
	return state;
};

/**
 * Sends one message, with the origin the browser would report for the frame it
 * came from.
 *
 * Overridable, and `null` for absent, because the agent channel now turns on it:
 * the worker stamps the sender's origin over whatever the payload claimed.
 */
const send = (
	state: FakeChrome,
	message: unknown,
	tabId: number | undefined,
	origin: string | null = 'http://localhost:5173',
	url: string | null = 'http://localhost:5173/checkout',
) =>
	new Promise<{ error: string | null; result: unknown }>((resolvePromise) => {
		state.listener?.(
			message,
			{
				tab: tabId === undefined ? undefined : { id: tabId, windowId: 1 },
				...(origin === null ? {} : { origin }),
				...(url === null ? {} : { url }),
			},
			(reply) => resolvePromise(reply as { error: string | null; result: unknown }),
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

	it('refuses when there is no tab to act on', async () => {
		const state = loadServiceWorker(executeScript);
		const reply = await send(state, { type: 'inject-axe' }, undefined);
		expect(reply.error).toBe('no tab to act on');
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

	it('stores and reads comments through extension storage', async () => {
		// Extension storage rather than the page's: it survives the host app
		// clearing its own, and it is where pins have to come back from on reload.
		const state = loadServiceWorker(executeScript);
		await send(state, { type: 'storage', payload: { action: 'set', key: 'k', value: '[]' } }, 7);
		const reply = await send(state, { type: 'storage', payload: { action: 'get', key: 'k' } }, 7);

		expect(reply.result).toBe('[]');
	});

	it('answers null for a key that was never written', async () => {
		const state = loadServiceWorker(executeScript);
		const reply = await send(state, { type: 'storage', payload: { action: 'get', key: 'x' } }, 7);
		expect(reply.result).toBe(null);
	});

	it('rejects an unknown storage action rather than silently doing nothing', async () => {
		const state = loadServiceWorker(executeScript);
		const reply = await send(state, { type: 'storage', payload: { action: 'drop' } }, 7);
		expect(reply.error).toContain('unknown storage action');
	});

	it('pushes the sync to the daemon on loopback', async () => {
		// The page cannot make this request: a strict `connect-src` governs the
		// main world and would block it. The worker is not subject to it.
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ ok: true, resolvedByAgent: [] }),
		});
		const state = loadServiceWorker(executeScript, { fetch: fetchMock });
		const payload = { origin: 'http://localhost:5173', comments: [] };
		const reply = await send(state, { type: 'agent-sync', payload }, 7);

		expect(reply.error).toBe(null);
		expect(fetchMock.mock.calls[0]?.[0]).toBe('http://127.0.0.1:7331/comments');
		expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'PUT' });
	});

	it('hands the daemon reply back, so agent-side resolutions reach the page', async () => {
		// Dropping it would leave a pin the agent already finished sitting on the
		// page forever.
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ ok: true, resolvedByAgent: ['abc'] }),
		});
		const state = loadServiceWorker(executeScript, { fetch: fetchMock });
		const reply = await send(state, { type: 'agent-sync', payload: {} }, 7);

		expect(reply.result).toEqual({ ok: true, resolvedByAgent: ['abc'] });
	});

	it('reports a daemon that answered badly instead of claiming success', async () => {
		const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
		const state = loadServiceWorker(executeScript, { fetch: fetchMock });
		const reply = await send(state, { type: 'agent-sync', payload: {} }, 7);
		expect(reply.error).toBe('daemon answered 500');
	});

	it('asks the daemon which comments the agent resolved', async () => {
		// The page polls for these so a resolution made through the MCP reaches the
		// pin without a reload. Loopback again, so it has to come through here.
		const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ids: ['abc'] }) });
		const state = loadServiceWorker(executeScript, { fetch: fetchMock });
		const payload = { origin: 'http://localhost:5173' };
		const reply = await send(state, { type: 'agent-acks', payload }, 7);

		expect(reply.result).toEqual({ ids: ['abc'] });
		expect(fetchMock.mock.calls[0]?.[0]).toBe(
			'http://127.0.0.1:7331/acks?origin=http%3A%2F%2Flocalhost%3A5173',
		);
	});

	it('claims for the tab that asked, not for the origin the page named', async () => {
		// Same shape as the ack check above — the daemon holds these and the page
		// claims them on its own poll — with one difference that is the whole
		// point: the origin comes from the sender, not from the payload. Believing
		// the payload let any script in the page claim the audit an agent queued
		// for another port, and the daemon cannot tell: the relay's fetch carries
		// no Origin of its own.
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ requests: [{ id: 'r1', kind: 'audit', params: {} }] }),
		});
		const state = loadServiceWorker(executeScript, { fetch: fetchMock });
		const payload = { origin: 'http://localhost:9999' };
		const reply = await send(state, { type: 'agent-requests', payload }, 7);

		expect(reply.result).toEqual({ requests: [{ id: 'r1', kind: 'audit', params: {} }] });
		// The document as well as the origin, and the sender's for both: a request the
		// agent aimed at one route must not be claimed by another tab on the same port.
		expect(fetchMock.mock.calls[0]?.[0]).toBe(
			'http://127.0.0.1:7331/requests?origin=http%3A%2F%2Flocalhost%3A5173' +
				'&url=http%3A%2F%2Flocalhost%3A5173%2Fcheckout',
		);
	});

	it('stamps the answer with the tab that produced it, overwriting any claim in it', async () => {
		const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
		const state = loadServiceWorker(executeScript, { fetch: fetchMock });
		const payload = { id: 'r1', result: { findings: [] }, origin: 'http://localhost:9999' };
		const reply = await send(state, { type: 'agent-results', payload }, 7);

		expect(reply.error).toBe(null);
		expect(fetchMock.mock.calls[0]?.[0]).toBe('http://127.0.0.1:7331/results');
		expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'PUT' });
		expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
			id: 'r1',
			result: { findings: [] },
			origin: 'http://localhost:5173',
		});
	});

	it('refuses the agent channel when it cannot tell which document is asking', async () => {
		// Fail closed rather than fall back to the payload: an unknown sender is
		// exactly the case where the payload's own claim is worth nothing. The page
		// is not stranded — its transport reads a failed relay as "no extension
		// here" and goes to loopback, where the browser stamps a real Origin.
		const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
		const state = loadServiceWorker(executeScript, { fetch: fetchMock });

		for (const message of [
			{ type: 'agent-requests', payload: { origin: 'http://localhost:5173' } },
			{ type: 'agent-results', payload: { id: 'r1', result: null } },
		]) {
			// Neither field: `origin` is the newer of the two and `url` is what the
			// worker derives one from, so a sender carrying either is still knowable.
			const reply = await send(state, message, 7, null, null);
			expect(reply.error).toBe('no sender origin to act for');
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('asks the daemon whether it is there at all', async () => {
		// The page's own poll reaches this channel only when it has no comments
		// held and has not already confirmed a daemon — a push can never speak to
		// whether one exists when there is nothing in it to answer for.
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ ok: true, signature: 'local-toolbar-bridge' }),
		});
		const state = loadServiceWorker(executeScript, { fetch: fetchMock });
		const reply = await send(state, { type: 'agent-health', payload: {} }, 7);

		expect(reply.error).toBe(null);
		expect(fetchMock.mock.calls[0]?.[0]).toBe('http://127.0.0.1:7331/health');
	});

	it('reports a daemon health check that answered badly', async () => {
		const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
		const state = loadServiceWorker(executeScript, { fetch: fetchMock });
		const reply = await send(state, { type: 'agent-health', payload: {} }, 7);
		expect(reply.error).toBe('daemon answered 500');
	});

	it('refuses a capture with no rect rather than capturing the whole tab', async () => {
		const state = loadServiceWorker(executeScript);
		const reply = await send(state, { type: 'capture', payload: {} }, 7);
		expect(reply.error).toContain('needs a rect');
	});
});

/**
 * Each case gets its own event target.
 *
 * Sharing the real `document` leaves the previous test's bridge listening on
 * it, and the first one to answer wins — so the second case would assert
 * against the first case's reply.
 */
const mountBridge = (
	chrome: unknown,
	request = 'local-toolbar:load-axe',
	detail?: unknown,
) => {
	// The bridge marks documentElement so the main world can tell "no extension"
	// from "the extension is thinking" without waiting out a timeout.
	const marked = new Map<string, string>();
	const target = Object.assign(new EventTarget(), {
		documentElement: { setAttribute: (name: string, value: string) => marked.set(name, value) },
		marked,
	});
	// eslint-disable-next-line no-new-func
	new Function('chrome', 'document', read('bridge.js'))(chrome, target);

	const reply = new Promise<{ error: string | null; result: unknown }>((resolvePromise) => {
		target.addEventListener(
			`${request}:done`,
			(event) => resolvePromise((event as CustomEvent).detail),
			{ once: true },
		);
	});
	target.dispatchEvent(new CustomEvent(request, { detail }));
	return reply;
};

describe('bridge', () => {
	it('relays the request and reports the reply back to the page world', async () => {
		const sendMessage = vi.fn((_message, callback: (reply: unknown) => void) =>
			callback({ error: null, result: null }),
		);

		const reply = await mountBridge({ runtime: { sendMessage, lastError: undefined } });
		expect(reply.error).toBe(null);
		expect(sendMessage).toHaveBeenCalledWith(
			// CustomEvent normalises an absent detail to null, and axe injection
			// takes no arguments anyway.
			{ type: 'inject-axe', payload: null },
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

		expect((await mountBridge(chrome)).error).toBe('Could not establish connection');
	});

	it('carries the payload and hands the result back', async () => {
		const sendMessage = vi.fn((message: { payload: unknown }, cb: (reply: unknown) => void) =>
			cb({ error: null, result: `saw ${JSON.stringify(message.payload)}` }),
		);
		const reply = await mountBridge(
			{ runtime: { sendMessage, lastError: undefined } },
			'local-toolbar:storage',
			{ action: 'get', key: 'k' },
		);

		expect(reply.result).toBe('saw {"action":"get","key":"k"}');
	});

	it('answers rather than hanging when the extension context is gone', async () => {
		// Reloading the extension invalidates this context while the page stays
		// open. A thrown sendMessage with no reply would leave the overlay waiting
		// on a promise that never settles.
		const chrome = {
			runtime: {
				sendMessage: () => {
					throw new Error('Extension context invalidated');
				},
				lastError: undefined,
			},
		};

		expect((await mountBridge(chrome)).error).toBe('Extension context invalidated');
	});

	it('announces itself so the page can skip the bridge when there is none', async () => {
		// Without this marker the overlay cannot distinguish a slow extension from
		// an absent one, and every storage read on the npm path pays a full
		// timeout to learn what the DOM already knows.
		const sendMessage = vi.fn((_m: unknown, cb: (reply: unknown) => void) =>
			cb({ error: null, result: null }),
		);
		const marked = new Map<string, string>();
		const target = Object.assign(new EventTarget(), {
			documentElement: { setAttribute: (name: string, value: string) => marked.set(name, value) },
		});
		// eslint-disable-next-line no-new-func
		new Function('chrome', 'document', read('bridge.js'))(
			{ runtime: { sendMessage, lastError: undefined } },
			target,
		);

		expect(marked.has('data-local-toolbar-bridge')).toBe(true);
		// The value says this relay echoes a request's own id back. It lives on the
		// same attribute so an older page bundle keeps seeing the marker it looks for.
		expect(marked.get('data-local-toolbar-bridge')).toBe('2');
	});

	it('unwraps a correlated request and echoes its id back with the reply', async () => {
		// Without the echo the page cannot tell two replies on one channel apart, and
		// the first to arrive resolves both. Unwrapping matters just as much: forwarded
		// whole, the envelope would reach the service worker as the payload and every
		// handler would read undefined out of it.
		const sendMessage = vi.fn((message: { payload: unknown }, cb: (reply: unknown) => void) =>
			cb({ error: null, result: `saw ${JSON.stringify(message.payload)}` }),
		);
		const reply = (await mountBridge(
			{ runtime: { sendMessage, lastError: undefined } },
			'local-toolbar:storage',
			{ ltId: '7', payload: { action: 'get', key: 'k' } },
		)) as { result: unknown; ltId?: string };

		expect(reply.result).toBe('saw {"action":"get","key":"k"}');
		expect(reply.ltId).toBe('7');
	});

	it('adds no id to the reply for a page bundle that sent none', async () => {
		// An older bundle listens once and reads whatever arrives; an id it never
		// asked for is harmless, but the absence is what pins the two shapes apart.
		const sendMessage = vi.fn((_m: unknown, cb: (reply: unknown) => void) =>
			cb({ error: null, result: null }),
		);
		const reply = (await mountBridge(
			{ runtime: { sendMessage, lastError: undefined } },
			'local-toolbar:storage',
			{ action: 'get', key: 'k' },
		)) as { ltId?: string };

		expect(sendMessage.mock.calls[0]?.[0]).toEqual({
			type: 'storage',
			payload: { action: 'get', key: 'k' },
		});
		expect('ltId' in reply).toBe(false);
	});

	it('serves every channel the overlay depends on', async () => {
		for (const request of [
			'local-toolbar:load-axe',
			'local-toolbar:agent-sync',
			'local-toolbar:agent-acks',
			'local-toolbar:agent-requests',
			'local-toolbar:agent-results',
			'local-toolbar:agent-health',
			'local-toolbar:capture',
			'local-toolbar:storage',
		]) {
			const sendMessage = vi.fn((_m: unknown, cb: (reply: unknown) => void) =>
				cb({ error: null, result: null }),
			);
			await mountBridge({ runtime: { sendMessage, lastError: undefined } }, request);
			expect(sendMessage).toHaveBeenCalled();
		}
	});
});
