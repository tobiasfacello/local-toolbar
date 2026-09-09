import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error -- plain JS module, no declarations by design
import { formatComment, formatFinding } from '../src/format.js';
// @ts-expect-error -- plain JS module, no declarations by design
import { createHttpServer, HOST, probe, SIGNATURE } from '../src/http.js';
// @ts-expect-error -- plain JS module, no declarations by design
import { callTool, handleMessage, renderList, TOOLS } from '../src/mcp.js';
// @ts-expect-error -- plain JS module, no declarations by design
import { createRemoteStore } from '../src/remote-store.js';
// @ts-expect-error -- plain JS module, no declarations by design
import { createRequestQueue } from '../src/requests.js';
// @ts-expect-error -- plain JS module, no declarations by design
import { createStore } from '../src/store.js';

const comment = (overrides: Record<string, unknown> = {}) => ({
	id: 'c1',
	body: 'Reemplazar el tamaño del font-size',
	status: 'open',
	createdAt: 1,
	updatedAt: 1,
	url: 'http://localhost:5173/about',
	selector: '#main > h2:nth-of-type(1)',
	rect: { x: 0, y: 0, width: 10, height: 10 },
	viewport: { width: 1440, height: 900 },
	location: {
		componentName: 'About',
		source: { fileName: 'src/About.tsx', lineNumber: 24, columnNumber: 6 },
		listItemKey: null,
	},
	preview: '<h2 class="title">Sobre mí</h2>',
	screenshot: null,
	...overrides,
});

let dir: string;
let path: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'lt-bridge-'));
	path = join(dir, 'comments.json');
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe('format contract', () => {
	it('renders the same line shape the overlay produces for a pick', () => {
		// Pinned on both sides. An agent that learns to read one line shape must
		// never be handed a second.
		expect(formatComment(comment())).toBe(
			'[<h2 class="title">Sobre mí</h2> in About (at src/About.tsx:24:6)]\n' +
				'  comment — Reemplazar el tamaño del font-size',
		);
	});

	it('admits a missing source instead of inventing one', () => {
		expect(formatComment(comment({ location: null }))).toContain('no React source available');
	});

	it('indents continuation lines so a multi-line body stays one entry', () => {
		const rendered = formatComment(comment({ body: 'first\nsecond' }));
		expect(rendered.endsWith('  comment — first\n  second')).toBe(true);
	});

	// Pinned against packages/core/tests/format.test.ts's own `formatFinding`
	// tests, byte for byte: same fixture, same expected string. An agent that
	// learns to read one line shape for a finding must never meet a second.
	it('renders a finding through the same location line a comment produces', () => {
		const finding = {
			id: 'a11y:image-alt:img',
			kind: 'a11y',
			title: 'image-alt: Images must have alternate text',
			detail: '',
			severity: 'critical',
			location: {
				preview: '<img class="hero">',
				componentName: 'Hero',
				source: { fileName: 'src/Hero.tsx', lineNumber: 24, columnNumber: 6 },
				listItemKey: null,
			},
		};
		expect(formatFinding(finding)).toBe(
			'[<img class="hero"> in Hero (at src/Hero.tsx:24:6)]\n' +
				'  a11y critical — image-alt: Images must have alternate text',
		);
	});

	it('admits a missing source for a finding rather than inventing one', () => {
		const finding = {
			id: 'a11y:image-alt:img',
			kind: 'a11y',
			title: 'image-alt: Images must have alternate text',
			detail: '',
			severity: 'critical',
			location: { preview: '<img class="hero">', componentName: null, source: null, listItemKey: null },
		};
		expect(formatFinding(finding)).toBe(
			'[<img class="hero"> — no React source available]\n' +
				'  a11y critical — image-alt: Images must have alternate text',
		);
	});

	it('omits the severity for a finding that does not carry one', () => {
		const finding = {
			id: 'b',
			kind: 'layout-shift',
			title: 'score 0.14, grew 120px taller',
			detail: '',
			severity: null,
			location: { preview: '<img class="hero">', componentName: null, source: null, listItemKey: null },
		};
		const line = formatFinding(finding);
		expect(line).toContain('  layout-shift — score 0.14');
		expect(line).not.toContain('null');
	});

	it('carries the detail, which is the half that says what to do about it', async () => {
		// `toAgentFinding` has always put `detail` on the wire and neither renderer
		// read it, so the agent got the rule's name and had to know the rest.
		const finding = {
			id: 'a11y:image-alt:img',
			kind: 'a11y',
			title: 'image-alt: Images must have alternate text',
			detail: 'Images must have alternate text (WCAG 2.1 AA)',
			severity: 'critical',
			location: { preview: '<img class="hero">', componentName: null, source: null, listItemKey: null },
		};
		expect(formatFinding(finding)).toBe(
			'[<img class="hero"> — no React source available]\n' +
				'  a11y critical — image-alt: Images must have alternate text\n' +
				'  detail — Images must have alternate text (WCAG 2.1 AA)',
		);
	});

	it('indents a detail that runs to a second line, like a comment body', () => {
		// Measured against a real audit: axe's detail carries a newline before its
		// guideline link, and an unindented second line reads as the next finding.
		const finding = {
			id: 'a11y:button-name:button',
			kind: 'a11y',
			title: 'button-name: Buttons must have discernible text',
			detail: 'Ensure buttons have discernible text\nhttps://dequeuniversity.com/x',
			severity: 'critical',
			location: { preview: '<button>', componentName: null, source: null, listItemKey: null },
		};
		expect(formatFinding(finding)).toContain(
			'  detail — Ensure buttons have discernible text\n  https://dequeuniversity.com/x',
		);
	});
});

describe('store', () => {
	it('replaces an origin wholesale rather than merging', async () => {
		// The browser owns the truth. Merging would resurrect comments the user
		// deleted while no agent was listening.
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ id: 'a' }), comment({ id: 'b' })]);
		await store.sync('http://localhost:5173', [comment({ id: 'b' })]);

		const listed = await store.list({ status: 'any' });
		expect(listed.map((item: { id: string }) => item.id)).toEqual(['b']);
	});

	it('keeps origins independent', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
		await store.sync('http://localhost:3000', [comment({ id: 'b' })]);

		expect(await store.list({ origin: 'http://localhost:3000' })).toHaveLength(1);
		expect(await store.list({})).toHaveLength(2);
	});

	it('survives a restart', async () => {
		const first = createStore(path);
		await first.sync('http://localhost:5173', [comment({ id: 'a' })]);

		const second = createStore(path);
		expect(await second.list({})).toHaveLength(1);
	});

	it('starts empty when the file is corrupt rather than refusing to run', async () => {
		await writeFile(path, '{ not json', 'utf8');
		const store = createStore(path);
		expect(await store.list({})).toEqual([]);
	});

	it('writes through a rename, so a crash cannot truncate the file', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment()]);
		const parsed = JSON.parse(await readFile(path, 'utf8'));
		expect(parsed.origins['http://localhost:5173']).toHaveLength(1);
	});

	it('filters out resolved comments by default', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:5173', [
			comment({ id: 'a' }),
			comment({ id: 'b', status: 'resolved' }),
		]);
		expect(await store.list({})).toHaveLength(1);
		expect(await store.list({ status: 'any' })).toHaveLength(2);
	});

	it('resolves by id and reports when the id is unknown', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);

		expect(await store.setStatus('a', 'resolved')).toBe(true);
		expect(await store.setStatus('nope', 'resolved')).toBe(false);
		expect(await store.list({})).toHaveLength(0);
	});
});

