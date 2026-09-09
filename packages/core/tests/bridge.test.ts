import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRIDGE_ATTRIBUTE, BRIDGE_CORRELATED, hasBridge, requestViaBridge } from '../src/bridge.js';

/** An older relay, which announces itself and echoes nothing back. */
const announce = () => document.documentElement.setAttribute(BRIDGE_ATTRIBUTE, '');
/** A relay that echoes each request's own id back with its reply. */
const announceCorrelated = () =>
	document.documentElement.setAttribute(BRIDGE_ATTRIBUTE, BRIDGE_CORRELATED);

/**
 * Answers one request, then stops listening.
 *
 * Every case shares the real `document`, so a listener left behind answers the
 * next test's request — which would let the timeout case pass or fail for a
 * reason that has nothing to do with the timeout.
 */
const replyOnce = (request: string, detail: unknown, seen: unknown[] = []) => {
	document.addEventListener(
		request,
		(event) => {
			seen.push((event as CustomEvent).detail);
			document.dispatchEvent(new CustomEvent(`${request}:done`, { detail }));
		},
		{ once: true },
	);
	return seen;
};

afterEach(() => {
	document.documentElement.removeAttribute(BRIDGE_ATTRIBUTE);
	vi.useRealTimers();
});

describe('hasBridge', () => {
	it('is false on a page no extension announced itself on', () => {
		expect(hasBridge()).toBe(false);
	});

	it('is true once the isolated-world script marked the document', () => {
		announce();
		expect(hasBridge()).toBe(true);
	});
});

describe('requestViaBridge', () => {
	it('rejects at once when there is no bridge, rather than waiting out a timeout', async () => {
		// This is the whole point of the marker. Before it existed, every storage
		// read on the npm path paid three seconds to learn what the DOM already
		// knew.
		const started = Date.now();
		await expect(requestViaBridge('local-toolbar:storage')).rejects.toThrow(
			'no extension bridge',
		);
		expect(Date.now() - started).toBeLessThan(100);
	});

	it('dispatches the request and resolves with the reply', async () => {
		announce();
		replyOnce('local-toolbar:storage', { error: null, result: 'stored' });
		await expect(requestViaBridge('local-toolbar:storage')).resolves.toBe('stored');
	});

	it('carries the detail through to the listener', async () => {
		announce();
		const seen = replyOnce('local-toolbar:capture', { error: null });
		await requestViaBridge('local-toolbar:capture', { rect: { x: 1 } });
		expect(seen).toEqual([{ rect: { x: 1 } }]);
	});

	it('rejects with the reason the bridge reported', async () => {
		announce();
		replyOnce('local-toolbar:agent-sync', { error: 'daemon answered 500' });
		await expect(requestViaBridge('local-toolbar:agent-sync')).rejects.toThrow(
			'daemon answered 500',
		);
	});

	it('takes the reply meant for it, not whichever answer lands first', async () => {
		// The reply event is the request's name plus `:done` and used to carry
		// nothing else, so two in flight on one channel both resolved from the first
		// answer to arrive — an `agent-results` acknowledgement handed back as an
		// `agent-requests` claim, or one measurement attributed to another request.
		announceCorrelated();
		const envelopes: Array<{ ltId: string; payload: unknown }> = [];
		document.addEventListener('local-toolbar:capture', (event) => {
			envelopes.push((event as CustomEvent).detail);
		});

		const first = requestViaBridge('local-toolbar:capture', { rect: { x: 1 } });
		const second = requestViaBridge('local-toolbar:capture', { rect: { x: 2 } });
		expect(envelopes).toHaveLength(2);
		// Answered out of order on purpose: the second request's answer arriving
		// first is exactly the case the ids exist for.
		for (const envelope of [envelopes[1], envelopes[0]]) {
			document.dispatchEvent(
				new CustomEvent('local-toolbar:capture:done', {
					detail: { error: null, result: envelope.payload, ltId: envelope.ltId },
				}),
			);
		}

		expect(await first).toEqual({ rect: { x: 1 } });
		expect(await second).toEqual({ rect: { x: 2 } });
	});

	it('wraps the payload only for a relay that says it echoes the id', async () => {
		// The page's bundle and the extension are installed separately, so either
		// can be the older half. An older relay would forward the envelope itself as
		// the payload, and the service worker would read no origin in it.
		announce();
		const seen = replyOnce('local-toolbar:capture', { error: null });
		await requestViaBridge('local-toolbar:capture', { rect: { x: 1 } });
		expect(seen).toEqual([{ rect: { x: 1 } }]);
	});

	it('gives up on a bridge that announced itself and then went quiet', async () => {
		// An extension reloaded mid-session leaves the attribute behind with
		// nothing listening. Without the timeout the caller would hang forever.
		vi.useFakeTimers();
		announce();
		const pending = requestViaBridge('local-toolbar:storage');
		const assertion = expect(pending).rejects.toThrow('did not answer');
		await vi.advanceTimersByTimeAsync(3100);
		await assertion;
	});
});
