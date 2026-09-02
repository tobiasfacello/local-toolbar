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
