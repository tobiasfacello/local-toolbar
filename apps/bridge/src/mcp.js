import { formatComment, formatFinding } from './format.js';

/**
 * MCP over stdio, spoken directly.
 *
 * The protocol surface an agent needs here is three methods — `initialize`,
 * `tools/list`, `tools/call` — over newline-delimited JSON-RPC. The official SDK
 * would bring a dependency tree into a repo that inlines its own icons to stay
 * small, for a handful of message shapes that are fully specified. If the tool
 * surface grows past this, the SDK becomes the right call.
 */

export const PROTOCOL_VERSION = '2024-11-05';

export const TOOLS = [
	{
		name: 'list_comments',
		description:
			'List the comments left on the running local app through the local-toolbar ' +
			'overlay. Each comment names the DOM element it was left on, the React ' +
			'component that rendered it, and the source file and line to edit.',
		inputSchema: {
			type: 'object',
			properties: {
				origin: {
					type: 'string',
					description: 'Restrict to one origin, e.g. http://localhost:5173.',
				},
				url: { type: 'string', description: 'Restrict to one exact page URL.' },
				status: {
					type: 'string',
					enum: ['open', 'resolved', 'any'],
					description: 'Defaults to open.',
				},
			},
		},
	},
	{
		name: 'get_comment',
		description:
			'Fetch a single comment by id. Images come back as file paths you can read ' +
			'directly: the screenshot of the element, plus any reference images the ' +
			'user attached.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'string' } },
			required: ['id'],
		},
	},
	{
		name: 'resolve_comment',
		description:
			'Mark a comment resolved after applying the change it asked for. The pin ' +
			'disappears from the page on the next sync.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'string' } },
			required: ['id'],
		},
	},
	{
		name: 'list_findings',
		description:
			'List the findings from the most recent run_audit on one origin — ' +
			'accessibility, layout and typography problems, each naming the DOM ' +
			'element, the React component that rendered it, and the source file and ' +
			'line to fix, the same way list_comments names a comment’s location. ' +
			'Reads the cached result rather than asking the browser again, so it costs ' +
			'nothing to call more than once. If no audit has run yet for that origin it ' +
			'says so plainly instead of reporting a clean page — call run_audit first.',
		inputSchema: {
			type: 'object',
			properties: {
				origin: {
					type: 'string',
					description: 'The page whose last audit to read, e.g. http://localhost:5173.',
				},
				kind: {
					type: 'string',
					enum: ['a11y', 'layout', 'typography'],
					description: 'Restrict to one kind of finding.',
				},
			},
			required: ['origin'],
		},
	},
	{
		name: 'run_audit',
		description:
			'Run the accessibility, layout and typography audit against the tab open ' +
			'on one origin, and return every finding it produces — missing alt text, ' +
			'low colour contrast, off-token spacing, hardcoded font sizes and the ' +
			'like — each with its DOM element, React component and source file and ' +
			'line. Takes a few seconds: it hands the check to the open tab and waits ' +
			'for it to run and answer. When no tab on that origin is open, says so by ' +
			'name rather than failing — that means someone has to open the page, not ' +
			'that the call should be retried.',
		inputSchema: {
			type: 'object',
			properties: {
				origin: {
					type: 'string',
					description:
						'The page to audit, e.g. http://localhost:5173. A tab on this exact ' +
						'origin must be open in the browser.',
				},
			},
			required: ['origin'],
		},
	},
	{
		name: 'inspect_element',
		description:
			'Read one element’s box model, typography and colour on the tab open on ' +
			'an origin, plus its React component and source file and line — the same ' +
			'reading a human gets by hovering the element in the browser, for an agent ' +
			'that has no screen to point at. Takes a CSS selector: one that matches ' +
			'nothing, or is not valid CSS, comes back as an explanation naming it, not ' +
			'a crash — but one that matches several elements silently reads the first, ' +
			'so make it specific enough to pick out exactly the element you mean. When ' +
			'no tab on that origin is open, says so by name.',
		inputSchema: {
			type: 'object',
			properties: {
				origin: {
					type: 'string',
					description:
						'The page the element is on, e.g. http://localhost:5173. A tab on ' +
						'this exact origin must be open in the browser.',
				},
				selector: {
					type: 'string',
					description: 'CSS selector matching the one element to inspect.',
				},
			},
			required: ['origin', 'selector'],
		},
	},
	{
		name: 'measure_gap',
		description:
			'Measure the gap between two elements on the tab open on an origin — its ' +
			'axis and distance in pixels to the second element — plus everything ' +
			'inspect_element reports for the first: box model, typography, colour, ' +
			'React component and source file and line. Takes two CSS selectors, the ' +
			'element to measure from and the one to measure the gap to, validated the ' +
			'same way inspect_element validates its own. When no tab on that origin is ' +
			'open, says so by name.',
		inputSchema: {
			type: 'object',
			properties: {
				origin: {
					type: 'string',
					description:
						'The page both elements are on, e.g. http://localhost:5173. A tab ' +
						'on this exact origin must be open in the browser.',
				},
				selector: {
					type: 'string',
					description: 'CSS selector for the element to measure from.',
				},
				to: {
					type: 'string',
					description: 'CSS selector for the element to measure the gap to.',
				},
			},
			required: ['origin', 'selector', 'to'],
		},
	},
];

