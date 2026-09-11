import { spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- plain JS module, no declarations by design
import { createRequestQueue } from '../src/requests.js';

describe('createRequestQueue', () => {
	it('hands a queued request to the origin it was filed under', () => {
		const queue = createRequestQueue();
		const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

		expect(queue.claim('http://localhost:5173').map((entry: { id: string }) => entry.id)).toEqual([
			id,
		]);
	});

	it('hands each request out exactly once', () => {
		const queue = createRequestQueue();
		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

		queue.claim('http://localhost:5173');

		expect(queue.claim('http://localhost:5173')).toEqual([]);
	});

	it('keeps origins apart', () => {
		const queue = createRequestQueue();
		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

		expect(queue.claim('http://localhost:3000')).toEqual([]);
	});

	it('hands a targeted request only to the document it names', async () => {
		// An origin is not a document. With `/` and `/checkout` both open and both
		// visible, the request went to whichever tab's 2s timer fired first, which
		// answered a confident componentName and `file:line` from the wrong route
		// while `claimed` stopped the right tab from ever seeing it.
		const queue = createRequestQueue();
		const { id } = queue.enqueue({
			origin: 'http://localhost:5173',
			url: 'http://localhost:5173/checkout',
			kind: 'inspect',
			params: {},
		});

		expect(queue.claim('http://localhost:5173', 'http://localhost:5173/')).toEqual([]);
		expect(
			queue.claim('http://localhost:5173', 'http://localhost:5173/checkout?step=2#total'),
		).toEqual([{ id, kind: 'inspect', params: {} }]);
	});

	it('ignores a trailing slash, which is not a different route', async () => {
		const queue = createRequestQueue();
		const { id } = queue.enqueue({
			origin: 'http://localhost:5173',
			url: 'http://localhost:5173/checkout/',
			kind: 'inspect',
			params: {},
		});

		expect(queue.claim('http://localhost:5173', 'http://localhost:5173/checkout')).toEqual([
			{ id, kind: 'inspect', params: {} },
		]);
	});

	it('keeps a targeted request from a poll that names no document at all', async () => {
		// There is nothing to compare, and handing it out on the strength of that is
		// the silent mis-answer being closed. An overlay too old to send its URL sees
		// untargeted work only, which is all it ever saw.
		const queue = createRequestQueue();
		queue.enqueue({
			origin: 'http://localhost:5173',
			url: 'http://localhost:5173/checkout',
			kind: 'inspect',
			params: {},
		});

		expect(queue.claim('http://localhost:5173')).toEqual([]);
	});

	it('hands an untargeted request to any document on the origin', async () => {
		const queue = createRequestQueue();
		const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

		expect(queue.claim('http://localhost:5173', 'http://localhost:5173/anywhere')).toEqual([
			{ id, kind: 'audit', params: {} },
		]);
	});

	it('resolves the waiter when the browser settles it', async () => {
		const queue = createRequestQueue();
		const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

		const waiting = queue.await(id, 1000);
		queue.settle(id, { findings: ['one'] });

		expect(await waiting).toEqual({ findings: ['one'] });
	});

	it('gives up rather than hanging when no browser answers', async () => {
		const queue = createRequestQueue();
		const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

		expect(await queue.await(id, 10)).toBeNull();
	});

	it('distinguishes a claimed-but-unanswered request from nobody looking, once the budget runs out', async () => {
		// A browser can claim a request and still be mid-audit — axe plus layout
		// plus typography plus fiber resolution, all inside one poll cycle — when
		// the timeout fires. That is not the same fact as no tab being open, and
		// the caller above this needs to be able to tell the two apart.
		const queue = createRequestQueue();
		const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.claim('http://localhost:5173');

		expect(await queue.await(id, 10)).toEqual({ timedOut: true, claimed: true });
	});

	it('remembers the result if settle arrives before await is called', async () => {
		// The real caller enqueues and awaits back to back, but nothing in the
		// interface guarantees that order, and the browser answers on its own
		// poll cadence, not the agent's.
		const queue = createRequestQueue();
		const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.settle(id, { findings: ['one'] });

		expect(await queue.await(id, 1000)).toEqual({ findings: ['one'] });
	});

	it('reports whether the id it was asked to settle exists', () => {
		const queue = createRequestQueue();
		const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

		expect(queue.settle('does-not-exist', {})).toBe(false);
		expect(queue.settle(id, {})).toBe(true);
	});

	it('never hands out a request that has already been answered', async () => {
		const queue = createRequestQueue();
		const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.settle(id, { findings: [] });

		expect(queue.claim('http://localhost:5173')).toEqual([]);
	});

	it('drops the oldest pending request rather than growing without bound', () => {
		// Nothing in the interface forces a caller to await what it enqueues. A
		// caller that never does — a crash, a bug, a hostile agent — must not be
		// able to grow this map for the life of the process.
		const queue = createRequestQueue({ maxPending: 2 });
		const first = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

		const ids = queue.claim('http://localhost:5173').map((entry: { id: string }) => entry.id);
		expect(ids).not.toContain(first.id);
		expect(ids).toHaveLength(2);
	});

	it('evicts an unanswered request in preference to an answer nobody has collected', async () => {
		// The answer is the only thing in the map worth anything: the browser has
		// already gone and produced it, and the await about to be called finds it
		// waiting. Dropping that to make room made the caller wait out its whole
		// timeout to be told nobody answered, for work that had been done.
		const queue = createRequestQueue({ maxPending: 2 });
		const answered = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.settle(answered.id, { findings: ['one'] });

		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

		expect(await queue.await(answered.id, 10)).toEqual({ findings: ['one'] });
	});

	it('still drops the oldest when every entry it holds is already answered', async () => {
		// The cap has to mean something: preferring an unanswered entry cannot turn
		// into never evicting at all when there is no unanswered entry to prefer.
		const queue = createRequestQueue({ maxPending: 2 });
		const first = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		const second = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.settle(first.id, { findings: ['one'] });
		queue.settle(second.id, { findings: ['two'] });

		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

		expect(await queue.await(first.id, 10)).toBeNull();
		expect(await queue.await(second.id, 10)).toEqual({ findings: ['two'] });
	});

	it('wakes an already-registered waiter immediately when its entry gets evicted', async () => {
		const queue = createRequestQueue({ maxPending: 1 });
		const { id: first } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		// A long timeout, deliberately: this only proves anything if resolving
		// null took nowhere near it.
		const waiting = queue.await(first, 5000);

		const start = Date.now();
		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} }); // trips the cap

		expect(await waiting).toBeNull();
		expect(Date.now() - start).toBeLessThan(200);
	});

	it('resolves immediately for an id evicted before await was ever called on it', async () => {
		// The gap this covers: any async pause between enqueue and await, or a
		// burst of concurrent enqueues, can trip the cap before a waiter for the
		// evicted id exists to be woken. Without a tombstone, await() later finds
		// nothing to say "already gone" and waits out the full timeout instead.
		const queue = createRequestQueue({ maxPending: 1 });
		const { id: first } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} }); // evicts `first` unwatched

		const start = Date.now();
		expect(await queue.await(first, 5000)).toBeNull();
		expect(Date.now() - start).toBeLessThan(200);
	});

	it('bounds the tombstone set the same way it bounds the queue itself', async () => {
		const queue = createRequestQueue({ maxPending: 2 });
		const { id: first } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		// Evicts `first` (no waiter yet), then evicts enough further entries to
		// push `first`'s own tombstone back out of the bounded set.
		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
		queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

		const start = Date.now();
		expect(await queue.await(first, 50)).toBeNull();
		// The tombstone aged out, so this had to fall through to the real timer
		// instead of short-circuiting — proof the tombstone set does not grow
		// without bound either.
		expect(Date.now() - start).toBeGreaterThanOrEqual(45);
	});

	it('clears the timeout when the browser answers before it fires', async () => {
		// A timer left running after its promise has already settled is a leak in
		// waiting: it holds the process open for nothing and does needless work
		// when it finally fires.
		vi.useFakeTimers();
		try {
			const queue = createRequestQueue();
			const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
			const waiting = queue.await(id, 1000);
			expect(vi.getTimerCount()).toBe(1);

			queue.settle(id, { findings: ['one'] });
			expect(vi.getTimerCount()).toBe(0);

			await expect(waiting).resolves.toEqual({ findings: ['one'] });
		} finally {
			vi.useRealTimers();
		}
	});

	it(
		'does not hold the process open while an answer is pending',
		async () => {
			// A real end-to-end check rather than an inspection of internals: a
			// script that only ever calls await() with a long timeout must still
			// let node exit on its own, because nothing else is keeping the event
			// loop alive. If the timer were left ref'd this would hang for 60s.
			const modulePath = new URL('../src/requests.js', import.meta.url).href;
			const script = [
				`import { createRequestQueue } from '${modulePath}';`,
				'const queue = createRequestQueue();',
				"const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });",
				'queue.await(id, 60000);',
			].join('\n');

			const child = spawn(process.execPath, ['--input-type=module', '-e', script]);
			const exitCode = await new Promise<number | null>((resolve) => {
				const guard = setTimeout(() => {
					child.kill();
					resolve(null);
				}, 4000);
				child.on('exit', (code) => {
					clearTimeout(guard);
					resolve(code);
				});
			});

			expect(exitCode).toBe(0);
		},
		8000,
	);
});