describe('agent-side resolutions', () => {
	it('reports what the agent resolved back to the browser', async () => {
		// The browser is the source of truth and overwrites on every sync, so the
		// reply is the only channel a resolution has to reach the pin.
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
		await store.setStatus('a', 'resolved');

		const reply = await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
		expect(reply.resolvedByAgent).toEqual(['a']);
	});

	it('survives a sync that would otherwise erase it', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
		await store.setStatus('a', 'resolved');
		// The browser has not applied it yet, so it still sends the comment as open.
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);

		expect(await store.list({})).toHaveLength(0);
	});

	it('forgets the ack once the browser stops sending the comment', async () => {
		// Otherwise the set grows for the life of the project.
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
		await store.setStatus('a', 'resolved');
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
		await store.sync('http://localhost:5173', []);

		expect(store.pendingAcks()).toEqual([]);
	});

	it('never hands the agent a comment it already resolved', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ id: 'a' }), comment({ id: 'b' })]);
		await store.setStatus('a', 'resolved');
		await store.sync('http://localhost:5173', [comment({ id: 'a' }), comment({ id: 'b' })]);

		expect((await store.list({})).map((item: { id: string }) => item.id)).toEqual(['b']);
	});

	it('keeps the acks across a restart', async () => {
		const first = createStore(path);
		await first.sync('http://localhost:5173', [comment({ id: 'a' })]);
		await first.setStatus('a', 'resolved');

		const second = createStore(path);
		await second.load();
		expect(second.pendingAcks()).toEqual(['a']);
	});

	it('holds an ack while a different origin syncs', async () => {
		// A single tab holds comments for every localhost port the user has open,
		// but a sync carries one origin. Clearing the whole ack set on each of them
		// meant whichever tab synced first threw away the answer the other was
		// waiting for — and the resolution never reached the page.
		const store = createStore(path);
		const onPort = (id: string, port: number) =>
			comment({ id, url: `http://localhost:${port}/` });
		await store.sync('http://localhost:8000', [onPort('a', 8000)]);
		await store.sync('http://localhost:5173', [onPort('b', 5173)]);
		await store.setStatus('a', 'resolved');

		// The tab the user happened to have in front syncs first.
		await store.sync('http://localhost:5173', [onPort('b', 5173)]);

		const reply = await store.sync('http://localhost:8000', [onPort('a', 8000)]);
		expect(reply.resolvedByAgent).toEqual(['a']);
	});

	it('keeps a resolved comment the browser has stopped sending', async () => {
		// The browser drops a comment from its push the moment it applies the
		// resolution, and a sync replaces an origin wholesale. Together those two
		// deleted the record right after the agent finished — so asking how it went
		// answered that the comment never existed.
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
		await store.setStatus('a', 'resolved');
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
		await store.sync('http://localhost:5173', []);

		expect(await store.get('a')).toMatchObject({ id: 'a', status: 'resolved' });
	});

	it('hands back a comment the agent resolved when asked for resolved ones', async () => {
		// The ack filter exists so `open` never re-offers finished work. Applying it
		// to an explicit `resolved` query hid exactly the comments being asked about.
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
		await store.setStatus('a', 'resolved');

		expect((await store.list({ status: 'resolved' })).map((item: { id: string }) => item.id)) //
			.toEqual(['a']);
	});
});

describe('finding a comment again', () => {
	it('matches a page whose url carries a hash', async () => {
		// The overlay treats a hash change as the same page — a hash router moves
		// through dozens of urls on one page. Comparing the raw string here meant a
		// comment left under `#/r/abc` was invisible to anyone asking for the page.
		const store = createStore(path);
		await store.sync('http://localhost:8000', [
			comment({ id: 'a', url: 'http://localhost:8000/#/r/KsXFkWm59ERr' }),
		]);

		expect((await store.list({ url: 'http://localhost:8000/' })).map((c: { id: string }) => c.id))
			.toEqual(['a']);
	});

	it('still separates two genuinely different pages', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:8000', [
			comment({ id: 'a', url: 'http://localhost:8000/about' }),
			comment({ id: 'b', url: 'http://localhost:8000/pricing' }),
		]);

		expect((await store.list({ url: 'http://localhost:8000/about' })).map((c: { id: string }) => c.id))
			.toEqual(['a']);
	});

	it('names the status it found nothing for', async () => {
		// An agent reading "No open comments." after asking for resolved ones
		// concludes the comment is gone, and says so to the user.
		expect(renderList([], 'resolved')).toBe('No resolved comments.');
	});
});

describe('http', () => {
	it('accepts a sync and serves it back', async () => {
		const store = createStore(path);
		const server = createHttpServer(store);
		await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
		const { port } = server.address() as { port: number };

		try {
			const put = await fetch(`http://${HOST}:${port}/comments`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ origin: 'http://localhost:5173', comments: [comment()] }),
			});
			expect(put.status).toBe(200);

			const got = await fetch(`http://${HOST}:${port}/comments`);
			const payload = (await got.json()) as { comments: unknown[] };
			expect(payload.comments).toHaveLength(1);
		} finally {
			server.close();
		}
	});

	it('rejects a sync with no origin instead of storing it under undefined', async () => {
		const store = createStore(path);
		const server = createHttpServer(store);
		await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
		const { port } = server.address() as { port: number };

		try {
			const response = await fetch(`http://${HOST}:${port}/comments`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ comments: [] }),
			});
			expect(response.status).toBe(400);
		} finally {
			server.close();
		}
	});

	it('answers /health with a signature, so a probe can tell us apart', async () => {
		const store = createStore(path);
		const server = createHttpServer(store);
		await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
		const { port } = server.address() as { port: number };

		try {
			expect(await probe(port)).toBe('ours');
			const response = await fetch(`http://${HOST}:${port}/health`);
			expect(((await response.json()) as { signature: string }).signature).toBe(SIGNATURE);
		} finally {
			server.close();
		}
	});

	it('reports a free port as free', async () => {
		// 1 is privileged and never bound by a dev tool.
		expect(await probe(1)).toBe('free');
	});
});

