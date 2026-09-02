import { createServer } from 'node:http';
import { createRequestQueue } from './requests.js';

export const DEFAULT_PORT = 7331;
/** Loopback only. Nothing here should be reachable from another machine. */
export const HOST = '127.0.0.1';

/** Identifies this server to a second instance probing the port. */
export const SIGNATURE = 'local-toolbar-bridge';

const MAX_BODY_BYTES = 8 * 1024 * 1024;

const readJson = (request) =>
	new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		request.on('data', (chunk) => {
			size += chunk.length;
			// Screenshots make these payloads large, but not unbounded. Without a
			// cap a runaway page could grow this process until the machine swaps.
			if (size > MAX_BODY_BYTES) {
				reject(new Error('payload too large'));
				request.destroy();
				return;
			}
			chunks.push(chunk);
		});
		request.on('end', () => {
			try {
				resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
			} catch (error) {
				reject(error);
			}
		});
		request.on('error', reject);
	});

const send = (response, status, payload) => {
	const body = JSON.stringify(payload);
	response.writeHead(status, {
		'content-type': 'application/json',
		'content-length': Buffer.byteLength(body),
		// The extension's service worker has host permissions and does not need
		// this, but the npm path fetches straight from the page. Loopback-bound
		// and dev-only, so the wildcard costs nothing.
		'access-control-allow-origin': '*',
		'access-control-allow-headers': 'content-type',
		'access-control-allow-methods': 'GET, PUT, POST, OPTIONS',
	});
	response.end(body);
};

export const createHttpServer = (store, queue = createRequestQueue()) =>
	createServer((request, response) => {
		const url = new URL(request.url ?? '/', `http://${HOST}`);

		if (request.method === 'OPTIONS') {
			send(response, 204, {});
			return;
		}

		if (url.pathname === '/health') {
			send(response, 200, { ok: true, signature: SIGNATURE });
			return;
		}

		if (url.pathname === '/comments' && request.method === 'PUT') {
			readJson(request)
				.then(async (payload) => {
					const origin = payload?.origin;
					const comments = Array.isArray(payload?.comments) ? payload.comments : [];
					if (typeof origin !== 'string' || !origin) {
						send(response, 400, { error: 'origin is required' });
						return;
					}
					const { resolvedByAgent } = await store.sync(origin, comments);
					send(response, 200, { ok: true, count: comments.length, resolvedByAgent });
				})
				.catch((error) => send(response, 400, { error: String(error.message ?? error) }));
			return;
		}

		const resolveMatch = url.pathname.match(/^\/comments\/([^/]+)\/resolve$/);
		if (resolveMatch && request.method === 'POST') {
			store
				.setStatus(decodeURIComponent(resolveMatch[1]), 'resolved')
				.then((found) => send(response, found ? 200 : 404, { ok: found }))
				.catch((error) => send(response, 500, { error: String(error.message ?? error) }));
			return;
		}

		/**
		 * What the agent resolved that this origin has not applied yet.
		 *
		 * The reply to a push used to be the only way a resolution reached the
		 * page, and the page only pushes on mutation or on load — so closing a
		 * comment from the agent side sat there until the user reloaded. This lets
		 * the overlay ask on its own.
		 *
		 * Scoped to one origin: a tab on one port has no business being handed
		 * another port's resolutions, and applying them there would do nothing but
		 * confuse the sync that follows.
		 */
		if (url.pathname === '/acks' && request.method === 'GET') {
			send(response, 200, { ids: store.pendingAcks(url.searchParams.get('origin') ?? undefined) });
			return;
		}

		/**
		 * The reverse channel: an agent asks the browser for something instead of
		 * only ever being asked.
		 *
		 * Shaped exactly like /acks, pointed the other way. The overlay already
		 * polls this daemon every two seconds to learn what the agent resolved, so
		 * a second question riding that same poll costs nothing new on the wire —
		 * it just means the poll also comes back with work to do, not only
		 * resolutions to apply. `/results` is where that work's answer comes back.
		 */
		if (url.pathname === '/requests' && request.method === 'POST') {
			readJson(request)
				.then((payload) => {
					const origin = payload?.origin;
					const kind = payload?.kind;
					if (typeof origin !== 'string' || !origin) {
						send(response, 400, { error: 'origin is required' });
						return;
					}
					if (typeof kind !== 'string' || !kind) {
						send(response, 400, { error: 'kind is required' });
						return;
					}
					const { id } = queue.enqueue({ origin, kind, params: payload?.params ?? {} });
					send(response, 200, { id });
				})
				.catch((error) => send(response, 400, { error: String(error.message ?? error) }));
			return;
		}

		if (url.pathname === '/requests' && request.method === 'GET') {
			const origin = url.searchParams.get('origin');
			if (!origin) {
				send(response, 400, { error: 'origin is required' });
				return;
			}
			send(response, 200, { requests: queue.claim(origin) });
			return;
		}

		if (url.pathname === '/results' && request.method === 'PUT') {
			readJson(request)
				.then((payload) => {
					const id = payload?.id;
					if (typeof id !== 'string' || !id) {
						send(response, 400, { error: 'id is required' });
						return;
					}
					// Whatever the browser could not produce still counts as an
					// answer — null, same as a timeout, not a 400. The one thing that
					// is actually an error here is an id nobody enqueued.
					const found = queue.settle(id, payload?.result ?? null);
					send(response, found ? 200 : 404, { ok: found });
				})
				.catch((error) => send(response, 400, { error: String(error.message ?? error) }));
			return;
		}

		if (url.pathname === '/comments' && request.method === 'GET') {
			store
				.list({
					origin: url.searchParams.get('origin') ?? undefined,
					url: url.searchParams.get('url') ?? undefined,
					status: url.searchParams.get('status') ?? 'open',
				})
				.then((comments) => send(response, 200, { comments }))
				.catch((error) => send(response, 500, { error: String(error.message ?? error) }));
			return;
		}

		send(response, 404, { error: 'not found' });
	});

/**
 * Confirms that whatever holds the port is us.
 *
 * A second Claude Code session starting the bridge is normal and must not fail.
 * Something unrelated squatting on 7331 is not, and pushing comments into it
 * would send the user's page content to an unknown server — so the check is for
 * our own signature, not merely for a listening socket.
 */
export const probe = async (port = DEFAULT_PORT) => {
	try {
		const response = await fetch(`http://${HOST}:${port}/health`, {
			signal: AbortSignal.timeout(1000),
		});
		const payload = await response.json();
		return payload?.signature === SIGNATURE ? 'ours' : 'foreign';
	} catch {
		return 'free';
	}
};
