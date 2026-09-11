import { randomUUID } from 'node:crypto';

/**
 * How many requests may sit in the queue before the oldest is dropped.
 *
 * A well-behaved caller enqueues and immediately awaits, so its own timeout
 * cleans the entry up on the schedule it chose. This cap exists for the caller
 * that does not: a crash between enqueue and await, or an agent that never
 * calls await at all. Without a backstop each of those leaves a Map entry for
 * the life of the process. 500 is generous for a single developer's tab —
 * hitting it is itself a sign something upstream is stuck — while costing
 * nothing to hold even at the limit.
 */
const DEFAULT_MAX_PENDING = 500;

/**
 * The agent's half of the reverse channel: it enqueues here, the browser
 * claims on its next poll of `/requests`, and posts the answer back through
 * `/results`.
 *
 * Shaped after `/acks` rather than invented from scratch — the browser already
 * polls this daemon on an interval, so a second thing to ask about on that
 * same poll costs nothing new on the wire. What `/acks` does not need and this
 * does is a waiter: something on the agent's side has to block until the
 * browser answers, or give up and say so, since a browser tab on that origin
 * may simply not be open.
 */
export const createRequestQueue = ({ maxPending = DEFAULT_MAX_PENDING } = {}) => {
	/** @type {Map<string, { id: string, origin: string, url: string | undefined, kind: string, params: object, claimed: boolean, settled: boolean, result: unknown }>} */
	const requests = new Map();
	/** @type {Map<string, { resolve: (value: unknown) => void, timer: NodeJS.Timeout }>} */
	const waiters = new Map();
	/**
	 * Ids evicted before anything ever called await on them.
	 *
	 * A waiter already registered when its entry is evicted gets woken on the
	 * spot — there is nothing left for it to wait for. But eviction can just as
	 * easily land in the gap before await is ever called (any async pause
	 * between enqueue and await, or a burst of concurrent enqueues that trips
	 * the cap), and there is no waiter there to wake. Without this, that later
	 * await finds no request and no waiter and falls into the normal timeout
	 * branch — resolving null correctly, but only after the full timeout, for
	 * an id the queue already knows nobody will ever answer. Bounded the same
	 * way the queue itself is: the oldest tombstone is dropped once there are
	 * more than maxPending of them, so a caller that enqueues without ever
	 * awaiting cannot grow this set without bound either.
	 *
	 * @type {Set<string>}
	 */
	const tombstones = new Set();

	const tombstone = (id) => {
		tombstones.add(id);
		if (tombstones.size > maxPending) {
			tombstones.delete(tombstones.values().next().value);
		}
	};

	/** Resolves whoever is waiting on this id, if anyone is, and stops its timer. */
	const wake = (id, result) => {
		const waiter = waiters.get(id);
		if (!waiter) return false;
		clearTimeout(waiter.timer);
		waiters.delete(id);
		waiter.resolve(result);
		return true;
	};

	/**
	 * The backstop for a caller that enqueues and never awaits.
	 *
	 * The oldest *unanswered* entry, not simply the oldest. A settled entry is an
	 * answer the browser already went and produced and that an `await` is about to
	 * collect — discarding that to make room is throwing away the one thing in the
	 * Map that has value, and the caller then waits out its full timeout to be told
	 * `null` for work that had in fact been done. Only when everything held is
	 * settled does the oldest of those go, because the cap has to mean something.
	 */
	const evictOldest = () => {
		let oldest;
		for (const [id, request] of requests) {
			if (oldest === undefined) oldest = id;
			if (!request.settled) {
				oldest = id;
				break;
			}
		}
		if (oldest === undefined) return;
		// Resolve to null rather than leaving a waiter to time out on its own —
		// the entry backing it is gone either way, so there is nothing left to
		// wait for. Only when nobody is waiting yet does the eviction need to
		// leave a tombstone behind for the await that has not happened yet.
		if (!wake(oldest, null)) tombstone(oldest);
		requests.delete(oldest);
	};

	/**
	 * Whether the document doing the claiming is the one the request named.
	 *
	 * An origin is not a document. With `/` and `/checkout` both open and both
	 * visible, a request filed for the origin went to whichever tab's 2s timer
	 * fired first — and that tab answered a confident componentName and `file:line`
	 * for the wrong route, while `claimed` stopped the right tab from ever seeing
	 * it. A request that names no document still goes to any tab on the origin,
	 * which is what every caller did before this existed.
	 *
	 * Compared on origin and path only. A query string and a fragment are not what
	 * distinguishes one route from another, and requiring them to match would mean
	 * an agent naming a route it read in the source could never hit the tab the
	 * user actually has open. A trailing slash is not a difference either.
	 *
	 * A claim that names no document cannot take a targeted request: there is
	 * nothing to compare, and handing it out on the strength of that is exactly the
	 * silent mis-answer being closed here. An overlay too old to send its URL
	 * therefore only ever sees untargeted work, which is all it ever saw.
	 */
	const sameDocument = (target, claimant) => {
		if (target === undefined) return true;
		if (claimant === undefined) return false;
		const path = (value) => (value.length > 1 ? value.replace(/\/$/, '') : value);
		try {
			const asked = new URL(target);
			const here = new URL(claimant);
			return asked.origin === here.origin && path(asked.pathname) === path(here.pathname);
		} catch {
			return false;
		}
	};

	return {
		/**
		 * `url` names the one document this request is for, when the caller knows
		 * which. Absent, any tab on the origin may answer it.
		 */
		enqueue({ origin, url, kind, params }) {
			if (requests.size >= maxPending) evictOldest();
			const id = randomUUID();
			requests.set(id, {
				id,
				origin,
				url,
				kind,
				params,
				claimed: false,
				settled: false,
				result: undefined,
			});
			return { id };
		},

		/**
		 * Every request filed under this origin that no poll has claimed yet, and
		 * that this document is entitled to answer.
		 */
		claim(origin, url) {
			const claimed = [];
			for (const request of requests.values()) {
				// Settled-but-unclaimed only happens when settle races ahead of the
				// claim that should have preceded it (the brief's own tests do this
				// on purpose) — handing it out afterwards would put a second browser
				// to work on something already answered.
				if (request.origin !== origin || request.claimed || request.settled) continue;
				if (!sameDocument(request.url, url)) continue;
				request.claimed = true;
				claimed.push({ id: request.id, kind: request.kind, params: request.params });
			}
			return claimed;
		},

		/**
		 * The origin this request was filed under, or `undefined` for an id the
		 * queue never had.
		 *
		 * `/results` needs it because a settle names only an id: without asking the
		 * queue whose request that id is, the route has nothing to compare the
		 * caller against, and any other loopback page could answer work it was
		 * never handed. The two facts are deliberately distinguishable — an unknown
		 * id is not a refusal, it is the 404 that route already had.
		 */
		originOf(id) {
			return requests.get(id)?.origin;
		},

		/** Records the browser's answer and wakes anything awaiting it. Reports whether the id was known. */
		settle(id, result) {
			const request = requests.get(id);
			if (!request) return false;
			request.settled = true;
			request.result = result;
			// The record stays put rather than being deleted here: settle can
			// arrive before await is ever called, and await has to find the answer
			// waiting for it instead of timing out on an entry that already has one.
			wake(id, result);
			return true;
		},

		/**
		 * Resolves with the browser's answer, or, once `timeoutMs` passes with
		 * none, with something that says why: `null` when nothing ever claimed
		 * the request — no tab on that origin was listening — or
		 * `{ timedOut: true, claimed: true }` when one did and is presumably still
		 * working (a real scan can outrun the budget). Those are different facts,
		 * and the caller above this renders them as different sentences: one says
		 * to open the page, the other says to wait and ask again. Never rejects —
		 * neither outcome is a failure.
		 */
		await(id, timeoutMs) {
			return new Promise((resolve) => {
				const request = requests.get(id);
				if (request?.settled) {
					requests.delete(id);
					resolve(request.result);
					return;
				}

				// The queue already knows this id is never getting an answer — it was
				// dropped to make room before anyone asked for it. Saying so now is the
				// whole point of the tombstone: without it this is indistinguishable
				// from a request still in flight, and resolves null only after waiting
				// out the full timeout instead of immediately.
				if (tombstones.has(id)) {
					tombstones.delete(id);
					resolve(null);
					return;
				}

				const timer = setTimeout(() => {
					waiters.delete(id);
					// Read before deleting: this is the only look this branch gets at
					// whether a browser ever engaged with the request before the budget
					// ran out. A claimed request may simply be a slow scan still
					// running — that is not the same fact as nobody being there at all,
					// and conflating them into one `null` is what let the caller above
					// tell an agent to open a page someone already has open.
					const pending = requests.get(id);
					requests.delete(id);
					resolve(pending?.claimed ? { timedOut: true, claimed: true } : null);
				}, timeoutMs);
				// A pending answer must never be the reason the process stays alive —
				// if everything else has finished, node should exit around this timer
				// rather than wait out however long the caller asked to wait.
				timer.unref?.();

				waiters.set(id, {
					resolve: (value) => {
						requests.delete(id);
						resolve(value);
					},
					timer,
				});
			});
		},
	};
};