describe('who the daemon lets talk to it from a page', () => {
	/** Runs the http server on a free port for the length of one test. */
	const serving = async (body: (port: number) => Promise<void>) => {
		const server = createHttpServer(createStore(path));
		await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
		try {
			await body((server.address() as { port: number }).port);
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	};

	const allowedFor = async (port: number, origin?: string) => {
		const response = await fetch(`http://${HOST}:${port}/health`, {
			headers: origin ? { origin } : {},
		});
		expect(response.status).toBe(200);
		return response.headers.get('access-control-allow-origin');
	};

	it('reflects a loopback origin, which is the only kind a dev server has', async () => {
		await serving(async (port) => {
			expect(await allowedFor(port, 'http://localhost:5173')).toBe('http://localhost:5173');
			expect(await allowedFor(port, 'http://127.0.0.1:8000')).toBe('http://127.0.0.1:8000');
			expect(await allowedFor(port, 'http://[::1]:3000')).toBe('http://[::1]:3000');
		});
	});

	it('reflects the other addresses a dev server is really reached on', async () => {
		// Every one of these was denied, which silently killed the npm path for
		// anyone using them — the page just cannot talk to the daemon, with no
		// error a developer would go looking for. `app.localhost` is the reviewer's
		// own repro, and the extension manifest already matched `*.localhost`.
		await serving(async (port) => {
			for (const origin of [
				'http://app.localhost:3000',
				'http://a.b.localhost:3000',
				'http://127.0.0.2:3000',
				'http://192.168.1.20:5173',
				'http://10.0.0.7:5173',
				'http://172.16.4.9:5173',
				'http://myapp.test:3000',
				'http://dev.myapp.local:3000',
				'https://app.internal:8443',
			]) {
				expect(await allowedFor(port, origin)).toBe(origin);
			}
		});
	});

	it('still denies everything the widening was not for', async () => {
		// The cases the earlier review closed, re-run against the wider shape: a
		// name that merely starts with or contains a loopback one, an alias on a
		// publicly registrable TLD (an `Origin` cannot tell that apart from the real
		// site of the same name), a routable address, and an uppercase host, which
		// is not a browser building an `Origin`.
		await serving(async (port) => {
			for (const origin of [
				'http://localhost.evil.example',
				'http://localhost@evil.example',
				'http://evil.example/localhost',
				'http://127.0.0.1.evil.example',
				'http://xlocalhost:3000',
				'http://localhostx:3000',
				'http://myapp.dev:3000',
				'http://app.example.com:3000',
				'http://8.8.8.8:3000',
				'http://172.15.0.1:3000',
				'http://172.32.0.1:3000',
				'http://192.169.1.1:3000',
				'http://LOCALHOST:5173',
				'http://APP.LOCALHOST:5173',
			]) {
				expect(await allowedFor(port, origin)).toBeNull();
			}
		});
	});

	it('allows no origin at all for a page that is not on loopback', async () => {
		// The exposure this closes: with `*` echoed, any page the developer happens
		// to have open could read a pending request id from `/requests` and settle
		// it through `/results` with invented findings — `file:line` claims the
		// agent then acts on. A `PUT` carrying JSON preflights, so a denied ACAO
		// blocks the write and not only the read.
		await serving(async (port) => {
			expect(await allowedFor(port, 'https://evil.example')).toBeNull();
			expect(await allowedFor(port, 'http://localhost.evil.example')).toBeNull();
			expect(await allowedFor(port, 'null')).toBeNull();
		});
	});

	it('still answers a request that carries no Origin, which is the extension path', async () => {
		// The extension's service worker has host permissions and never sends one.
		await serving(async (port) => {
			expect(await allowedFor(port)).toBeNull();
		});
	});

	it('answers a preflight without granting the origin that asked', async () => {
		await serving(async (port) => {
			const denied = await fetch(`http://${HOST}:${port}/results`, {
				method: 'OPTIONS',
				headers: { origin: 'https://evil.example' },
			});
			expect(denied.status).toBe(204);
			expect(denied.headers.get('access-control-allow-origin')).toBeNull();

			const allowed = await fetch(`http://${HOST}:${port}/results`, {
				method: 'OPTIONS',
				headers: { origin: 'http://localhost:5173' },
			});
			expect(allowed.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
		});
	});
});

describe('what a browser says came from another site', () => {
	/** Runs the http server over a store and a queue the test can inspect after. */
	const serving = async (
		body: (
			port: number,
			queue: ReturnType<typeof createRequestQueue>,
			store: ReturnType<typeof createStore>,
		) => Promise<void>,
	) => {
		const store = createStore(path);
		const queue = createRequestQueue();
		const server = createHttpServer(store, queue);
		await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
		try {
			await body((server.address() as { port: number }).port, queue, store);
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	};

	const CROSS_SITE = { 'sec-fetch-site': 'cross-site' };

	it('cannot claim the request the agent is waiting on', async () => {
		// `GET /requests` is a simple request: nothing preflights it, so
		// withholding the response header stops the attacker reading the reply
		// and not the claim that answering it performs. A bare `<img src>` on any
		// page the developer had open consumed the pending request, the real tab
		// then saw an empty queue, and the agent's await reported "a tab is still
		// working, ask again" forever.
		await serving(async (port, queue) => {
			const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

			const response = await fetch(
				`http://${HOST}:${port}/requests?origin=${encodeURIComponent('http://localhost:5173')}`,
				{ headers: CROSS_SITE },
			);

			expect(response.status).toBe(403);
			// The assertion that matters: a test that only read the status code
			// would pass while the request was still being consumed, which is the
			// whole defect.
			expect(queue.claim('http://localhost:5173')).toEqual([{ id, kind: 'audit', params: {} }]);
		});
	});

	it('cannot enqueue work of its own for the browser', async () => {
		// `POST` carrying `text/plain` is simple in the same way, and it writes.
		await serving(async (port, queue) => {
			const response = await fetch(`http://${HOST}:${port}/requests`, {
				method: 'POST',
				headers: { ...CROSS_SITE, 'content-type': 'text/plain' },
				body: JSON.stringify({ origin: 'http://localhost:5173', kind: 'audit', params: {} }),
			});

			expect(response.status).toBe(403);
			expect(queue.claim('http://localhost:5173')).toEqual([]);
		});
	});

	it('cannot resolve a comment the user is still waiting on', async () => {
		await serving(async (port, _queue, store) => {
			await store.sync('http://localhost:5173', [comment()]);

			const response = await fetch(`http://${HOST}:${port}/comments/c1/resolve`, {
				method: 'POST',
				headers: CROSS_SITE,
			});

			expect(response.status).toBe(403);
			expect(await store.list({ origin: 'http://localhost:5173', status: 'open' })).toHaveLength(1);
		});
	});

	it('still lets the extension, the dev server and a non-browser client in', async () => {
		// Every one of these was measured against a real browser rather than
		// assumed. The extension's service worker sends `none` and no Origin. The
		// npm path fetches 127.0.0.1:7331 from a page on localhost:5173, which
		// Chrome labels **cross-site** — localhost and 127.0.0.1 are different
		// sites — so its loopback Origin is what separates the developer's own dev
		// server from an attacker's page. A page and a daemon on the same host are
		// labelled `same-site` instead, and still carry that Origin: every
		// cross-origin fetch does. No header at all is a non-browser client, which
		// CORS never protected against in the first place.
		await serving(async (port) => {
			const claim = (headers: Record<string, string>) =>
				fetch(`http://${HOST}:${port}/requests?origin=${encodeURIComponent('http://localhost:5173')}`, {
					headers,
				});

			for (const headers of [
				{ 'sec-fetch-site': 'none' },
				{ 'sec-fetch-site': 'same-site', origin: 'http://localhost:5173' },
				{ 'sec-fetch-site': 'cross-site', origin: 'http://localhost:5173' },
				{},
			]) {
				expect((await claim(headers)).status).toBe(200);
			}
		});
	});

	it('refuses a same-site claim that carries no Origin to be checked', async () => {
		// The case `Sec-Fetch-Site` alone left open, and the reason this test no
		// longer counts a bare `same-site` among the callers it lets in. A fetch
		// always carries an Origin, so a same-site request without one is a
		// subresource — an `<img src>` on a page on the developer's own dev server
		// — and it used to consume the pending request on its way past.
		await serving(async (port, queue) => {
			const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });

			const response = await fetch(
				`http://${HOST}:${port}/requests?origin=${encodeURIComponent('http://localhost:5173')}`,
				{ headers: { 'sec-fetch-site': 'same-site' } },
			);

			expect(response.status).toBe(403);
			expect(queue.claim('http://localhost:5173')).toEqual([{ id, kind: 'audit', params: {} }]);
		});
	});
});

describe('a loopback page acting for an origin that is not its own', () => {
	/** Runs the http server over a queue the test can inspect after. */
	const serving = async (
		body: (port: number, queue: ReturnType<typeof createRequestQueue>) => Promise<void>,
	) => {
		const store = createStore(path);
		const queue = createRequestQueue();
		const server = createHttpServer(store, queue);
		await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
		try {
			await body((server.address() as { port: number }).port, queue);
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	};

	/**
	 * Storybook, a docs server, another project's Vite. Loopback, so every CORS
	 * rule already in place lets it through, and a different origin from the one
	 * the agent asked about — which nothing compared until now.
	 */
	const BYSTANDER = { 'sec-fetch-site': 'cross-site', origin: 'http://localhost:9999' };
	const TARGET = 'http://localhost:5173';

	it('cannot claim the request queued for another origin', async () => {
		await serving(async (port, queue) => {
			const { id } = queue.enqueue({ origin: TARGET, kind: 'audit', params: {} });

			const response = await fetch(
				`http://${HOST}:${port}/requests?origin=${encodeURIComponent(TARGET)}`,
				{ headers: BYSTANDER },
			);

			expect(response.status).toBe(403);
			// The claim is the side effect, so the status alone would not prove
			// anything: the request has to still be there for the real tab.
			expect(queue.claim(TARGET)).toEqual([{ id, kind: 'audit', params: {} }]);
		});
	});

	it('cannot settle another origin’s request with a measurement it invented', async () => {
		// The half that was never written at all: `/results` took no origin, so a
		// bystander that knew an id could answer with fabricated `file:line` claims
		// and the agent would go and edit them.
		await serving(async (port, queue) => {
			const { id } = queue.enqueue({ origin: TARGET, kind: 'inspect', params: {} });
			const waiting = queue.await(id, 50);

			const response = await fetch(`http://${HOST}:${port}/results`, {
				method: 'PUT',
				headers: { ...BYSTANDER, 'content-type': 'application/json' },
				body: JSON.stringify({ id, result: { file: 'src/Invented.tsx:1' } }),
			});

			expect(response.status).toBe(403);
			// Nothing was recorded, so the agent's await runs out and reports what is
			// true — no tab on that origin answered — instead of the forgery.
			expect(await waiting).toBeNull();
		});
	});

	it('cannot settle by naming its own origin in the body either', async () => {
		// Only the extension relay's stamp is read from a body, and only for a
		// caller that is not a document. A page's own claim about itself must never
		// override the Origin the browser put on its request.
		await serving(async (port, queue) => {
			const { id } = queue.enqueue({ origin: TARGET, kind: 'inspect', params: {} });

			const response = await fetch(`http://${HOST}:${port}/results`, {
				method: 'PUT',
				headers: { ...BYSTANDER, 'content-type': 'application/json' },
				body: JSON.stringify({ id, origin: TARGET, result: { file: 'src/Invented.tsx:1' } }),
			});

			expect(response.status).toBe(403);
		});
	});

	it('refuses an extension relay stamped with a tab on another origin', async () => {
		// The relay sends no Origin — it has host permissions — so its stamp is all
		// there is, and the worker takes it from the sender tab rather than from the
		// payload. A stamp that does not match is the same refusal as any other.
		await serving(async (port, queue) => {
			const { id } = queue.enqueue({ origin: TARGET, kind: 'inspect', params: {} });

			const response = await fetch(`http://${HOST}:${port}/results`, {
				method: 'PUT',
				headers: { 'sec-fetch-site': 'none', 'content-type': 'application/json' },
				body: JSON.stringify({ id, origin: 'http://localhost:9999', result: {} }),
			});

			expect(response.status).toBe(403);
		});
	});

	it('still lets the tab that was asked answer, over either route', async () => {
		await serving(async (port, queue) => {
			const direct = queue.enqueue({ origin: TARGET, kind: 'inspect', params: {} });
			const relayed = queue.enqueue({ origin: TARGET, kind: 'inspect', params: {} });

			const settle = (id: string, headers: Record<string, string>, body: object) =>
				fetch(`http://${HOST}:${port}/results`, {
					method: 'PUT',
					headers: { ...headers, 'content-type': 'application/json' },
					body: JSON.stringify({ id, ...body }),
				});

			// The npm path: the browser stamps the Origin and the daemon compares it.
			expect(
				(
					await settle(direct.id, { 'sec-fetch-site': 'cross-site', origin: TARGET }, {
						result: { ok: 1 },
					})
				).status,
			).toBe(200);
			// The extension path: no Origin, and the worker's stamp matches.
			expect(
				(await settle(relayed.id, { 'sec-fetch-site': 'none' }, { origin: TARGET, result: { ok: 2 } }))
					.status,
			).toBe(200);
		});
	});
});

describe('acks the page can ask for', () => {
	/** Runs the http server on a free port for the length of one test. */
	const serving = async (store: unknown, body: (port: number) => Promise<void>) => {
		const server = createHttpServer(store);
		await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
		try {
			await body((server.address() as { port: number }).port);
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	};

	it('serves what the agent resolved and the browser has not applied', async () => {
		// Without this the only channel is the reply to a push, and the browser only
		// pushes on mutation or on load — so a resolution waited for a reload.
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
		await store.setStatus('a', 'resolved');

		await serving(store, async (port) => {
			const response = await fetch(
				`http://${HOST}:${port}/acks?origin=${encodeURIComponent('http://localhost:5173')}`,
			);
			expect(await response.json()).toEqual({ ids: ['a'] });
		});
	});

	it('never hands one origin another origin’s resolutions', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:8000', [
			comment({ id: 'a', url: 'http://localhost:8000/' }),
		]);
		await store.setStatus('a', 'resolved');

		await serving(store, async (port) => {
			const response = await fetch(
				`http://${HOST}:${port}/acks?origin=${encodeURIComponent('http://localhost:5173')}`,
			);
			expect(await response.json()).toEqual({ ids: [] });
		});
	});
});

