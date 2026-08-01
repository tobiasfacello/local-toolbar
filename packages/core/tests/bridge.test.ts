import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRIDGE_ATTRIBUTE, hasBridge, requestViaBridge } from '../src/bridge.js';

const announce = () => document.documentElement.setAttribute(BRIDGE_ATTRIBUTE, '');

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