const text = (value) => ({ content: [{ type: 'text', text: value }] });

/**
 * Renders the list an agent acts on.
 *
 * The id leads each entry because every other tool here takes one, and an agent
 * that has to guess which id belongs to which request will resolve the wrong
 * comment.
 */
export const renderList = (comments, status = 'open') => {
	// Named after what was actually asked for. "No open comments." in answer to a
	// query for the resolved ones reads as "that comment is gone", and an agent
	// repeats it to the user as fact.
	if (comments.length === 0) return status === 'any' ? 'No comments.' : `No ${status} comments.`;
	return comments
		.map((comment) => `${comment.id}\n${formatComment(comment)}\n  page — ${comment.url}`)
		.join('\n\n');
};

export const renderFindings = (findings) => {
	if (findings.length === 0) return 'No hay hallazgos.';
	return findings.map(formatFinding).join('\n\n');
};

/**
 * How long to give the browser to answer before concluding nobody is
 * listening. The overlay polls for requests every two seconds (`ACK_POLL_MS`
 * in packages/core/src/comments/transport.ts) on the same timer it already
 * uses for acks, so a request filed right after one poll fires has to survive
 * to the next one, plus however long the browser takes to run it, before this
 * counts as an answer nobody sent.
 */
const ANSWER_TIMEOUT_MS = 8000;

const missingOrigin = () => 'Falta el origin, por ejemplo http://localhost:5173.';

const noTabMessage = (origin) =>
	`Ninguna pestaña en ${origin} respondió. Abrí esa página en el navegador y volvé a intentarlo.`;

/**
 * The losing-daemon case: a second Claude Code session's bridge did not win
 * the port, so it has no queue to enqueue into — unlike the comment store,
 * which `remote-store.js` reaches over HTTP through the process that does
 * hold it. See `bin/cli.js` for why this stays a plain explanation rather
 * than a remote client of its own.
 */
const noQueueMessage = (origin) =>
	`Este bridge no tiene el canal del navegador para ${origin}: otra sesión de ` +
	'local-toolbar ya tiene el puerto abierto. Corré esta herramienta desde esa sesión.';

/**
 * Files a request with the browser and waits for its answer.
 *
 * Every way this can come back short — no queue to file into, no browser
 * replying, the browser replying with its own `{ error }` — surfaces the same
 * way, as `{ error }`, so a caller renders all three identically instead of
 * needing a special case for each.
 */
const askBrowser = async (queue, origin, kind, params) => {
	if (!queue) return { error: noQueueMessage(origin) };
	const { id } = queue.enqueue({ origin, kind, params });
	const result = await queue.await(id, ANSWER_TIMEOUT_MS);
	if (result === null) return { error: noTabMessage(origin) };
	return result;
};

/**
 * The last run_audit result, per origin, scoped to the store instance rather
 * than held at module scope.
 *
 * Findings are not persisted the way comments are — a fresh scan is what
 * "audit" means — but re-listing what the last one found should not cost
 * another round trip to the browser. Keying by the store instance (a WeakMap,
 * not a plain object keyed by origin) ties the cache's lifetime to the
 * process that owns it and, in tests, keeps one test's audit from leaking
 * into the next test's fresh store — origins like `http://localhost:5173`
 * repeat across nearly every test in this file.
 */
const auditCache = new WeakMap();

const cacheFindings = (store, origin, findings) => {
	if (!auditCache.has(store)) auditCache.set(store, new Map());
	auditCache.get(store).set(origin, findings);
};

const cachedFindings = (store, origin) => auditCache.get(store)?.get(origin);

