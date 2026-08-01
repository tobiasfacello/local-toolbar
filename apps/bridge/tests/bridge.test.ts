import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error -- plain JS module, no declarations by design
import { formatComment } from '../src/format.js';
// @ts-expect-error -- plain JS module, no declarations by design
import { createHttpServer, HOST, probe, SIGNATURE } from '../src/http.js';
// @ts-expect-error -- plain JS module, no declarations by design
import { callTool, handleMessage, renderList, TOOLS } from '../src/mcp.js';
// @ts-expect-error -- plain JS module, no declarations by design
import { createRemoteStore } from '../src/remote-store.js';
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

	it('exposes exactly the three tools an agent needs', async () => {
		const store = createStore(path);
		const reply = await handleMessage(store, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
		expect(reply.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
			'list_comments',
			'get_comment',
			'resolve_comment',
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

	it('returns the screenshot as an image block when one was captured', async () => {
		const store = createStore(path);
		await store.sync('http://localhost:5173', [
			comment({ id: 'a', screenshot: 'data:image/png;base64,AAAA' }),
		]);
		const result = await callTool(store, 'get_comment', { id: 'a' });
		expect(result.content.map((part: { type: string }) => part.type)).toEqual([
			'text',
			'image',
		]);
		expect(result.content[1].data).toBe('AAAA');
	});

	it('declares an input schema for every tool', () => {
		for (const tool of TOOLS) expect(tool.inputSchema.type).toBe('object');
	});
});
