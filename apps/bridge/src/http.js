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

/**
 * A page allowed to talk to this daemon from a browser.
 *
 * `https` as well as `http`: a dev server started with TLS on localhost is still
 * loopback, and refusing it would break the npm path for no gain. What the shape
 * excludes is everything that is not the developer's own machine — including
 * names that merely start with one, like `localhost.evil.example`.
 */
const LOOPBACK_ORIGIN = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;

/**
 * Reflects the caller's origin when it is a loopback one, and grants nothing
 * otherwise.
 *
 * This used to echo `*`. That was already loose while the only thing behind it
 * was comments; it stopped being tolerable once `/requests` and `/results`
 * landed, because any page the developer happened to have open could then read a
 * pending request id and settle it with fabricated findings — invented
 * `file:line` claims delivered into an MCP tool's output, which the agent acts
 * on. The daemon is still deliberately permissive: it has no authentication at
 * all, because it is a dev tool bound to loopback that must work the moment it
 * starts. What it no longer does is extend that permissiveness to the whole web.
 *
 * A `PUT`/`POST` carrying `content-type: application/json` is not a simple
 * request, so it preflights — which means a denied origin is blocked from
 * writing, not merely from reading the answer. The extension's service worker
 * has host permissions and sends no `Origin` at all, so it never needed this.
 */
const allowedOrigin = (origin) => (LOOPBACK_ORIGIN.test(origin ?? '') ? origin : null);

/**
 * Whether to refuse this request outright rather than merely withhold the
 * answer.
 *
 * Withholding `access-control-allow-origin` stops another site *reading* a
 * reply. It does not stop the request arriving, and arriving is what changes
 * state here: `GET /requests` claims the agent's pending request as a side
 * effect of answering it, and nothing preflights a simple request. So a bare
 * `<img src>` on any page the developer had open consumed that request, the
 * real tab then saw an empty queue, and the agent's await reported "a tab is
 * still working, ask again" forever, for work no tab would ever do. `POST
 * /requests` with `text/plain` and `POST /comments/:id/resolve` are simple and
 * state-changing in the same way.
 *
 * `Sec-Fetch-Site` is the browser's own account of where a request came from,
 * and page script cannot forge it. Three of its four values are ours:
 * `same-origin`, `same-site`, and `none` — which is what the extension's
 * service worker sends, measured through a real request rather than assumed.
 *
 * `cross-site` needs one exception, measured the same way: the npm path
 * fetches `127.0.0.1:7331` from a page on `localhost:5173`, and localhost and
 * 127.0.0.1 are different *sites*, so Chrome labels the developer's own dev
 * server cross-site. What separates it from an attacker's page is the very
 * thing `allowedOrigin` already decides — a loopback `Origin`, which a page on
 * the web cannot produce, and which the simple requests that carry no `Origin`
 * at all (that `<img>`) do not have either.
 *
 * An absent header is allowed: it means a client that is not a browser — the
 * MCP tool's own fetch, curl — which no CORS rule ever protected against, on a
 * daemon bound to loopback.
 */
const foreignSite = (request) =>
	request.headers['sec-fetch-site'] === 'cross-site' && !allowedOrigin(request.headers.origin);

const send = (response, status, payload, origin) => {
	const body = JSON.stringify(payload);
	const allowed = allowedOrigin(origin);
	response.writeHead(status, {
		'content-type': 'application/json',
		'content-length': Buffer.byteLength(body),
		...(allowed ? { 'access-control-allow-origin': allowed } : {}),
		'access-control-allow-headers': 'content-type',
		'access-control-allow-methods': 'GET, PUT, POST, OPTIONS',
	});
	response.end(body);
};

export const createHttpServer = (store, queue = createRequestQueue()) =>
	createServer((request, response) => {
		const url = new URL(request.url ?? '/', `http://${HOST}`);
		/** Every reply carries the same CORS decision, made once from this request. */
		const reply = (status, payload) => send(response, status, payload, request.headers.origin);

		// Ahead of every route, including the preflight: the refusal has to land
		// before the side effect, and a 403 written after the routing would arrive
		// with the request already claimed.
		if (foreignSite(request)) {
			reply(403, { error: 'cross-site request refused' });
			return;
		}

		if (request.method === 'OPTIONS') {
			reply(204, {});
			return;
		}

		if (url.pathname === '/health') {
			reply(200, { ok: true, signature: SIGNATURE });
			return;
		}

		if (url.pathname === '/comments' && request.method === 'PUT') {
			readJson(request)
				.then(async (payload) => {
					const origin = payload?.origin;
					const comments = Array.isArray(payload?.comments) ? payload.comments : [];
					if (typeof origin !== 'string' || !origin) {
						reply(400, { error: 'origin is required' });
						return;
					}
					const { resolvedByAgent } = await store.sync(origin, comments);
					reply(200, { ok: true, count: comments.length, resolvedByAgent });
				})
				.catch((error) => reply(400, { error: String(error.message ?? error) }));
			return;
		}

		const resolveMatch = url.pathname.match(/^\/comments\/([^/]+)\/resolve$/);
		if (resolveMatch && request.method === 'POST') {
			store
				.setStatus(decodeURIComponent(resolveMatch[1]), 'resolved')
				.then((found) => reply(found ? 200 : 404, { ok: found }))
				.catch((error) => reply(500, { error: String(error.message ?? error) }));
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
			reply(200, { ids: store.pendingAcks(url.searchParams.get('origin') ?? undefined) });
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
						reply(400, { error: 'origin is required' });
						return;
					}
					if (typeof kind !== 'string' || !kind) {
						reply(400, { error: 'kind is required' });
						return;
					}
					const { id } = queue.enqueue({ origin, kind, params: payload?.params ?? {} });
					reply(200, { id });
				})
				.catch((error) => reply(400, { error: String(error.message ?? error) }));
			return;
		}

		if (url.pathname === '/requests' && request.method === 'GET') {
			const origin = url.searchParams.get('origin');
			if (!origin) {
				reply(400, { error: 'origin is required' });
				return;
			}
			reply(200, { requests: queue.claim(origin) });
			return;
		}

		if (url.pathname === '/results' && request.method === 'PUT') {
			readJson(request)
				.then((payload) => {
					const id = payload?.id;
					if (typeof id !== 'string' || !id) {
						reply(400, { error: 'id is required' });
						return;
					}
					// Whatever the browser could not produce still counts as an
					// answer — null, same as a timeout, not a 400. The one thing that
					// is actually an error here is an id nobody enqueued.
					const found = queue.settle(id, payload?.result ?? null);
					reply(found ? 200 : 404, { ok: found });
				})
				.catch((error) => reply(400, { error: String(error.message ?? error) }));
			return;
		}

		if (url.pathname === '/comments' && request.method === 'GET') {
			store
				.list({
					origin: url.searchParams.get('origin') ?? undefined,
					url: url.searchParams.get('url') ?? undefined,
					status: url.searchParams.get('status') ?? 'open',
				})
				.then((comments) => reply(200, { comments }))
				.catch((error) => reply(500, { error: String(error.message ?? error) }));
			return;
		}

		reply(404, { error: 'not found' });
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