describe('requests the agent files with the browser', () => {
	/** Runs the http server, wired to a queue the test can also drive directly. */
	const serving = async (
		body: (port: number, queue: ReturnType<typeof createRequestQueue>) => Promise<void>,
	) => {
		const store = createStore(path);
		const queue = createRequestQueue();
		const server = createHttpServer(store, queue);
		await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
		try {
			await body((server.address() as { port: number }).port, queue);
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	};

	it('enqueues over POST and hands the same request back over a claim', async () => {
		await serving(async (port) => {
			const posted = await fetch(`http://${HOST}:${port}/requests`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ origin: 'http://localhost:5173', kind: 'audit', params: { a: 1 } }),
			});
			expect(posted.status).toBe(200);
			const { id } = (await posted.json()) as { id: string };

			const claimed = await fetch(
				`http://${HOST}:${port}/requests?origin=${encodeURIComponent('http://localhost:5173')}`,
			);
			expect(await claimed.json()).toEqual({
				requests: [{ id, kind: 'audit', params: { a: 1 } }],
			});
		});
	});

	it('rejects an enqueue with no origin instead of filing it under undefined', async () => {
		await serving(async (port) => {
			const response = await fetch(`http://${HOST}:${port}/requests`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ kind: 'audit', params: {} }),
			});
			expect(response.status).toBe(400);
		});
	});

	it('requires an origin to claim against, rather than handing back every request', async () => {
		await serving(async (port) => {
			const response = await fetch(`http://${HOST}:${port}/requests`);
			expect(response.status).toBe(400);
		});
	});

	it('never hands one origin a request filed under another', async () => {
		await serving(async (port) => {
			await fetch(`http://${HOST}:${port}/requests`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ origin: 'http://localhost:8000', kind: 'audit', params: {} }),
			});

			const claimed = await fetch(
				`http://${HOST}:${port}/requests?origin=${encodeURIComponent('http://localhost:5173')}`,
			);
			expect(await claimed.json()).toEqual({ requests: [] });
		});
	});

	it('carries the document a request is aimed at, from the enqueue to the claim', async () => {
		// Both halves over the wire, because either one dropping it silently turns
		// targeting back into the race it exists to close.
		await serving(async (port) => {
			const posted = await fetch(`http://${HOST}:${port}/requests`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					origin: 'http://localhost:5173',
					url: 'http://localhost:5173/checkout',
					kind: 'inspect',
					params: {},
				}),
			});
			const { id } = (await posted.json()) as { id: string };

			const claim = (from: string) =>
				fetch(
					`http://${HOST}:${port}/requests?origin=${encodeURIComponent('http://localhost:5173')}` +
						`&url=${encodeURIComponent(from)}`,
				);

			expect(await (await claim('http://localhost:5173/')).json()).toEqual({ requests: [] });
			expect(await (await claim('http://localhost:5173/checkout')).json()).toEqual({
				requests: [{ id, kind: 'inspect', params: {} }],
			});
		});
	});

	it('settles the request an agent is waiting on through PUT /results', async () => {
		// The route has to reach the exact queue instance the process is awaiting
		// on — a route that settled a queue of its own would leave the agent
		// hanging until its timeout, every time.
		await serving(async (port, queue) => {
			const { id } = queue.enqueue({ origin: 'http://localhost:5173', kind: 'audit', params: {} });
			const waiting = queue.await(id, 1000);

			const response = await fetch(`http://${HOST}:${port}/results`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ id, result: { findings: ['one'] } }),
			});
			expect(response.status).toBe(200);
			expect(await waiting).toEqual({ findings: ['one'] });
		});
	});

	it('reports 404 for a result posted against an id nobody enqueued', async () => {
		await serving(async (port) => {
			const response = await fetch(`http://${HOST}:${port}/results`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ id: 'ghost', result: {} }),
			});
			expect(response.status).toBe(404);
		});
	});
});