export const callTool = async (store, name, args = {}, queue) => {
	switch (name) {
		case 'list_comments': {
			const status = args.status ?? 'open';
			const comments = await store.list({ origin: args.origin, url: args.url, status });
			return text(renderList(comments, status));
		}
		case 'get_comment': {
			const comment = await store.get(args.id);
			if (!comment) return text(`No comment with id ${args.id}.`);
			const parts = [
				comment.id,
				formatComment(comment),
				`  page — ${comment.url}`,
				`  status — ${comment.status}`,
			];

			// Paths rather than pixels: an agent reads the file when it needs it,
			// instead of carrying base64 in its context on every single call.
			if (comment.screenshotPath) parts.push(`  screenshot — ${comment.screenshotPath}`);
			for (const item of comment.attachments ?? []) {
				if (!item.path) continue;
				const name = item.name ? `${item.name} ` : '';
				parts.push(`  attachment — ${name}${item.path} (${item.width}×${item.height})`);
			}

			// Whatever never reached disk still has to reach the agent somehow.
			const inline = [
				...(comment.screenshot ? [{ data: comment.screenshot, mime: 'image/png' }] : []),
				...(comment.attachments ?? [])
					.filter((item) => !item.path && item.data)
					.map((item) => ({ data: item.data, mime: item.mime })),
			];
			if (inline.length === 0) return text(parts.join('\n'));

			return {
				content: [
					{ type: 'text', text: parts.join('\n') },
					...inline.map((entry) => ({
						type: 'image',
						// Derived, not assumed: this used to hardcode image/png, which
						// is a lie for the WebP an attachment is normalised to.
						data: entry.data.replace(/^data:[^;,]+;base64,/, ''),
						mimeType: entry.mime,
					})),
				],
			};
		}
		case 'resolve_comment': {
			const found = await store.setStatus(args.id, 'resolved');
			return text(found ? `Resolved ${args.id}.` : `No comment with id ${args.id}.`);
		}
		case 'list_findings': {
			if (typeof args.origin !== 'string' || !args.origin) return text(missingOrigin());
			const cached = cachedFindings(store, args.origin);
			if (cached === undefined) {
				return text(`Todavía no se corrió un run_audit para ${args.origin}. Corré run_audit primero.`);
			}
			const findings = args.kind ? cached.filter((finding) => finding.kind === args.kind) : cached;
			return text(renderFindings(findings));
		}
		case 'run_audit': {
			if (typeof args.origin !== 'string' || !args.origin) return text(missingOrigin());
			const result = await askBrowser(queue, args.origin, 'audit', {});
			if (result.error) return text(result.error);
			const findings = result.findings ?? [];
			cacheFindings(store, args.origin, findings);
			return text(renderFindings(findings));
		}
		case 'inspect_element': {
			if (typeof args.origin !== 'string' || !args.origin) return text(missingOrigin());
			const result = await askBrowser(queue, args.origin, 'inspect', { selector: args.selector });
			return text(result.error ?? result.measurement);
		}
		case 'measure_gap': {
			if (typeof args.origin !== 'string' || !args.origin) return text(missingOrigin());
			const result = await askBrowser(queue, args.origin, 'measure', {
				selector: args.selector,
				to: args.to,
			});
			return text(result.error ?? result.measurement);
		}
		default:
			throw new Error(`unknown tool: ${name}`);
	}
};

export const handleMessage = async (store, message, queue) => {
	const { id, method, params } = message ?? {};

	// Notifications carry no id and must not be answered at all — replying to one
	// puts an unexpected message on the wire and some clients drop the session.
	if (id === undefined || id === null) return null;

	try {
		switch (method) {
			case 'initialize':
				return {
					jsonrpc: '2.0',
					id,
					result: {
						protocolVersion: PROTOCOL_VERSION,
						capabilities: { tools: {} },
						serverInfo: { name: 'local-toolbar-bridge', version: '0.1.0' },
					},
				};
			case 'tools/list':
				return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
			case 'tools/call': {
				const result = await callTool(store, params?.name, params?.arguments ?? {}, queue);
				return { jsonrpc: '2.0', id, result };
			}
			case 'ping':
				return { jsonrpc: '2.0', id, result: {} };
			default:
				return {
					jsonrpc: '2.0',
					id,
					error: { code: -32601, message: `method not found: ${method}` },
				};
		}
	} catch (error) {
		return {
			jsonrpc: '2.0',
			id,
			error: { code: -32603, message: String(error?.message ?? error) },
		};
	}
};

/**
 * Reads newline-delimited JSON-RPC from stdin and answers on stdout.
 *
 * Nothing may be written to stdout that is not a response: stdout *is* the
 * transport, and a stray `console.log` corrupts the stream. Diagnostics go to
 * stderr.
 */
export const serveStdio = (store, input = process.stdin, output = process.stdout, queue) => {
	let buffer = '';
	input.setEncoding('utf8');
	input.on('data', (chunk) => {
		buffer += chunk;
		let newline = buffer.indexOf('\n');
		while (newline !== -1) {
			const line = buffer.slice(0, newline).trim();
			buffer = buffer.slice(newline + 1);
			newline = buffer.indexOf('\n');
			if (!line) continue;
			(async () => {
				let message;
				try {
					message = JSON.parse(line);
				} catch {
					process.stderr.write('[local-toolbar] ignored unparseable line\n');
					return;
				}
				const reply = await handleMessage(store, message, queue);
				if (reply) output.write(`${JSON.stringify(reply)}\n`);
			})();
		}
	});
};
