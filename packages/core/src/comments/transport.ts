import { requestViaBridge } from '../bridge.js';
import type { AgentRequest } from './requests.js';
import type { Comment, CommentRect } from './types.js';

const SYNC = 'local-toolbar:agent-sync';
const ACKS = 'local-toolbar:agent-acks';
const REQUESTS = 'local-toolbar:agent-requests';
const RESULTS = 'local-toolbar:agent-results';
const HEALTH = 'local-toolbar:agent-health';
const CAPTURE = 'local-toolbar:capture';

/** Where the agent daemon listens. Loopback only: nothing here should be remote. */
export const DAEMON_ORIGIN = 'http://127.0.0.1:7331';

/**
 * How long to wait before offering a failed push again, and the ceiling it
 * doubles towards.
 *
 * The normal order of work is what makes this necessary: comments get left
 * while no daemon is running, and the agent is started afterwards to collect
 * them. Pushing only on mutation and on load lost that entire session — the
 * browser held the comments, the daemon had never heard of them, and nothing
 * short of a reload would say so.
 *
 * `pollAcks`'s own health probe reuses these same two constants for an
 * unrelated reason: a `setTimeout` chain armed by `flush`/`schedule` can
 * still be ticking when `stop()` clears the *next* one, because `flush` is
 * async and can finish arming a new timer after `stop()` already ran and saw
 * nothing to clear — a page mounted and torn down between two ticks leaks a
 * chain `stop()` can never reach. `pollAcks` cannot leak that way: it only
 * ever reacts to the `poller` interval `stop()` already clears synchronously,
 * so it is the only safe place to retry indefinitely.
 */
const RETRY_BASE_MS = 2000;
const RETRY_MAX_MS = 30000;

/**
 * How often the page asks whether the agent resolved anything.
 *
 * The reply to a push used to be the only channel a resolution had, and the page
 * pushes on mutation and on load only — so a comment closed from the agent side
 * stayed on the page until the user reloaded. Two seconds is below the threshold
 * where a pin disappearing reads as a delay rather than as a consequence, and it
 * costs one loopback request against a daemon that is already local.
 */
const ACK_POLL_MS = 2000;

interface SyncReply {
	resolvedByAgent?: string[];
}

interface AckReply {
	ids?: string[];
}

interface RequestsReply {
	requests?: AgentRequest[];
}

/**
 * Called with the ids the agent resolved on its side.
 *
 * This is what closes the loop. The browser stays the source of truth — pins
 * have to survive with no agent running — so an agent that marked a comment
 * done has no way to say so except in the answer to a sync. Without applying
 * it, the next push would resurrect the comment it just finished.
 */
export type AckHandler = (ids: string[]) => void;

/**
 * Answers one request the agent queued.
 *
 * Handed in rather than imported: turning a request into a result touches the
 * DOM, the fiber tree and the findings store, none of which this file knows
 * about — that is `comments/requests.ts`'s `executeRequest`, wired in by
 * `bootstrap.ts` once the overlay it needs exists. This file's job stays
 * exactly what it already was for acks — reach the daemon, by whichever route
 * is open, on the schedule that already runs.
 */
export type RequestHandler = (request: AgentRequest) => Promise<unknown>;

/**
 * Below the daemon's 8 MB body limit, with room for the JSON around the images.
 *
 * See `apps/bridge/src/http.js` — a body past that ceiling is refused whole. A
 * push carries an origin's entire open set, so one comment too many would cost
 * the agent every comment on that origin, not one image.
 */
export const MAX_SYNC_BYTES = 7 * 1024 * 1024;

const weigh = (comments: Comment[]): number =>
	comments.reduce(
		(total, comment) =>
			total +
			(comment.screenshot?.length ?? 0) +
			comment.attachments.reduce((sum, item) => sum + item.data.length, 0),
		0,
	);

const stripImages = (comment: Comment): Comment => ({
	...comment,
	screenshot: null,
	attachments: [],
});

/**
 * Sheds image bytes, oldest first, until the payload fits.
 *
 * The comments themselves always travel. An attachment that crossed once is
 * already a file on the daemon's disk and stays there, so shedding it usually
 * costs nothing; the case where it genuinely costs something — a daemon starting
 * cold behind a backlog this large — still beats the agent seeing no comments at
 * all. The newest comment keeps its images longest because it is the one the
 * user is looking at.
 */