describe('remote store', () => {
	const withServer = async (
		run: (port: number, store: ReturnType<typeof createStore>) => Promise<void>,
	) => {
		const store = createStore(path);
		const server = createHttpServer(store);
		await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
		try {
			await run((server.address() as { port: number }).port, store);
		} finally {
			server.close();
		}
	};

	it('reads through the process that owns the port', async () => {
		// The owner keeps its state in memory. A second process reading the file
		// directly would see a stale set and, worse, write resolutions the owner
		// never learns about.
		await withServer(async (port, store) => {
			await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
			const remote = createRemoteStore(port);
			expect((await remote.list({})).map((item: { id: string }) => item.id)).toEqual(['a']);
		});
	});

	it('resolves through the owner, so the browser hears about it', async () => {
		await withServer(async (port, store) => {
			await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
			const remote = createRemoteStore(port);

			expect(await remote.setStatus('a', 'resolved')).toBe(true);
			const reply = await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
			expect(reply.resolvedByAgent).toEqual(['a']);
		});
	});

	it('reports an unknown id rather than claiming success', async () => {
		await withServer(async (port) => {
			expect(await createRemoteStore(port).setStatus('ghost', 'resolved')).toBe(false);
		});
	});

	it('refuses to do anything but resolve', async () => {
		// The browser owns every other transition. A client inventing one would
		// be overwritten by the next sync anyway.
		await withServer(async (port) => {
			await expect(createRemoteStore(port).setStatus('a', 'open')).rejects.toThrow(
				'can only resolve',
			);
		});
	});
});

describe('mcp', () => {
	it('answers initialize with a protocol version and the tools capability', async () => {
		const store = createStore(path);
		const reply = await handleMessage(store, { jsonrpc: '2.0', id: 1, method: 'initialize' });
		expect(reply.result.capabilities.tools).toBeDefined();
	});

	it('never answers a notification', async () => {
		// A notification carries no id. Replying puts an unexpected message on the
		// wire and some clients drop the session over it.
		const store = createStore(path);
		expect(
			await handleMessage(store, { jsonrpc: '2.0', method: 'notifications/initialized' }),
		).toBe(null);
	});

	it('exposes exactly the tools an agent needs', async () => {
		const store = createStore(path);
		const reply = await handleMessage(store, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
		expect(reply.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
			'list_comments',
			'get_comment',
			'resolve_comment',
			'list_findings',
			'run_audit',
			'inspect_element',
			'measure_gap',
		]);
	});

	it('reports an unknown method as a JSON-RPC error rather than throwing', async () => {
		const store = createStore(path);
		const reply = await handleMessage(store, { jsonrpc: '2.0', id: 3, method: 'nope' });
		expect(reply.error.code).toBe(-32601);
	});

	it('turns a tool failure into an error response, keeping the session alive', async () => {
		const store = createStore(path);
		const reply = await handleMessage(store, {
			jsonrpc: '2.0',
			id: 4,
			method: 'tools/call',
			params: { name: 'does-not-exist' },
		});
		expect(reply.error.code).toBe(-32603);
	});

	it('leads each entry with the id every other tool takes', async () => {
		const rendered = renderList([comment({ id: 'abc-123' })]);
		expect(rendered.startsWith('abc-123\n')).toBe(true);
		expect(rendered).toContain('src/About.tsx:24:6');
	});

	it('says so plainly when there is nothing open', () => {
		expect(renderList([])).toBe('No open comments.');
	});

	it('resolves a comment through the tool call', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ id: 'a' })]);
		await callTool(store, 'resolve_comment', { id: 'a' });
		expect(await store.list({})).toHaveLength(0);
	});

	it('returns the screenshot as a path once it has been written to disk', async () => {
		// It used to come back as an inline image block. A path costs the agent no
		// context until it decides it wants to look, and can be handed to another
		// tool as-is.
		const store = createStore(path);
		await store.sync('http://localhost:5173', [
			comment({ id: 'a', screenshot: 'data:image/png;base64,AAAA' }),
		]);
		const result = await callTool(store, 'get_comment', { id: 'a' });

		expect(result.content.map((part: { type: string }) => part.type)).toEqual(['text']);
		expect(result.content[0].text).toContain('a-screenshot.png');
	});

	it('declares an input schema for every tool', () => {
		for (const tool of TOOLS) expect(tool.inputSchema.type).toBe('object');
	});
});

