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
 * Hosts a dev server is actually reached on, in four groups.
 *
 * Only the first two were here, and `localhost` and `127.0.0.1` exactly — which
 * denied `http://app.localhost:3000`, `http://127.0.0.2:3000`, the LAN address a
 * developer opens their app on to check it from a phone, and every `/etc/hosts`
 * alias. Each of those silently killed the whole npm path for anyone using
 * them: the page is refused, and CORS refusals are not the kind of thing a
 * developer reads a stack trace for.
 *
 * - `*.localhost` is reserved by RFC 6761 and resolvers map it to loopback, so a
 *   page served from one came from this machine by construction. The extension
 *   manifest already matched `http://*.localhost/*`; only this did not.
 * - the whole of `127.0.0.0/8`, not just `.1`, plus `[::1]`.
 * - the three private IPv4 ranges, for the app opened on the machine's LAN
 *   address.
 * - `.test`, `.local` and `.internal`, the TLDs reserved for exactly the
 *   `/etc/hosts` alias people give a dev server. Reserved is the whole point: no
 *   one can be served a page from one over the public internet, so the name being
 *   unguessable to an attacker is not what is being relied on.
 *
 * What stays denied is an alias on a publicly registrable TLD — `myapp.dev`,
 * `app.example.com` pointed at 127.0.0.1 in `/etc/hosts`. An `Origin` alone
 * cannot separate that from the real site of the same name, and there is nothing
 * else here to ask. Recorded in `docs/follow-ups.md` rather than guessed at.
 *
 * Case-sensitive on purpose: a browser lowercases the host when it builds an
 * `Origin`, so an uppercase one is not a browser being a browser.
 */
const LOOPBACK_HOST = [
	'localhost',
	'(?:[a-z0-9-]+\\.)+localhost',
	'127(?:\\.\\d{1,3}){3}',
	'\\[::1\\]',
	'10(?:\\.\\d{1,3}){3}',
	'192\\.168(?:\\.\\d{1,3}){2}',
	'172\\.(?:1[6-9]|2\\d|3[01])(?:\\.\\d{1,3}){2}',
	'(?:[a-z0-9-]+\\.)+(?:test|local|internal)',
].join('|');

/**
 * A page allowed to talk to this daemon from a browser.
 *
 * `https` as well as `http`: a dev server started with TLS on localhost is still
 * loopback, and refusing it would break the npm path for no gain. What the shape
 * excludes is everything that is not the developer's own machine — including
 * names that merely start with or merely contain one, like
 * `localhost.evil.example` or `localhost@evil.example`, since the host has to
 * match whole.
 */
const LOOPBACK_ORIGIN = new RegExp(`^https?://(?:${LOOPBACK_HOST})(?::\\d+)?$`);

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

/**
 * Whether this caller may act on the work queued for `origin` — claim it, or
 * settle it.
 *
 * `allowedOrigin` decides who may *read* an answer. This decides whose answer it
 * is, which the daemon never asked at all: `GET /requests?origin=X` compared `X`
 * to nothing and `PUT /results` took no origin whatsoever. So a page on any other
 * loopback port — Storybook, a docs server, another project's Vite — could claim
 * the request an agent queued for `:5173` and settle it with a measurement it
 * invented, and the agent would go and edit the `file:line` in it. That is
 * disclosure and forgery, not the denial of service it was written down as.
 *
 * The browser half of the rule already existed — `transport.ts` claims only for
 * `location.origin`, with a comment about "confident file:line computed from the
 * wrong application". This is the half that does not depend on the caller being
 * the code we wrote.
 *
 * `Origin` is what gets compared because the browser stamps it and page script
 * cannot: it rides on every CORS fetch and on every request whose method is not
 * GET or HEAD. A document that carries none — a bare `<img src>`, a `no-cors`
 * fetch — fails the comparison rather than skipping it, which also closes the
 * one case `Sec-Fetch-Site` alone left open: a page on the developer's own dev
 * server sends `same-site` with no `Origin`, and used to consume the pending
 * request that way.
 *
 * Two callers have no origin to compare and are trusted regardless:
 *
 * - **No `Sec-Fetch-Site` at all** — not a browser. The MCP process's own
 *   `fetch`, curl. No CORS rule ever protected against a program already running
 *   on the developer's machine, and this daemon has no authentication to offer
 *   one instead.
 * - **`Sec-Fetch-Site: none`** — the extension's service worker, measured rather
 *   than assumed (see `foreignSite`), which fetches with host permissions and
 *   sends no `Origin`. Page script cannot produce `none`: a browser only sets it
 *   for a request no document initiated. The extension path's own origin
 *   discipline is enforced where the origin is actually knowable —
 *   `service-worker.js` stamps the *sender tab's* origin onto the claim and onto
 *   the result, instead of trusting the `payload.origin` the page's world hands
 *   it over the bridge.
 *
 * `stamped` is that worker's stamp, and it is read only for callers that are not
 * documents: a body cannot be trusted to name its own author when page script is
 * what writes it. An older extension build that stamps nothing still works —
 * there is then simply nothing to check, exactly as before.
 */
const mayActFor = (request, origin, stamped) => {
	const site = request.headers['sec-fetch-site'];
	if (site !== undefined && site !== 'none') return request.headers.origin === origin;
	return stamped === undefined || stamped === origin;
};

/** Same sentence for a refused claim and a refused settle: it is one rule. */
const FOREIGN_ORIGIN = { error: 'a caller may only act for its own origin' };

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
					const { id } = queue.enqueue({
						origin,
						url: typeof payload?.url === 'string' && payload.url ? payload.url : undefined,
						kind,
						params: payload?.params ?? {},
					});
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
			if (!mayActFor(request, origin)) {
				reply(403, FOREIGN_ORIGIN);
				return;
			}
			// The document doing the claiming, so a request the agent aimed at one
			// route is not answered by another tab on the same origin. Optional:
			// absent, the claim only ever picks up work nobody aimed anywhere.
			reply(200, { requests: queue.claim(origin, url.searchParams.get('url') ?? undefined) });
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
					// The origin the queue filed this request under is the only one
					// entitled to answer it, and after the check above `claim` hands an
					// entry out to nobody else — so an answer arriving from any other
					// origin is by construction not from the page that was asked. An id
					// the queue does not know has no origin to check and falls through to
					// the 404 below, which is the answer it already had.
					const target = queue.originOf(id);
					if (target !== undefined && !mayActFor(request, target, payload?.origin)) {
						reply(403, FOREIGN_ORIGIN);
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