export const trimForSync = (comments: Comment[]): Comment[] => {
	let next = comments;
	if (weigh(next) <= MAX_SYNC_BYTES) return next;

	const oldestFirst = [...comments].sort((a, b) => a.createdAt - b.createdAt);
	for (const comment of oldestFirst) {
		next = next.map((entry) => (entry.id === comment.id ? stripImages(entry) : entry));
		if (weigh(next) <= MAX_SYNC_BYTES) break;
	}
	return next;
};

/**
 * The origin a comment belongs to, which is not necessarily this page's.
 *
 * Extension storage is scoped to the extension rather than to an origin, so a
 * single tab holds every comment the user has left on every localhost port.
 * Stamping them all with `location.origin` filed them under whichever page
 * synced last, and syncing from two ports left the daemon holding each comment
 * twice, once per origin.
 */
const originOf = (url: string): string => {
	try {
		return new URL(url).origin;
	} catch {
		return location.origin;
	}
};

const groupByOrigin = (comments: Comment[]): Map<string, Comment[]> => {
	const groups = new Map<string, Comment[]>();
	for (const comment of comments) {
		const origin = originOf(comment.url);
		const group = groups.get(origin);
		if (group) group.push(comment);
		else groups.set(origin, [comment]);
	}
	return groups;
};

/**
 * Tries the extension relay, then loopback, and says when neither answered.
 *
 * Both legs are here for the reason they are everywhere in this file: the
 * extension relays when it is there, and the npm path reaches loopback from the
 * page directly. What a reply *means* stays the caller's business — a status the
 * daemon chose is an answer to a poll and a failure to a push — so each leg is
 * passed as the code that reads its own reply, and the one thing all of them
 * agreed on is what this returns: `null` for nobody listening at all.
 */
const reachDaemon = async <T>(
	relay: () => Promise<T>,
	loopback: () => Promise<T>,
): Promise<T | null> => {
	try {
		return await relay();
	} catch {
		// No extension relaying for this page. On the npm path the page and the
		// daemon are both on localhost, so a direct request works.
	}
	try {
		return await loopback();
	} catch {
		return null;
	}
};

/**
 * Mirrors the open set to the local agent daemon, one PUT per origin.
 *
 * Still silent on failure: the daemon is optional, there may be no agent
 * running, and comments have to work either way — so a failed push is a normal
 * state, not an error worth interrupting anyone over. What it is no longer is
 * final. Storage holds the truth and the transport keeps offering it until
 * something answers.
 *
 * The full set for an origin goes every time rather than a delta, for the
 * reason it always did: any single message can be the first one a freshly
 * started daemon receives, and a delta against a state it never had would leave
 * it permanently wrong.
 */