describe('attachments on disk', () => {
	const withImages = (id = 'c1') =>
		comment({
			id,
			screenshot: 'data:image/png;base64,QUFB',
			attachments: [
				{
					id: `${id}-att`,
					name: 'ref.webp',
					mime: 'image/webp',
					width: 4,
					height: 4,
					data: 'data:image/webp;base64,QUFB',
				},
			],
		});

	it('writes each image once and keeps the path, not the bytes', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:5173', [withImages()]);

		expect((await readdir(join(dir, 'attachments'))).sort()).toEqual([
			'c1-att.webp',
			'c1-screenshot.png',
		]);

		// comments.json is read and rewritten on every single sync, so it must not
		// grow by the size of the images.
		expect(await readFile(path, 'utf8')).not.toContain('base64');

		const stored = await store.get('c1');
		expect(stored.attachments[0].path).toContain('c1-att.webp');
		expect(stored.attachments[0].data).toBeUndefined();
		expect(stored.screenshotPath).toContain('c1-screenshot.png');
		expect(stored.screenshot).toBeUndefined();
	});

	it('does not rewrite a file it already has', async () => {
		// The browser pushes the whole open set on every mutation. Rewriting each
		// image every time would turn a keystroke into megabytes of disk writes.
		const store = createStore(path);
		await store.sync('http://localhost:5173', [withImages()]);
		const first = await stat(join(dir, 'attachments', 'c1-att.webp'));

		await store.sync('http://localhost:5173', [withImages()]);
		const second = await stat(join(dir, 'attachments', 'c1-att.webp'));

		expect(second.mtimeMs).toBe(first.mtimeMs);
	});

	it('sweeps files no comment refers to and spares the referenced ones', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:5173', [withImages()]);
		await writeFile(join(dir, 'attachments', 'stale.webp'), 'x');

		expect(await store.sweepAttachments()).toBe(1);
		expect((await readdir(join(dir, 'attachments'))).sort()).toEqual([
			'c1-att.webp',
			'c1-screenshot.png',
		]);
	});

	it('sweeps nothing when there is no attachments directory at all', async () => {
		const store = createStore(path);
		await expect(store.sweepAttachments()).resolves.toBe(0);
	});

	it('survives a comment with no images', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:5173', [comment({ attachments: [] })]);
		expect((await store.get('c1')).attachments).toEqual([]);
	});

	it('keeps the data URI when the image cannot be written', async () => {
		// A failed write must not lose the image: it still reaches the agent
		// inline, which is what get_comment falls back to. A plain file where the
		// attachments directory should go makes the mkdir fail without disturbing
		// anything else.
		await writeFile(join(dir, 'attachments'), 'not a directory');
		const store = createStore(path);
		await store.sync('http://localhost:5173', [withImages()]);

		const stored = await store.get('c1');
		expect(stored.attachments[0].data).toBe('data:image/webp;base64,QUFB');
		expect(stored.attachments[0].path).toBeUndefined();
		expect(stored.screenshot).toBe('data:image/png;base64,QUFB');
	});
});

describe('what the agent is handed', () => {
	const materialised = () =>
		comment({
			screenshot: undefined,
			screenshotPath: '/home/u/.local-toolbar/attachments/c1-screenshot.png',
			attachments: [
				{
					id: 'c1-att',
					name: 'ref.webp',
					mime: 'image/webp',
					width: 400,
					height: 300,
					path: '/home/u/.local-toolbar/attachments/c1-att.webp',
				},
			],
		});

	it('gives get_comment file paths rather than image blocks', async () => {
		const result = await callTool({ get: async () => materialised() }, 'get_comment', {
			id: 'c1',
		});
		expect(result.content).toHaveLength(1);
		expect(result.content[0].text).toContain('/attachments/c1-att.webp');
		expect(result.content[0].text).toContain('/attachments/c1-screenshot.png');
		expect(result.content[0].text).toContain('400×300');
	});

	it('falls back to an inline image carrying its real mime type', async () => {
		// mcp.js used to hardcode image/png, which is a lie for the WebP an
		// attachment is normalised to.
		const inline = comment({
			screenshot: null,
			attachments: [
				{
					id: 'c1-att',
					name: null,
					mime: 'image/webp',
					width: 4,
					height: 4,
					data: 'data:image/webp;base64,QUFB',
				},
			],
		});
		const result = await callTool({ get: async () => inline }, 'get_comment', { id: 'c1' });
		const image = result.content.find((part: { type: string }) => part.type === 'image');
		expect(image.mimeType).toBe('image/webp');
		expect(image.data).toBe('QUFB');
	});

	it('mentions the count in a listing without spelling out paths', async () => {
		const result = await callTool({ list: async () => [materialised()] }, 'list_comments', {});
		expect(result.content[0].text).toContain('attachments — 1');
		expect(result.content[0].text).not.toContain('c1-att.webp');
	});

	it('says nothing about attachments when there are none', async () => {
		const bare = comment({ attachments: [] });
		const result = await callTool({ list: async () => [bare] }, 'list_comments', {});
		expect(result.content[0].text).not.toContain('attachments');
	});
});

