import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgentTransport } from '../src/comments/transport.js';
import type { Comment } from '../src/comments/types.js';

const comment = (id: string, url: string): Comment => ({
	id,
	body: id,
	status: 'open',
	createdAt: 1,
	updatedAt: 1,
	url,
	selector: 'body > p:nth-of-type(1)',
	rect: { x: 0, y: 0, width: 1, height: 1 },
	viewport: { width: 100, height: 100 },
	location: null,
	preview: '<p>x</p>',
	screenshot: null,
});

interface Push {
	origin: string;
	comments: Comment[];
}

/** Every PUT the transport made, in order, already parsed. */
let pushes: Push[] = [];
/** Whether the daemon is listening. Flipping it mid-test is the point. */
let listening = false;
/** What the daemon answers with, so the ack path can be exercised. */
let reply: unknown = {};

beforeEach(() => {
	vi.useFakeTimers();
	pushes = [];
	listening = false;
	reply = {};
	vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
		if (!listening) return Promise.reject(new TypeError('Failed to fetch'));
		pushes.push(JSON.parse(String(init.body)) as Push);
		return Promise.resolve({ ok: true, json: async () => reply } as Response);
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Lets the in-flight pushes settle without advancing the retry clock. */
const settle = () => vi.advanceTimersByTimeAsync(0);

const ids = (push: Push) => push.comments.map((item) => item.id);

describe('grouping by origin', () => {
	it('files each comment under the origin of its own page', async () => {
		// Extension storage is global to the extension, not per origin, so one tab
		// holds comments from every localhost port the user has visited. Stamping
		// them all with the current tab's origin files them under whichever page
		// happened to sync last.
		listening = true;
		const transport = createAgentTransport();

		transport.sync([
			comment('a', 'http://localhost:8000/'),
			comment('b', 'http://localhost:5173/'),
			comment('c', 'http://localhost:8000/#/r/xyz'),
		]);
		await settle();

		expect(pushes.map((push) => [push.origin, ids(push)])).toEqual([
			['http://localhost:8000', ['a', 'c']],
			['http://localhost:5173', ['b']],
		]);
	});

	it('empties an origin once its last open comment is gone', async () => {
		// The daemon replaces an origin wholesale on every sync. An origin that
		// stops appearing would otherwise keep its comments there forever.
		listening = true;
		const transport = createAgentTransport();
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();
		pushes = [];

		transport.sync([]);
		await settle();

		expect(pushes).toEqual([{ origin: 'http://localhost:8000', comments: [] }]);
	});

	it('falls back to the current page for a comment with an unparseable url', async () => {
		listening = true;
		const transport = createAgentTransport();

		transport.sync([comment('a', 'not a url')]);
		await settle();

		expect(pushes.map((push) => push.origin)).toEqual([location.origin]);
	});
});

describe('reaching a daemon that started later', () => {
	it('keeps trying until the daemon is listening', async () => {
		// The reported failure: comments left before `local-toolbar mcp` was
		// running never reached it, because the only pushes are on mutation and
		// on load, and both had already happened.
		const transport = createAgentTransport();
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();
		expect(pushes).toEqual([]);

		listening = true;
		await vi.advanceTimersByTimeAsync(2000);

		expect(pushes.map(ids)).toEqual([['a']]);
	});

	it('backs off instead of hammering the port', async () => {
		const transport = createAgentTransport();
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();

		// Four windows of the base delay reach the third attempt, not the fourth:
		// 2s, then 4s, then 8s.
		await vi.advanceTimersByTimeAsync(2000 + 4000);
		listening = true;
		await vi.advanceTimersByTimeAsync(8000);

		expect(pushes.map(ids)).toEqual([['a']]);
	});

	it('sends the newest set when a retry finally lands', async () => {
		const transport = createAgentTransport();
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();

		transport.sync([comment('a', 'http://localhost:8000/'), comment('b', 'http://localhost:8000/')]);
		await settle();

		listening = true;
		await vi.advanceTimersByTimeAsync(60000);

		expect(pushes.at(-1) && ids(pushes.at(-1) as Push)).toEqual(['a', 'b']);
	});

	it('stops retrying once a push lands', async () => {
		listening = true;
		const transport = createAgentTransport();
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();
		const landed = pushes.length;

		await vi.advanceTimersByTimeAsync(120000);

		expect(pushes.length).toBe(landed);
	});

	it('does not badger an absent daemon when there is nothing to hand over', async () => {
		// Every dev page with the overlay on and no comments syncs an empty set at
		// load. Retrying that forever would put a failing request on someone
		// else's app every few seconds, for nothing an agent could want.
		const transport = createAgentTransport();
		transport.sync([]);
		await settle();

		await vi.advanceTimersByTimeAsync(120000);

		expect(pushes).toEqual([]);
	});

	it('cancels a pending retry when the overlay unmounts', async () => {
		const transport = createAgentTransport();
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();

		transport.stop();
		listening = true;
		await vi.advanceTimersByTimeAsync(120000);

		expect(pushes).toEqual([]);
	});
});

describe('what the daemon answers', () => {
	it('hands the agent-side resolutions back to the store', async () => {
		listening = true;
		const acked: string[][] = [];
		const transport = createAgentTransport((resolved) => acked.push(resolved));

		reply = { resolvedByAgent: ['a'] };
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();

		expect(acked).toEqual([['a']]);
	});

	it('reports whether the last push landed', async () => {
		const transport = createAgentTransport();
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();
		expect(transport.reachable()).toBe(false);

		listening = true;
		await vi.advanceTimersByTimeAsync(2000);
		expect(transport.reachable()).toBe(true);
	});
});
