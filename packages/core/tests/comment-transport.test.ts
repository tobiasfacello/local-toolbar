import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRIDGE_ATTRIBUTE } from '../src/bridge.js';
import {
	createAgentTransport,
	MAX_SYNC_BYTES,
	trimForSync,
} from '../src/comments/transport.js';
import type { AgentRequest } from '../src/comments/requests.js';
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
	attachments: [],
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
/** Every GET /acks or GET /requests the transport made, in order. */
let asked: string[] = [];
/** What GET /acks answers with. */
let acks: string[] = [];
/** What GET /requests answers with. */
let claimed: AgentRequest[] = [];
/** Every PUT /results the transport made, in order, already parsed. */
let settled: Array<{ id: string; result: unknown }> = [];

beforeEach(() => {
	vi.useFakeTimers();
	pushes = [];
	asked = [];
	acks = [];
	claimed = [];
	settled = [];
	listening = false;
	reply = {};
	vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
		if (!listening) return Promise.reject(new TypeError('Failed to fetch'));
		const path = new URL(String(url)).pathname;
		if (init?.method === 'PUT' && path === '/results') {
			settled.push(JSON.parse(String(init.body)) as { id: string; result: unknown });
			return Promise.resolve({ ok: true, json: async () => ({ ok: true }) } as Response);
		}
		if (init?.method === 'PUT') {
			pushes.push(JSON.parse(String(init.body)) as Push);
			return Promise.resolve({ ok: true, json: async () => reply } as Response);
		}
		asked.push(String(url));
		if (path === '/requests') {
			return Promise.resolve({ ok: true, json: async () => ({ requests: claimed }) } as Response);
		}
		return Promise.resolve({ ok: true, json: async () => ({ ids: acks }) } as Response);
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Lets the in-flight pushes settle without advancing the retry clock. */
const settle = () => vi.advanceTimersByTimeAsync(0);

/**
 * The claim URL, which names this document and not only its origin.
 *
 * An origin can have several tabs open on different routes, and a request the
 * agent aimed at one of them must not be claimed by another.
 */
const requestsFor = (origin: string) =>
	`http://127.0.0.1:7331/requests?origin=${encodeURIComponent(origin)}` +
	`&url=${encodeURIComponent(location.href)}`;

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

	it('does not badger an absent daemon with a comment push when there is nothing to hand over', async () => {
		// Every dev page with the overlay on and no comments syncs an empty set at
		// load. There is genuinely nothing to PUT in that case — retrying is a
		// `/health` probe now (see the describe block below), never a `/comments`
		// push with an empty body.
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

describe('probing for a daemon before there is anything to push it', () => {
	it('learns a daemon is there even with nothing to sync yet', async () => {
		// This is the state a page with zero comments starts in and, absent a
		// mutation, never leaves: nothing pushed, nothing held. A push has no way
		// to report on a daemon it never had anything to send — `/health` is what
		// turns that silence into an actual answer.
		const transport = createAgentTransport();
		transport.sync([]);
		await settle();
		expect(transport.reachable()).toBe(false);

		listening = true;
		await vi.advanceTimersByTimeAsync(2000);

		expect(transport.reachable()).toBe(true);
	});

	it('backs off instead of hammering a daemon that never answers', async () => {
		// The regression `held` originally existed to prevent: a page with
		// nothing to say must not poll a nonexistent daemon at the 2s cadence
		// `pollAcks` itself runs on, for the life of the tab. `probeHealth` rides
		// the same capped backoff a comment-push retry already gets, rather than
		// running unconditionally on every tick.
		let healthCalls = 0;
		vi.stubGlobal('fetch', (url: string) => {
			if (new URL(String(url)).pathname === '/health') healthCalls += 1;
			return Promise.reject(new TypeError('Failed to fetch'));
		});

		const transport = createAgentTransport();
		transport.sync([]);
		await settle();

		// The first probe waits for `pollAcks`'s own first tick at 2s (there is no
		// immediate attempt the way a comment push gets from `sync` itself).
		// Cumulative windows from there land at 2s, 6s, 14s, 30s, then every 30s
		// once the ceiling is reached: 60s, 90s, 120s — seven attempts inside
		// 120s total, not the sixty a bare 2s cadence would produce.
		await vi.advanceTimersByTimeAsync(120000);

		expect(healthCalls).toBe(7);
	});

	it('keeps the acks/requests round off the whole time no daemon has ever answered', async () => {
		// `pollAcks` itself must stay quiet regardless of how the backoff above is
		// paced — this is the guard `held` alone used to provide, now shared with
		// `reachable()`.
		const transport = createAgentTransport();
		transport.sync([]);
		await settle();

		await vi.advanceTimersByTimeAsync(120000);

		expect(asked).toEqual([]);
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

describe('learning about a resolution without a reload', () => {
	/** Puts an origin on the daemon, which is what gives the page something to ask about. */
	const handOver = async (transport: { sync: (comments: Comment[]) => void }) => {
		listening = true;
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();
		asked = [];
	};

	it('applies a resolution while the page just sits there', async () => {
		// The reported failure: resolving through the MCP left the pin on the page
		// until the user reloaded, because the reply to a push was the only channel
		// and the page pushes on mutation and on load only.
		const acked: string[][] = [];
		const transport = createAgentTransport((ids) => acked.push(ids));
		await handOver(transport);

		acks = ['a'];
		await vi.advanceTimersByTimeAsync(2000);

		expect(acked).toEqual([['a']]);
	});

	it('asks each origin only about its own comments', async () => {
		const transport = createAgentTransport();
		await handOver(transport);

		await vi.advanceTimersByTimeAsync(2000);

		// Acks and queued requests are two questions on the same round, not two
		// separate schedules — but they carry different origins on purpose: an ack
		// answers a comment pushed from any port this tab holds, a request is work
		// only this document can do.
		expect(asked).toEqual([
			'http://127.0.0.1:7331/acks?origin=http%3A%2F%2Flocalhost%3A8000',
			requestsFor(location.origin),
		]);
	});

	it('asks about this page on its own behalf once a daemon is confirmed running, even with nothing held', async () => {
		// This is the defect the widened guard exists to fix: a page with no
		// comments never gets an entry in `held`, but a daemon that answers at all
		// is reason enough to ask about the one origin this page can speak for.
		listening = true;
		createAgentTransport();

		await vi.advanceTimersByTimeAsync(2000);

		expect(asked).toEqual([
			'http://127.0.0.1:7331/health',
			`http://127.0.0.1:7331/acks?origin=${encodeURIComponent(location.origin)}`,
			requestsFor(location.origin),
		]);
	});

	it('never asks anything when there is no daemon to confirm', async () => {
		// The regression `held` originally existed to prevent, still checked here
		// directly: a page with nothing held and no daemon reachable must not poll
		// at all, not even the health probe that could have widened the guard.
		createAgentTransport();

		await vi.advanceTimersByTimeAsync(6000);

		expect(asked).toEqual([]);
	});

	it('stays quiet while the tab is in the background', async () => {
		const transport = createAgentTransport();
		await handOver(transport);

		const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
		await vi.advanceTimersByTimeAsync(6000);
		visibility.mockRestore();

		expect(asked).toEqual([]);
	});

	it('stops asking once the overlay unmounts', async () => {
		// The timer would otherwise outlive the overlay and go on polling for a page
		// nobody owns any more.
		const transport = createAgentTransport();
		await handOver(transport);

		transport.stop();
		await vi.advanceTimersByTimeAsync(6000);

		expect(asked).toEqual([]);
	});
});

describe('answering requests the agent queued', () => {
	/** Puts an origin on the daemon, which is what gives the page something to be asked about. */
	const handOver = async (transport: { sync: (comments: Comment[]) => void }) => {
		listening = true;
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();
	};

	it('claims a queued request, executes it, and reports the answer back', async () => {
		const onRequest = vi.fn().mockResolvedValue({ findings: [] });
		const transport = createAgentTransport(undefined, onRequest);
		await handOver(transport);

		claimed = [{ id: 'r1', kind: 'audit', params: {} }];
		await vi.advanceTimersByTimeAsync(2000);

		expect(onRequest).toHaveBeenCalledWith({ id: 'r1', kind: 'audit', params: {} });
		expect(settled).toEqual([{ id: 'r1', result: { findings: [] } }]);
	});

	it('executes nothing when the daemon has nothing queued', async () => {
		const onRequest = vi.fn();
		const transport = createAgentTransport(undefined, onRequest);
		await handOver(transport);

		await vi.advanceTimersByTimeAsync(2000);

		expect(onRequest).not.toHaveBeenCalled();
		expect(settled).toEqual([]);
	});

	it('settles every request claimed in the same round, one at a time', async () => {
		const onRequest = vi.fn(async (request: AgentRequest) => `done ${request.id}`);
		const transport = createAgentTransport(undefined, onRequest);
		await handOver(transport);

		claimed = [
			{ id: 'r1', kind: 'audit', params: {} },
			{ id: 'r2', kind: 'inspect', params: {} },
		];
		await vi.advanceTimersByTimeAsync(2000);

		expect(settled).toEqual([
			{ id: 'r1', result: 'done r1' },
			{ id: 'r2', result: 'done r2' },
		]);
	});

	it('answers null when no executor is wired, rather than leaving the request unsettled', async () => {
		// `bootstrap.ts` always wires one, but a caller that only cares about acks
		// — every test above this describe block — must not have to supply a
		// second argument, and the daemon still deserves an answer either way.
		const transport = createAgentTransport();
		await handOver(transport);

		claimed = [{ id: 'r1', kind: 'audit', params: {} }];
		await vi.advanceTimersByTimeAsync(2000);

		expect(settled).toEqual([{ id: 'r1', result: null }]);
	});
});

describe('claiming a request for a page that never held a comment', () => {
	it('still claims a request queued for this origin, with a daemon that is actually running', async () => {
		// The reported defect: `held` fills only from a landed push of *open
		// comments*. `store.load()` calls `sync([])` on every page with nothing
		// saved, which never touches `held` at all — so the poll `held` used to
		// gate on stayed off for the entire life of the tab, no matter how long a
		// request sat queued for this exact origin, with the daemon answering
		// every other question just fine.
		listening = true;
		const onRequest = vi.fn().mockResolvedValue({ findings: [] });
		const transport = createAgentTransport(undefined, onRequest);
		transport.sync([]); // what `store.load()` sends for a page with no comments
		await settle();

		claimed = [{ id: 'r1', kind: 'audit', params: {} }];
		await vi.advanceTimersByTimeAsync(2000);

		expect(onRequest).toHaveBeenCalledWith({ id: 'r1', kind: 'audit', params: {} });
		expect(settled).toEqual([{ id: 'r1', result: { findings: [] } }]);
	});
});

describe('claiming a request for the document that will actually run it', () => {
	it('never claims work queued for another origin, while still holding its comments', async () => {
		// The Critical this splits the two origin sets over: `held` is not this
		// page's origin set — one tab's extension storage carries comments left on
		// every localhost port. Claiming over `held` let a tab on this origin take
		// a request the agent queued for :8000, run it against *this* document, and
		// settle it as the answer: confident `file:line` from the wrong app, into a
		// machine that then edits code on the strength of it.
		listening = true;
		const onRequest = vi.fn().mockResolvedValue({ findings: [] });
		const transport = createAgentTransport(undefined, onRequest);
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();
		asked = [];

		acks = ['a'];
		claimed = [{ id: 'r1', kind: 'audit', params: {} }];
		await vi.advanceTimersByTimeAsync(2000);

		expect(asked).toContain(requestsFor(location.origin));
		expect(asked).not.toContain(requestsFor('http://localhost:8000'));
		// The ack half is legitimately every held origin, and stays that way.
		expect(asked).toContain('http://127.0.0.1:7331/acks?origin=http%3A%2F%2Flocalhost%3A8000');
	});
});

describe('a daemon that goes away mid-session', () => {
	/** Counts every attempt, including the ones that never reach a daemon. */
	const countingFetch = (alive: { now: boolean }, calls: string[]) => {
		vi.stubGlobal('fetch', (url: string) => {
			calls.push(new URL(String(url)).pathname);
			if (!alive.now) return Promise.reject(new TypeError('Failed to fetch'));
			return Promise.resolve({
				ok: true,
				json: async () => ({ ok: true, ids: [], requests: [] }),
			} as Response);
		});
	};

	/** Gets `reachable` established with nothing held, then kills the daemon. */
	const establishThenKill = async (alive: { now: boolean }, calls: string[]) => {
		const transport = createAgentTransport();
		transport.sync([]);
		await settle();
		await vi.advanceTimersByTimeAsync(2000);
		expect(transport.reachable()).toBe(true);
		alive.now = false;
		calls.length = 0;
		return transport;
	};

	it('backs off again instead of asking every two seconds for the life of the tab', async () => {
		// `reachable` only ever ratcheted one way: once true, nothing set it back,
		// so a daemon that died mid-session left the page fetching on the 2s
		// cadence forever — the exact outcome `probeHealth`'s backoff exists to
		// prevent, reintroduced from the other side.
		const alive = { now: true };
		const calls: string[] = [];
		countingFetch(alive, calls);
		const transport = await establishThenKill(alive, calls);

		// Seven ticks. The first is the round that discovers the daemon is gone,
		// which re-arms the probe at the base delay; from there the ramp doubles
		// (2s, 4s, 8s) and the ticks in between are skipped entirely.
		await vi.advanceTimersByTimeAsync(14000);

		expect(transport.reachable()).toBe(false);
		expect(calls).toEqual(['/acks', '/requests', '/health', '/health']);
	});

	it('leaves nothing armed when the overlay unmounts after a failed round', async () => {
		// The leak the health probe was deliberately kept off a `setTimeout` chain
		// to avoid: nothing this backoff arms may outlive the poller interval
		// `stop()` clears synchronously.
		const alive = { now: true };
		const calls: string[] = [];
		countingFetch(alive, calls);
		const transport = await establishThenKill(alive, calls);

		await vi.advanceTimersByTimeAsync(2000);
		const afterFailure = calls.length;
		transport.stop();
		alive.now = true;
		await vi.advanceTimersByTimeAsync(120000);

		expect(calls.length).toBe(afterFailure);
	});

	it('does not call a daemon gone just because it answered with a status', async () => {
		// Found in the browser, against the published daemon: it has no GET
		// /requests route yet and answers 404. That is an answer, so the channel is
		// up — treating it as gone would put "no agent listening" in front of a
		// user whose agent is listening, and re-probe `/health` on every round for
		// the life of the tab.
		const calls: string[] = [];
		vi.stubGlobal('fetch', (url: string) => {
			const path = new URL(String(url)).pathname;
			calls.push(path);
			if (path === '/requests') {
				return Promise.resolve({ ok: false, status: 404, json: async () => ({}) } as Response);
			}
			return Promise.resolve({ ok: true, json: async () => ({ ok: true, ids: [] }) } as Response);
		});

		const transport = createAgentTransport();
		transport.sync([]);
		await settle();
		await vi.advanceTimersByTimeAsync(2000);
		expect(transport.reachable()).toBe(true);

		calls.length = 0;
		await vi.advanceTimersByTimeAsync(2000);

		expect(calls).toEqual(['/acks', '/requests']);
	});

	it('comes back on its own once the daemon answers again', async () => {
		const alive = { now: true };
		const calls: string[] = [];
		countingFetch(alive, calls);
		const transport = await establishThenKill(alive, calls);

		await vi.advanceTimersByTimeAsync(2000);
		expect(transport.reachable()).toBe(false);

		alive.now = true;
		await vi.advanceTimersByTimeAsync(2000);

		expect(transport.reachable()).toBe(true);
	});
});

describe('reaching the daemon through the extension relay', () => {
	afterEach(() => {
		document.documentElement.removeAttribute(BRIDGE_ATTRIBUTE);
	});

	/** Answers one DOM event the way `apps/extension/src/bridge.js` would, once. */
	const answerOnce = (request: string, detail: unknown, seen: string[]) => {
		document.addEventListener(
			request,
			() => {
				seen.push(request);
				document.dispatchEvent(new CustomEvent(`${request}:done`, { detail }));
			},
			{ once: true },
		);
	};

	it('claims and settles a request through the bridge, never paying the direct-fetch timeout', async () => {
		// Regression for the gap the extension's own channel tables used to leave:
		// `local-toolbar:agent-requests` and `local-toolbar:agent-results` are
		// dispatched here exactly as `apps/extension/src/bridge.js` now relays
		// them. Advancing only one poll interval (2s), well under the bridge's own
		// 3s timeout, is what proves nothing here is waiting that timeout out.
		document.documentElement.setAttribute(BRIDGE_ATTRIBUTE, '');
		listening = true; // a safety net only — nothing in this test should reach fetch.
		const relayed: string[] = [];
		const onRequest = vi.fn().mockResolvedValue({ findings: [] });
		const transport = createAgentTransport(undefined, onRequest);

		answerOnce('local-toolbar:agent-sync', { error: null, result: { resolvedByAgent: [] } }, relayed);
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();

		answerOnce('local-toolbar:agent-acks', { error: null, result: { ids: [] } }, relayed);
		answerOnce(
			'local-toolbar:agent-requests',
			{ error: null, result: { requests: [{ id: 'r1', kind: 'audit', params: {} }] } },
			relayed,
		);
		answerOnce('local-toolbar:agent-results', { error: null, result: null }, relayed);

		await vi.advanceTimersByTimeAsync(2000);

		expect(relayed).toEqual([
			'local-toolbar:agent-sync',
			'local-toolbar:agent-acks',
			'local-toolbar:agent-requests',
			'local-toolbar:agent-results',
		]);
		expect(onRequest).toHaveBeenCalledWith({ id: 'r1', kind: 'audit', params: {} });
		// The fallback this test's stub would have recorded, had anything fallen
		// through to it instead of the bridge answering.
		expect(asked).toEqual([]);
		expect(pushes).toEqual([]);
	});

	it('learns a daemon is there through the bridge, with nothing to push it', async () => {
		// Same shape as the request/result pair above, for `probeHealth`: a page
		// with no comments has nothing to relay through `local-toolbar:agent-sync`,
		// so this is the one channel that has to work standing on its own. It
		// only runs from `pollAcks`'s own first tick, not from `sync` itself — see
		// `pollAcks`'s doc comment for why it is not driven by `flush`.
		document.documentElement.setAttribute(BRIDGE_ATTRIBUTE, '');
		const relayed: string[] = [];
		const transport = createAgentTransport();

		answerOnce('local-toolbar:agent-health', { error: null, result: { ok: true } }, relayed);
		transport.sync([]);
		await settle();

		await vi.advanceTimersByTimeAsync(2000);

		expect(relayed).toContain('local-toolbar:agent-health');
		expect(transport.reachable()).toBe(true);
		expect(asked).toEqual([]);
		expect(pushes).toEqual([]);
	});
});

describe('not starting a second round while one is still in flight', () => {
	it('waits for the first round to finish asking before a later interval starts another', async () => {
		// The relay gap above made this a real risk rather than a theoretical one:
		// `claimRequests` alone can now take as long as a relay that never answers,
		// which can outlast the 2s interval this poll runs on.
		//
		// A plain object rather than a `let`: TypeScript narrows a `let` reassigned
		// only inside a nested closure to `never` at a later read (a known
		// control-flow-analysis quirk), which a property on an object sidesteps.
		const release: { acks: (() => void) | null } = { acks: null };
		let ackCalls = 0;
		let requestCalls = 0;

		vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
			const path = new URL(String(url)).pathname;
			if (init?.method === 'PUT' && path === '/comments') {
				return Promise.resolve({ ok: true, json: async () => ({}) } as Response);
			}
			if (path === '/acks') {
				ackCalls += 1;
				// Hangs until the test releases it — standing in for a relay, or a
				// request round's own DOM work, that has not answered yet.
				return new Promise<Response>((resolve) => {
					release.acks = () => resolve({ ok: true, json: async () => ({ ids: [] }) } as Response);
				});
			}
			requestCalls += 1;
			return Promise.resolve({ ok: true, json: async () => ({ requests: [] }) } as Response);
		});

		const transport = createAgentTransport();
		transport.sync([comment('a', 'http://localhost:8000/')]);
		await settle();

		// Two full interval windows pass while the first ack check is still
		// pending. Without the guard, the second tick would call `askAcks` again.
		await vi.advanceTimersByTimeAsync(4000);

		expect(ackCalls).toBe(1);
		expect(requestCalls).toBe(0);

		release.acks?.();
		await settle();

		expect(ackCalls).toBe(1);
		expect(requestCalls).toBe(1);
	});
});

/**
 * Restores whatever `unhandledRejection` listeners were already registered
 * (Vitest installs its own, to fail a run over one) once `run` settles.
 *
 * `onAck` and `onRequest` are caller-supplied and, today, never throw — but
 * proving `pollAcks` recovers when one does necessarily means making one
 * throw, and `setInterval(() => void pollAcks(), ...)` discards that promise
 * by design, exactly as it does when nothing throws. Without lifting Vitest's
 * own listener out of the way for that one window, this test's rejection
 * would still report as a run-failing "unhandled error" alongside the passing
 * assertion that is the actual point of the test.
 */
const withSuppressedRejections = async (run: () => Promise<void>): Promise<void> => {
	const existing = process.listeners('unhandledRejection');
	process.removeAllListeners('unhandledRejection');
	process.on('unhandledRejection', () => {});
	try {
		await run();
	} finally {
		process.removeAllListeners('unhandledRejection');
		for (const listener of existing) process.on('unhandledRejection', listener as NodeJS.UnhandledRejectionListener);
	}
};

describe('keeping a caller-supplied callback from stranding the poll', () => {
	it('resets `polling` after onAck throws, so the very next tick still runs', () =>
		withSuppressedRejections(async () => {
			// Dormant today — `resolveMany` is plain synchronous store logic — but a
			// `polling` flag stuck true after any future exception would silently
			// disable every poll for the rest of the tab's life, acks included.
			listening = true;
			const onAck = vi.fn(() => {
				throw new Error('boom');
			});
			const transport = createAgentTransport(onAck);
			transport.sync([comment('a', 'http://localhost:8000/')]);
			await settle();

			acks = ['a'];
			await vi.advanceTimersByTimeAsync(2000);
			await vi.advanceTimersByTimeAsync(2000);

			expect(onAck).toHaveBeenCalledTimes(2);
		}));

	it('resets `polling` after onRequest throws, so the very next tick still runs', () =>
		withSuppressedRejections(async () => {
			listening = true;
			const onRequest = vi.fn().mockRejectedValue(new Error('boom'));
			const transport = createAgentTransport(undefined, onRequest);
			transport.sync([comment('a', 'http://localhost:8000/')]);
			await settle();

			claimed = [{ id: 'r1', kind: 'audit', params: {} }];
			await vi.advanceTimersByTimeAsync(2000);
			await vi.advanceTimersByTimeAsync(2000);

			expect(onRequest).toHaveBeenCalledTimes(2);
		}));
});

describe('pushing more than the daemon accepts', () => {
	const heavy = (id: string, createdAt: number, dataLength: number): Comment => ({
		...comment(id, 'http://localhost:8000/'),
		createdAt,
		attachments: [
			{
				id: `${id}-a`,
				name: null,
				mime: 'image/webp',
				width: 1,
				height: 1,
				data: 'd'.repeat(dataLength),
			},
		],
	});

	/** Two of these together are over the ceiling; one alone is not. */
	const big = Math.ceil(MAX_SYNC_BYTES * 0.6);

	it('leaves a payload that already fits completely alone', () => {
		const comments = [heavy('a', 1, 100), heavy('b', 2, 100)];
		expect(trimForSync(comments)).toEqual(comments);
	});

	it('sheds image bytes instead of dropping comments', () => {
		// The daemon refuses an oversized body outright, which would take every
		// comment on that origin with it. Losing pixels beats the agent going blind.
		const trimmed = trimForSync([heavy('old', 1, big), heavy('new', 2, big)]);
		expect(trimmed.map((entry) => entry.id)).toEqual(['old', 'new']);
	});

	it('sheds from the oldest first', () => {
		// The newest comment is the one the user is looking at right now.
		const trimmed = trimForSync([heavy('old', 1, big), heavy('new', 2, big)]);
		expect(trimmed.find((entry) => entry.id === 'old')?.attachments).toEqual([]);
		expect(trimmed.find((entry) => entry.id === 'new')?.attachments).toHaveLength(1);
	});

	it('sheds by age, not by the order it was handed', () => {
		const trimmed = trimForSync([heavy('new', 2, big), heavy('old', 1, big)]);
		expect(trimmed.find((entry) => entry.id === 'old')?.attachments).toEqual([]);
		expect(trimmed.find((entry) => entry.id === 'new')?.attachments).toHaveLength(1);
	});

	it('stops shedding the moment it fits', () => {
		// Exactly at the ceiling still fits, so stripping the older one is enough.
		const trimmed = trimForSync([
			heavy('old', 1, MAX_SYNC_BYTES),
			heavy('new', 2, MAX_SYNC_BYTES),
		]);
		expect(trimmed.find((entry) => entry.id === 'new')?.attachments).toHaveLength(1);
	});

	it('keeps shedding until it fits, even if that means all of them', () => {
		const trimmed = trimForSync([
			heavy('a', 1, MAX_SYNC_BYTES + 1),
			heavy('b', 2, MAX_SYNC_BYTES + 1),
		]);
		expect(trimmed.every((entry) => entry.attachments.length === 0)).toBe(true);
		expect(trimmed).toHaveLength(2);
	});

	it('counts the screenshot too, not only the attachments', () => {
		// The automatic screenshot is a data URI on the same payload; ignoring it
		// would let the push sail past the ceiling it exists to respect.
		const one = { ...heavy('a', 1, 0), attachments: [], screenshot: 'd'.repeat(big) };
		const two = { ...heavy('b', 2, 0), attachments: [], screenshot: 'd'.repeat(big) };
		expect(trimForSync([one, two]).find((entry) => entry.id === 'a')?.screenshot).toBeNull();
	});

	it('trims each origin separately, since each is its own request', async () => {
		// The ceiling is on one PUT's body. Weighing the whole set together would
		// shed images from an origin whose own request was never over the limit.
		listening = true;
		const transport = createAgentTransport();

		transport.sync([
			{ ...heavy('a', 1, big), url: 'http://localhost:8000/' },
			{ ...heavy('b', 2, big), url: 'http://localhost:5173/' },
		]);
		await settle();

		expect(pushes).toHaveLength(2);
		for (const push of pushes) {
			expect(push.comments[0].attachments).toHaveLength(1);
		}
	});
});
