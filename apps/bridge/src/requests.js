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
	/** @type {Map<string, { id: string, origin: string, kind: string, params: object, claimed: boolean, settled: boolean, result: unknown }>} */
	const requests = new Map();
	/** @type {Map<string, { resolve: (value: unknown) => void, timer: NodeJS.Timeout }>} */
	const waiters = new Map();

	/** Resolves whoever is waiting on this id, if anyone is, and stops its timer. */
	const wake = (id, result) => {
		const waiter = waiters.get(id);
		if (!waiter) return;
		clearTimeout(waiter.timer);
		waiters.delete(id);
		waiter.resolve(result);
	};

	/** The backstop for a caller that enqueues and never awaits. */
	const evictOldest = () => {
		const oldest = requests.keys().next().value;
		if (oldest === undefined) return;
		// Resolve to null rather than leaving a waiter to time out on its own —
		// the entry backing it is gone either way, so there is nothing left to
		// wait for.
		wake(oldest, null);
		requests.delete(oldest);
	};

	return {
		enqueue({ origin, kind, params }) {
			if (requests.size >= maxPending) evictOldest();
			const id = randomUUID();
			requests.set(id, {
				id,
				origin,
				kind,
				params,
				claimed: false,
				settled: false,
				result: undefined,
			});
			return { id };
		},

		/** Every request filed under this origin that no poll has claimed yet. */
		claim(origin) {
			const claimed = [];
			for (const request of requests.values()) {
				// Settled-but-unclaimed only happens when settle races ahead of the
				// claim that should have preceded it (the brief's own tests do this
				// on purpose) — handing it out afterwards would put a second browser
				// to work on something already answered.
				if (request.origin === origin && !request.claimed && !request.settled) {
					request.claimed = true;
					claimed.push({ id: request.id, kind: request.kind, params: request.params });
				}
			}
			return claimed;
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
		 * Resolves with the browser's answer, or null once `timeoutMs` passes with
		 * none. Never rejects — no browser answering is an expected outcome, not a
		 * failure, and the caller above this has to turn it into a sentence rather
		 * than catch an exception.
		 */
		await(id, timeoutMs) {
			return new Promise((resolve) => {
				const request = requests.get(id);
				if (request?.settled) {
					requests.delete(id);
					resolve(request.result);
					return;
				}

				const timer = setTimeout(() => {
					waiters.delete(id);
					requests.delete(id);
					resolve(null);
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
