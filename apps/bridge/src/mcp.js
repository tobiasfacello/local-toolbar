import { formatComment } from './format.js';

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

export const callTool = async (store, name, args = {}) => {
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
		default:
			throw new Error(`unknown tool: ${name}`);
	}
};

export const handleMessage = async (store, message) => {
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
				const result = await callTool(store, params?.name, params?.arguments ?? {});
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
export const serveStdio = (store, input = process.stdin, output = process.stdout) => {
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
				const reply = await handleMessage(store, message);
				if (reply) output.write(`${JSON.stringify(reply)}\n`);
			})();
		}
	});
};