describe('the measurement tools', () => {
	const finding = (overrides: Record<string, unknown> = {}) => ({
		id: 'a11y:image-alt:img',
		kind: 'a11y',
		title: 'image-alt: Images must have alternate text',
		detail: 'Images must have alternate text (WCAG 2.1 AA)',
		severity: 'critical',
		location: {
			preview: '<img class="hero">',
			componentName: 'Hero',
			source: { fileName: 'src/Hero.tsx', lineNumber: 24, columnNumber: 6 },
			listItemKey: null,
		},
		...overrides,
	});

	/** A queue stub that records what was filed and always answers `result`. */
	const fakeQueue = (result: unknown) => {
		const enqueued: Array<{ origin: string; kind: string; params: unknown }> = [];
		return {
			enqueued,
			enqueue: (request: { origin: string; kind: string; params: unknown }) => {
				enqueued.push(request);
				return { id: '1' };
			},
			await: async () => result,
		};
	};

	it('offers the measurement tools', () => {
		expect(TOOLS.map((tool: { name: string }) => tool.name)).toEqual([
			'list_comments',
			'get_comment',
			'resolve_comment',
			'list_findings',
			'run_audit',
			'inspect_element',
			'measure_gap',
		]);
	});

	it('says plainly when no browser answered', async () => {
		const store = createStore(path);
		const queue = { enqueue: () => ({ id: '1' }), await: async () => null };

		const result = await callTool(store, 'run_audit', { origin: 'http://localhost:5173' }, queue);

		expect(result.content[0].text).toContain('Ninguna pestaña');
	});

	it('names the origin that never answered, not just that something failed', async () => {
		const store = createStore(path);
		const queue = { enqueue: () => ({ id: '1' }), await: async () => null };

		const result = await callTool(store, 'run_audit', { origin: 'http://localhost:9999' }, queue);

		expect(result.content[0].text).toContain('http://localhost:9999');
	});

	it('runs the audit through the queue and renders the findings it gets back', async () => {
		const store = createStore(path);
		const queue = fakeQueue({ findings: [finding()] });

		const result = await callTool(store, 'run_audit', { origin: 'http://localhost:5173' }, queue);

		expect(queue.enqueued).toEqual([{ origin: 'http://localhost:5173', kind: 'audit', params: {} }]);
		expect(result.content[0].text).toBe(
			'[<img class="hero"> in Hero (at src/Hero.tsx:24:6)]\n' +
				'  a11y critical — image-alt: Images must have alternate text\n' +
				'  detail — Images must have alternate text (WCAG 2.1 AA)',
		);
	});

	it('says so when the audit finds nothing, distinct from never having run', async () => {
		const store = createStore(path);
		const queue = fakeQueue({ findings: [] });

		const result = await callTool(store, 'run_audit', { origin: 'http://localhost:5173' }, queue);

		expect(result.content[0].text).toBe('No hay hallazgos.');
	});

	it('requires an origin rather than filing a request nobody can ever claim', async () => {
		const store = createStore(path);
		const queue = fakeQueue({ findings: [] });

		const result = await callTool(store, 'run_audit', {}, queue);

		expect(queue.enqueued).toEqual([]);
		expect(result.content[0].text).toContain('origin');
	});

	it('lists the findings a previous run_audit cached, without touching the queue again', async () => {
		const store = createStore(path);
		const auditQueue = fakeQueue({ findings: [finding()] });
		await callTool(store, 'run_audit', { origin: 'http://localhost:5173' }, auditQueue);

		const listQueue = fakeQueue({ findings: [{ id: 'should-not-be-seen' }] });
		const result = await callTool(store, 'list_findings', { origin: 'http://localhost:5173' }, listQueue);

		expect(listQueue.enqueued).toEqual([]);
		expect(result.content[0].text).toContain('image-alt');
	});

	it('says the cache is stale when a later run_audit never completed', async () => {
		// The compounding half of "fixed findings are reported forever": a scan that
		// overran `ANSWER_TIMEOUT_MS` left the previous run's findings cached, and
		// `list_findings` served them under a description promising the most recent
		// run — pre-edit findings handed to the agent as current.
		const store = createStore(path);
		await callTool(store, 'run_audit', { origin: 'http://localhost:5173' }, fakeQueue({ findings: [finding()] }));

		// A browser that claimed the request and never answered.
		const timedOut = { enqueue: () => ({ id: '2' }), await: async () => ({ timedOut: true }) };
		await callTool(store, 'run_audit', { origin: 'http://localhost:5173' }, timedOut);

		const result = await callTool(store, 'list_findings', { origin: 'http://localhost:5173' });

		// Still the best information there is, so it is still served — with the
		// caveat that makes it usable rather than misleading.
		expect(result.content[0].text).toContain('image-alt');
		expect(result.content[0].text).toContain('no llegó a terminar');
	});

	it('says an audit has not run yet rather than reporting a clean page', async () => {
		const store = createStore(path);

		const result = await callTool(store, 'list_findings', { origin: 'http://localhost:5173' });

		expect(result.content[0].text).not.toBe('No hay hallazgos.');
		expect(result.content[0].text.toLowerCase()).toContain('run_audit');
	});

	it('filters a cached list by finding kind', async () => {
		const store = createStore(path);
		const queue = fakeQueue({
			findings: [
				finding({ id: 'a', kind: 'a11y' }),
				finding({ id: 'b', kind: 'layout', title: 'gap off scale', severity: null }),
			],
		});
		await callTool(store, 'run_audit', { origin: 'http://localhost:5173' }, queue);

		const result = await callTool(store, 'list_findings', {
			origin: 'http://localhost:5173',
			kind: 'layout',
		});

		expect(result.content[0].text).toContain('gap off scale');
		expect(result.content[0].text).not.toContain('image-alt');
	});

	it('keeps two origins’ cached findings apart', async () => {
		const store = createStore(path);
		await callTool(
			store,
			'run_audit',
			{ origin: 'http://localhost:5173' },
			fakeQueue({ findings: [finding()] }),
		);

		const result = await callTool(store, 'list_findings', { origin: 'http://localhost:3000' });

		expect(result.content[0].text.toLowerCase()).toContain('run_audit');
	});

	it('reads one element through inspect_element', async () => {
		const store = createStore(path);
		const queue = fakeQueue({ measurement: '[<button class="cta"> in Hero]\n  box — 100×40' });

		const result = await callTool(
			store,
			'inspect_element',
			{ origin: 'http://localhost:5173', selector: '.cta' },
			queue,
		);

		expect(queue.enqueued).toEqual([
			{ origin: 'http://localhost:5173', kind: 'inspect', params: { selector: '.cta' } },
		]);
		expect(result.content[0].text).toBe('[<button class="cta"> in Hero]\n  box — 100×40');
	});

	it('names the missing argument instead of burning the whole budget on it', async () => {
		// The schema declares `selector` required and only `origin` was checked, so a
		// call without one went to the browser, waited out the full 15s, and came back
		// with an answer an agent reads as "no tab open" — for a call that could never
		// have worked. Nothing is enqueued: that is the part that costs the time.
		const store = createStore(path);
		const queue = fakeQueue({ measurement: 'unreachable' });

		for (const args of [
			{ tool: 'inspect_element', args: { origin: 'http://localhost:5173' }, names: 'selector' },
			{ tool: 'measure_gap', args: { origin: 'http://localhost:5173' }, names: 'selector' },
			{ tool: 'measure_gap', args: { origin: 'http://localhost:5173', selector: '.a' }, names: 'to' },
		]) {
			const result = await callTool(store, args.tool, args.args, queue);
			expect(result.content[0].text).toContain(`Falta ${args.names}`);
		}
		expect(queue.enqueued).toEqual([]);
	});

	it('says the browser answered with nothing rather than the word undefined', async () => {
		// `result.error ?? result.measurement` on an answer carrying neither rendered
		// the literal string "undefined" into the tool's output, which an agent reads
		// as a value rather than as a failure.
		const store = createStore(path);

		const result = await callTool(
			store,
			'inspect_element',
			{ origin: 'http://localhost:5173', selector: '.cta' },
			fakeQueue({}),
		);

		expect(result.content[0].text).not.toContain('undefined');
		expect(result.content[0].text).toContain('http://localhost:5173');
	});

	it('names the document that answered, so a wrong-route answer can be spotted', async () => {
		// Requests are claimed per origin, so with `/` and `/checkout` both open the
		// answer came from whichever tab polled first and nothing in it said which. On
		// the refusal too: which document could not find the selector is the question.
		const store = createStore(path);

		const measured = await callTool(
			store,
			'inspect_element',
			{ origin: 'http://localhost:5173', selector: '.total' },
			fakeQueue({ measurement: '[<div class="total">]\n  box — 100×40', page: 'http://localhost:5173/checkout' }),
		);
		expect(measured.content[0].text).toBe(
			'page — http://localhost:5173/checkout\n[<div class="total">]\n  box — 100×40',
		);

		const refused = await callTool(
			store,
			'inspect_element',
			{ origin: 'http://localhost:5173', selector: '.total' },
			fakeQueue({ error: 'Ningún elemento coincide con .total', page: 'http://localhost:5173/' }),
		);
		expect(refused.content[0].text).toBe(
			'page — http://localhost:5173/\nNingún elemento coincide con .total',
		);
	});

	it('names the document an audit measured, cached listing included', async () => {
		const store = createStore(path);
		const queue = fakeQueue({ findings: [finding()], page: 'http://localhost:5173/checkout' });

		const audited = await callTool(store, 'run_audit', { origin: 'http://localhost:5173' }, queue);
		expect(audited.content[0].text.startsWith('page — http://localhost:5173/checkout\n')).toBe(true);

		const listed = await callTool(store, 'list_findings', { origin: 'http://localhost:5173' });
		expect(listed.content[0].text.startsWith('page — http://localhost:5173/checkout\n')).toBe(true);
	});

	it('aims a request at one document when the agent names one', async () => {
		const store = createStore(path);
		const queue = fakeQueue({ measurement: 'read' });

		await callTool(
			store,
			'inspect_element',
			{
				origin: 'http://localhost:5173',
				selector: '.total',
				url: 'http://localhost:5173/checkout',
			},
			queue,
		);

		expect(queue.enqueued).toEqual([
			{
				origin: 'http://localhost:5173',
				url: 'http://localhost:5173/checkout',
				kind: 'inspect',
				params: { selector: '.total' },
			},
		]);
	});

	it('refuses a url no tab on that origin could ever be, before filing anything', async () => {
		// Queued, it would sit out the whole budget and report "no tab answered" —
		// true, and useless: no tab ever could, and the reason was visible up front.
		const store = createStore(path);
		const queue = fakeQueue({ measurement: 'read' });

		const result = await callTool(
			store,
			'inspect_element',
			{ origin: 'http://localhost:5173', selector: '.total', url: 'http://localhost:9999/x' },
			queue,
		);

		expect(result.content[0].text).toContain('no está en http://localhost:5173');
		expect(queue.enqueued).toEqual([]);
	});

	it('names the page nobody had open, not the origin, when a target went unanswered', async () => {
		// Told to open the origin for a route nobody had open, an agent opens the
		// wrong page and asks again.
		const store = createStore(path);

		const result = await callTool(
			store,
			'inspect_element',
			{
				origin: 'http://localhost:5173',
				selector: '.total',
				url: 'http://localhost:5173/checkout',
			},
			{ enqueue: () => ({ id: '1' }), await: async () => null },
		);

		expect(result.content[0].text).toContain('http://localhost:5173/checkout');
	});

	it('relays a selector error from the browser rather than inventing one', async () => {
		const store = createStore(path);
		const queue = fakeQueue({ error: 'Ningún elemento coincide con .nope' });

		const result = await callTool(
			store,
			'inspect_element',
			{ origin: 'http://localhost:5173', selector: '.nope' },
			queue,
		);

		expect(result.content[0].text).toBe('Ningún elemento coincide con .nope');
	});

	it('names the origin when no tab answers an inspect_element request', async () => {
		const store = createStore(path);
		const queue = { enqueue: () => ({ id: '1' }), await: async () => null };

		const result = await callTool(
			store,
			'inspect_element',
			{ origin: 'http://localhost:5173', selector: '.cta' },
			queue,
		);

		expect(result.content[0].text).toContain('Ninguna pestaña');
		expect(result.content[0].text).toContain('http://localhost:5173');
	});

	it('measures the gap between two elements', async () => {
		const store = createStore(path);
		const queue = fakeQueue({ measurement: '[<button class="cta"> in Hero]\n  gap — 24px a <input>' });

		const result = await callTool(
			store,
			'measure_gap',
			{ origin: 'http://localhost:5173', selector: '.cta', to: '.email' },
			queue,
		);

		expect(queue.enqueued).toEqual([
			{
				origin: 'http://localhost:5173',
				kind: 'measure',
				params: { selector: '.cta', to: '.email' },
			},
		]);
		expect(result.content[0].text).toContain('gap — 24px');
	});

	it('names the origin when no tab answers a measure_gap request', async () => {
		const store = createStore(path);
		const queue = { enqueue: () => ({ id: '1' }), await: async () => null };

		const result = await callTool(
			store,
			'measure_gap',
			{ origin: 'http://localhost:5173', selector: '.cta', to: '.email' },
			queue,
		);

		expect(result.content[0].text).toContain('Ninguna pestaña');
	});

	it('explains a missing queue instead of throwing when a second bridge holds the port', async () => {
		// The losing daemon has no remote client for the queue, unlike the comment
		// store — see the CLI wiring for the reasoning. Whatever the caller passes
		// as the fourth argument, or omits, must never crash the tool call.
		const store = createStore(path);

		const result = await callTool(store, 'run_audit', { origin: 'http://localhost:5173' });

		expect(result.content[0].text).not.toContain('Ninguna pestaña');
		expect(result.content[0].text.toLowerCase()).toContain('otra');
	});

	it('says the browser is still working, not that no tab is open, when a claimed request times out', async () => {
		// A tab can claim a request and still be mid-audit — axe plus layout plus
		// typography plus fiber resolution — when the budget runs out. Telling the
		// agent to open the page would be false: someone already has it open and
		// is actively answering.
		const store = createStore(path);
		const queue = {
			enqueue: () => ({ id: '1' }),
			await: async () => ({ timedOut: true, claimed: true }),
		};

		const result = await callTool(store, 'run_audit', { origin: 'http://localhost:5173' }, queue);

		expect(result.content[0].text).not.toContain('Ninguna pestaña');
		expect(result.content[0].text).toContain('http://localhost:5173');
	});

	it('applies the same still-working distinction to inspect_element, through the shared helper', async () => {
		const store = createStore(path);
		const queue = {
			enqueue: () => ({ id: '1' }),
			await: async () => ({ timedOut: true, claimed: true }),
		};

		const result = await callTool(
			store,
			'inspect_element',
			{ origin: 'http://localhost:5173', selector: '.cta' },
			queue,
		);

		expect(result.content[0].text).not.toContain('Ninguna pestaña');
	});

	it('still reports plainly that no tab is open when the request was never claimed at all', async () => {
		const store = createStore(path);
		const queue = { enqueue: () => ({ id: '1' }), await: async () => null };

		const result = await callTool(store, 'run_audit', { origin: 'http://localhost:5173' }, queue);

		expect(result.content[0].text).toContain('Ninguna pestaña');
	});

	it('rejects an unknown finding kind by name instead of reporting a clean page', async () => {
		const store = createStore(path);
		await callTool(
			store,
			'run_audit',
			{ origin: 'http://localhost:5173' },
			fakeQueue({ findings: [finding()] }),
		);

		const result = await callTool(store, 'list_findings', {
			origin: 'http://localhost:5173',
			kind: 'accessibility',
		});

		expect(result.content[0].text).not.toBe('No hay hallazgos.');
		expect(result.content[0].text).toContain('accessibility');
		expect(result.content[0].text).toContain('a11y');
		expect(result.content[0].text).toContain('layout');
		expect(result.content[0].text).toContain('typography');
	});

	it('declares an input schema requiring an origin for every measurement tool', () => {
		for (const name of ['list_findings', 'run_audit', 'inspect_element', 'measure_gap']) {
			const tool = TOOLS.find((candidate: { name: string }) => candidate.name === name);
			expect(tool.inputSchema.required).toContain('origin');
		}
	});
});