export const createAgentTransport = (
	onAck: AckHandler = () => {},
	onRequest: RequestHandler = () => Promise.resolve(null),
) => {
	let reachable = false;
	/** The set waiting to go out. Null once everything has been delivered. */
	let pending: Comment[] | null = null;
	let sending = false;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let delay = RETRY_BASE_MS;
	/** Origins the daemon is holding comments for, so they can be emptied later. */
	let held = new Set<string>();
	// The `flush`/`sending` guard's counterpart for this loop. A round used to
	// finish well inside the 2s interval it runs on, so two overlapping calls
	// was a theoretical concern; a request round now does real DOM work — box
	// model reads, a full audit — that can outlast 2s on a heavy page, or wait
	// out a relay that never answers. Nothing downstream breaks if two rounds
	// do overlap (the daemon's own `claimed` flag stops a request from being
	// handed out twice), but starting a second round before the first has
	// finished asking the same origin the same questions is still waste this
	// flag is free to avoid.
	let polling = false;
	// Backoff state for `pollAcks`'s own health probe, paced the same way a
	// comment push retry already is, but kept separate from `delay`/`timer`:
	// those belong to `schedule`'s `setTimeout` chain, which is exactly what
	// this state has to avoid (see `RETRY_BASE_MS`'s doc comment).
	let probeDelay = RETRY_BASE_MS;
	let nextProbeAt = 0;

	const applyAck = (reply: SyncReply | null): void => {
		const ids = reply?.resolvedByAgent ?? [];
		if (ids.length > 0) onAck(ids);
	};

	/**
	 * Asks one origin's worth of resolutions, by whichever route is open.
	 *
	 * Same two routes as a push, in the same order and for the same reasons: the
	 * extension relays when it is there, and the npm path reaches loopback from
	 * the page directly.
	 *
	 * Null rather than an empty list when nothing answered at all: "the agent
	 * resolved nothing" and "nobody was listening" are the same value to a caller
	 * that only counts ids, and `pollAcks` has to tell them apart to know whether
	 * the channel is still alive.
	 *
	 * A status the daemon chose is not that case, though — it is still an answer,
	 * so it stays an empty list. A daemon from an older release answers 404 here
	 * (observed in the browser against the published one), and calling that
	 * "unreachable" would put "no agent listening" in front of a user whose agent
	 * is listening, and re-probe `/health` on every round for the life of the tab.
	 */
	const askAcks = (origin: string): Promise<string[] | null> =>
		reachDaemon(
			async () => (await requestViaBridge<AckReply>(ACKS, { origin }))?.ids ?? [],
			async () => {
				const response = await fetch(
					`${DAEMON_ORIGIN}/acks?origin=${encodeURIComponent(origin)}`,
				);
				if (!response.ok) return [];
				return ((await response.json()) as AckReply).ids ?? [];
			},
		);

	/**
	 * Asks one origin's worth of queued requests, by whichever route is open.
	 *
	 * Same two routes as `askAcks`, in the same order and for the same reasons:
	 * the extension relays when it is there, the npm path reaches loopback from
	 * the page directly. Null means the same thing here as there.
	 */
	const claimRequests = (origin: string): Promise<AgentRequest[] | null> =>
		reachDaemon(
			async () => (await requestViaBridge<RequestsReply>(REQUESTS, { origin }))?.requests ?? [],
			async () => {
				// This document, not only its origin. An origin can have several tabs open
				// on different routes, and a request the agent aimed at one of them must
				// not be claimed here. The relay leg sends no URL of its own: the service
				// worker takes it from the sender tab, which is the browser's account of
				// it rather than this page's.
				const response = await fetch(
					`${DAEMON_ORIGIN}/requests?origin=${encodeURIComponent(origin)}` +
						`&url=${encodeURIComponent(location.href)}`,
				);
				if (!response.ok) return [];
				return ((await response.json()) as RequestsReply).requests ?? [];
			},
		);

	/**
	 * Hands the daemon the answer to one request, so the agent's `await` on the
	 * other end can stop waiting on it.
	 *
	 * Silent on failure like every other leg of this poll: the daemon can vanish
	 * between claiming a request and this call landing (the user closed the
	 * terminal mid-poll), and there is nothing this page can do about that beyond
	 * letting the agent's own timeout — which exists for exactly this — take
	 * over instead.
	 */
	const settleRequest = async (id: string, result: unknown): Promise<void> => {
		// The one leg that reads nothing back, not even the status: there is no
		// answer to an answer, and a daemon that refused it is the same dead end
		// as a daemon that vanished.
		await reachDaemon<unknown>(
			() => requestViaBridge(RESULTS, { id, result }),
			() =>
				fetch(`${DAEMON_ORIGIN}/results`, {
					method: 'PUT',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ id, result }),
				}),
		);
	};

	/**
	 * Whether a daemon answers on loopback at all, with nothing origin-specific
	 * about the question — by the same two routes as everything else here.
	 *
	 * `pollAcks` reaches for this only when it has neither a held origin nor an
	 * established `reachable` to go on: a page with no comments starts in that
	 * state and, absent a mutation, never leaves it, since a push (`flush`
	 * below) can never speak to whether a daemon exists when it has nothing in
	 * it to answer for.
	 */
	const probeHealth = async (): Promise<boolean> =>
		(await reachDaemon(
			async () => {
				await requestViaBridge(HEALTH, {});
				return true;
			},
			async () => (await fetch(`${DAEMON_ORIGIN}/health`)).ok,
		)) ?? false;

	/**
	 * One round of asking — both what the agent resolved and what it is asking
	 * the browser to do — across whichever origins are worth the trip.
	 *
	 * `held.size > 0` used to be the whole guard: a page with nothing on the
	 * daemon has nothing to be told, so it asked nothing. That reasoning is
	 * complete for acks, which only ever answer a comment this page itself
	 * pushed. It is not complete for requests: the agent can queue one for an
	 * origin that never held a comment, because a request is not a reply to
	 * anything the browser sent. `held` fills only from a landed push of open
	 * comments, so a page with none of those never gets an entry — and under
	 * the old guard its request channel was dead on arrival, not slow, no
	 * matter how long the daemon had one waiting.
	 *
	 * `reachable` is the other half of the guard now, established either by a
	 * landed push (`flush`) or, when there was nothing to push, by
	 * `probeHealth` right here — throttled by `probeDelay`/`nextProbeAt` rather
	 * than tried on every tick, for the same reason a comment push backs off:
	 * a daemon that never answers must not be asked every two seconds for the
	 * life of the tab. Deliberately not a `setTimeout` chain like the comment
	 * retry's — see `RETRY_BASE_MS`'s doc comment for why that would leak.
	 *
	 * That throttle is symmetric: a round that stops reaching the daemon drops
	 * `reachable` and re-enters the same ramp. Without it the guard only ratcheted
	 * one way, and a daemon killed mid-session left the page fetching at the 2s
	 * cadence for the life of the tab — the very outcome the ramp exists to
	 * prevent, arrived at from the other side. Reaching the ramp needs no `held`
	 * clause any more either: an origin only enters `held` from a push that
	 * landed, so a non-empty `held` already implied `reachable`, and the extra
	 * clause is exactly what kept a dead daemon from ever being backed off.
	 */
	const pollAcks = async (): Promise<void> => {
		if (polling) return;
		// A backgrounded tab has no pin anyone is looking at. Chrome throttles the
		// timer there anyway; skipping makes that explicit rather than incidental.
		if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
		if (!reachable && Date.now() < nextProbeAt) return;

		polling = true;
		// `onAck` and `onRequest` are caller-supplied, and everything below awaits
		// one or the other. Neither throws today — `executeRequest` always
		// resolves by construction, `resolveMany` is plain synchronous store
		// logic — but if either ever does, the bare assignments this replaced
		// would leave `polling` stuck true and silently disable every poll,
		// comment acks included, for the rest of the tab's life.
		// Whether any leg of this round failed to reach a daemon at all, which is
		// the same evidence about the channel that a failed `probeHealth` is.
		let unreached = false;
		try {
			if (!reachable) {
				reachable = await probeHealth();
				if (!reachable) {
					probeDelay = Math.min(probeDelay * 2, RETRY_MAX_MS);
					nextProbeAt = Date.now() + probeDelay;
					return;
				}
				probeDelay = RETRY_BASE_MS;
			}

			// An ack answers "what did the agent resolve for a comment somebody
			// pushed", so every origin the push landed for is a legitimate question —
			// including origins that are not this page's own, since one tab's extension
			// storage can carry comments left on another port (see `originOf` above).
			// With nothing held, this page's own origin is still worth asking about: it
			// is the one the user is looking at, and reachability says a daemon is there
			// to answer.
			const ackOrigins: Iterable<string> = held.size > 0 ? held : [location.origin];
			for (const origin of ackOrigins) {
				const ids = await askAcks(origin);
				if (ids === null) unreached = true;
				else if (ids.length > 0) onAck(ids);
			}

			// A request asks "what work should *this document* do", which is only ever
			// `location.origin` — `onRequest` executes against this DOM and nothing
			// else. Claiming over `held` let a tab holding :8000's comments take a
			// `run_audit` queued for :8000, run it here, and settle it as the answer:
			// confident `file:line` computed from the wrong application, handed to a
			// machine that then edits code on the strength of it. Unconditional, not
			// gated on `held`, because a request is not a reply to anything the browser
			// sent and can be queued for a page that never pushed a comment.
			//
			// Executed and settled one at a time rather than in parallel: a request
			// runs real DOM work (`readBoxModel`, an audit) against the same page this
			// poll itself has to keep sharing the main thread with, and there is rarely
			// more than one in flight for a single developer's tab anyway.
			const requests = await claimRequests(location.origin);
			if (requests === null) unreached = true;
			else
				for (const request of requests) {
					const result = await onRequest(request);
					await settleRequest(request.id, result);
				}

			if (unreached) {
				reachable = false;
				nextProbeAt = Date.now() + probeDelay;
			} else {
				// A round that landed is the same evidence a successful probe is, so the
				// next failure starts the ramp from the base rather than from wherever a
				// long-ago outage left it.
				probeDelay = RETRY_BASE_MS;
			}
		} finally {
			polling = false;
		}
	};

	const deliver = async (origin: string, comments: Comment[]): Promise<boolean> => {
		// Trimmed per origin, because the ceiling applies to this PUT's body and
		// each origin gets its own.
		const payload = { origin, comments: trimForSync(comments) };
		// The one leg where a status the daemon chose is a failure rather than an
		// answer: a refused push is one that has to be offered again, so this reads
		// `!ok` as `false` where the polls above read it as an empty answer.
		return (
			(await reachDaemon(
				async () => {
					applyAck(await requestViaBridge<SyncReply>(SYNC, payload));
					return true;
				},
				async () => {
					const response = await fetch(`${DAEMON_ORIGIN}/comments`, {
						method: 'PUT',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify(payload),
					});
					if (!response.ok) return false;
					applyAck((await response.json()) as SyncReply);
					return true;
				},
			)) ?? false
		);
	};

	/**
	 * Arms the next attempt, waiting longer after each failure.
	 *
	 * An empty set is worth the one attempt it already got, not an indefinite
	 * one: there is nothing an agent could be waiting for. Every dev page running
	 * the overlay with no comments syncs exactly that at load, and retrying it
	 * would put a failing request on someone else's app every few seconds for the
	 * lifetime of the tab. `pollAcks`'s own health probe covers the case this
	 * reasoning used to miss — a request queued for an origin that never held a
	 * comment — on its own, safer schedule; see its doc comment.
	 */
	const schedule = (): void => {
		if (timer !== null || pending === null) return;
		if (pending.length === 0 && held.size === 0) return;
		timer = setTimeout(() => {
			timer = null;
			delay = Math.min(delay * 2, RETRY_MAX_MS);
			void flush();
		}, delay);
	};

	const flush = async (): Promise<void> => {
		if (sending || pending === null) return;
		sending = true;
		const going = pending;
		pending = null;

		const groups = groupByOrigin(going);
		// An origin whose last open comment is gone still has to be told. The
		// daemon replaces an origin wholesale and never drops one on its own, so
		// one that simply stopped appearing would keep its comments forever.
		for (const origin of held) if (!groups.has(origin)) groups.set(origin, []);

		let landed = true;
		const delivered = new Set<string>();
		for (const [origin, comments] of groups) {
			if (await deliver(origin, comments)) {
				if (comments.length > 0) delivered.add(origin);
			} else {
				landed = false;
			}
		}

		sending = false;
		// Having nothing to send is not evidence either way about the daemon —
		// `pollAcks`'s own `probeHealth` is what actually answers that question
		// when there is nothing here to ask it with.
		if (groups.size > 0) reachable = landed;

		if (landed) {
			held = delivered;
			delay = RETRY_BASE_MS;
			// A mutation that arrived mid-flight is newer than what just went out.
			if (pending !== null) void flush();
			return;
		}

		// Keep this set for the retry, unless a newer one arrived while the
		// attempt was in flight — that one supersedes it.
		if (pending === null) pending = going;
		schedule();
	};

	const poller = setInterval(() => void pollAcks(), ACK_POLL_MS);

	return {
		sync: (comments: Comment[]): void => {
			pending = comments;
			void flush();
		},
		/**
		 * Whether a daemon last answered — a landed push when there was something
		 * to push, `pollAcks`'s bare health probe when there was not. Surfaced so
		 * the UI can say "no agent listening".
		 */
		reachable: (): boolean => reachable,
		/**
		 * Drops any armed retry, and stops asking for resolutions.
		 *
		 * The overlay can be unmounted while one is waiting, and a timer that
		 * outlives it would go on pushing — or polling for — a set nobody owns any
		 * more.
		 */
		stop: (): void => {
			if (timer !== null) clearTimeout(timer);
			timer = null;
			pending = null;
			clearInterval(poller);
		},
	};
};

/**
 * Captures the element as an image, when the channel allows it.
 *
 * Only the extension can: `chrome.tabs.captureVisibleTab` returns what the
 * compositor drew. `html2canvas` and friends re-implement layout and fail on
 * exactly what makes a site distinctive — gradients, `backdrop-filter`, web
 * fonts — so a wrong screenshot would be worse than none. On the npm path this
 * returns null and the comment carries its `file:line` instead, which is the
 * part an agent needs to act.
 */
export const captureElement = async (rect: CommentRect): Promise<string | null> => {
	try {
		return await requestViaBridge<string>(CAPTURE, {
			rect,
			scrollX: window.scrollX,
			scrollY: window.scrollY,
			ratio: window.devicePixelRatio || 1,
		});
	} catch {
		return null;
	}
};
