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

/**
 * The finding kinds `run_audit` ever produces — mirrors `AUDIT_KINDS` in
 * packages/core/src/bootstrap.ts. One constant behind both the schema's
 * `enum` and `list_findings`' own validation of it, so a model that misspells
 * one gets told by name rather than silently seeing an empty list — the two
 * uses cannot drift apart into two different sets of valid values.
 */
const FINDING_KINDS = ['a11y', 'layout', 'typography'];

/**
 * The optional argument that picks one document out of an origin.
 *
 * One object behind all three tools that ask the browser something: an origin is
 * not a document, and every visible tab on an origin raced to claim, so an origin
 * with `/` and `/checkout` both open answered from whichever tab's poll fired
 * first. Every answer now names the document that produced it whether or not this
 * was passed; this is how an agent asks for the one it means.
 */
const TARGET_URL = {
	type: 'string',
	description:
		'Optional: the one page to ask, e.g. http://localhost:5173/checkout, when ' +
		'several tabs are open on the origin. Matched on path, ignoring query and ' +
		'fragment. Without it, any tab on the origin may answer — and the answer ' +
		'says which one did.',
};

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
			'says so plainly instead of reporting a clean page — call run_audit first. ' +
			'The answer names the page the cached run measured: one origin holds one ' +
			'cached run, so auditing a second route on it replaces the first.',
		inputSchema: {
			type: 'object',
			properties: {
				origin: {
					type: 'string',
					description: 'The page whose last audit to read, e.g. http://localhost:5173.',
				},
				kind: {
					type: 'string',
					enum: FINDING_KINDS,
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
			'line. Takes a few seconds, more on a large page. Two distinct short ' +
			'answers are possible, and only one of them means retry: no tab on that ' +
			'origin open says so by name — the page needs opening, retrying changes ' +
			'nothing — while a tab that already claimed the request but has not ' +
			'finished says so separately, and that one does mean wait a moment and ' +
			'call again. The answer names the page it audited, and `url` asks one ' +
			'particular page when several tabs are open on the origin.',
		inputSchema: {
			type: 'object',
			properties: {
				origin: {
					type: 'string',
					description:
						'The page to audit, e.g. http://localhost:5173. A tab on this exact ' +
						'origin must be open in the browser.',
				},
				url: TARGET_URL,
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
			'so make it specific enough to pick out exactly the element you mean. No ' +
			'tab on that origin open says so by name — open the page, retrying will ' +
			'not help — and a tab that claimed the request but has not answered yet ' +
			'says so separately, which does mean wait a moment and call again. The ' +
			'answer names the page it read, and `url` asks one particular page when ' +
			'several tabs are open on the origin.',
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
				url: TARGET_URL,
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
			'same way inspect_element validates its own — including the same two ' +
			'distinct short answers when no tab is open versus one that has claimed ' +
			'the request but not finished yet, the page named on the answer, and the ' +
			'same optional `url` for picking one of several tabs on the origin.',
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
				url: TARGET_URL,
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
 * How long to give the browser to answer before giving up and reporting
 * something to the agent, one way or the other.
 *
 * The overlay polls for requests every two seconds (`ACK_POLL_MS` in
 * packages/core/src/comments/transport.ts), so a request filed right after one
 * poll fires already spends up to ~2s just waiting to be claimed — before
 * `run_audit`'s real work even starts: axe, layout, typography and fiber-tree
 * resolution, all inside the same poll cycle. 8s left that real work as little
 * as ~6s to finish on a non-trivial page, on a codebase this project's own
 * findings target.
 *
 * Now that `queue.await`'s timeout distinguishes "claimed and still working"
 * from "nobody home" (see `requests.js`), a run that overshoots no longer
 * produces a wrong answer, only an honest "still working, ask again" — so the
 * only remaining cost of raising this is one extra tool-call round trip for a
 * slow audit, against the cost of cutting a real scan off mid-flight, which
 * throws its work away entirely (the eventual `settleRequest` lands on a
 * request this queue has already deleted and gets a 404 nobody can recover).
 * 15s trades a marginally later worst-case answer for that scan finishing
 * inside its own budget far more often.
 */
const ANSWER_TIMEOUT_MS = 15000;

const missingOrigin = () => 'Falta el origin, por ejemplo http://localhost:5173.';

/**
 * Named after the argument the schema declares, because the cost of not saying so
 * was measured: only `origin` was validated, so a call with no `selector` went to
 * the browser, which answered `Falta el selector.` — after the agent had waited
 * out the whole 15s budget for a round trip that could never work, and with
 * `run_audit`'s "no tab open" as the likelier reading of the delay.
 */
const missingSelector = (field) =>
	`Falta ${field}: un selector CSS que apunte al elemento, por ejemplo "#total".`;

/**
 * The browser settled, but with neither a measurement nor a reason.
 *
 * `result.error ?? result.measurement` used to be the whole answer, and an
 * answer carrying neither rendered the literal string "undefined" into the tool's
 * output — a tool telling an agent "undefined" is worse than a tool telling it
 * something went wrong, because the first reads like a value.
 */
const unreadableAnswer = (origin) =>
	`La pestaña en ${origin} contestó sin medición y sin motivo. Volvé a intentarlo; ` +
	'si sigue igual, revisá la consola de esa pestaña.';

// Named after what was actually sent, not a generic "invalid argument": a
// model that misspells one of three exact strings needs to see its own typo
// and the valid set side by side, not go re-read the tool's schema to find
// out which of the three it meant.
const unknownKindMessage = (kind) =>
	`kind desconocido: "${kind}". Usá uno de: ${FINDING_KINDS.join(', ')}.`;

const noTabMessage = (target) =>
	`Ninguna pestaña en ${target} respondió. Abrí esa página en el navegador y volvé a intentarlo.`;

/**
 * Refuses a target that no tab on the named origin could ever be.
 *
 * Otherwise the request sits in the queue until the whole budget runs out and
 * reports "no tab answered" — true, and useless: no tab ever could, and the reason
 * was visible before anything was filed.
 */
const mismatchedTarget = (origin, url) =>
	`El url ${url} no está en ${origin}. Pasá un url de ese mismo origin, o dejalo afuera.`;

/**
 * The document that answered, on every answer.
 *
 * An origin is not a document: with `/` and `/checkout` both open, whichever tab's
 * poll fired first answered, and nothing in the answer said which. Saying so turns
 * a silently wrong answer into one the agent can check — which is the standard this
 * project holds — and it rides on the refusals too, since which document could not
 * find the selector is the whole question there. Absent for the daemon's own short
 * answers: no tab produced those, so there is no document to name.
 */
const fromPage = (result, body) => (result.page ? `page — ${result.page}\n${body}` : body);

/**
 * Whether a target url could belong to the origin the same call named.
 *
 * Both are the agent's own arguments and nothing downstream reconciles them, so a
 * pair that cannot both be true has to be refused here rather than queued.
 */
const targetsOrigin = (origin, url) => {
	try {
		return new URL(url).origin === new URL(origin).origin;
	} catch {
		return false;
	}
};

/**
 * The other way a timeout can happen: a tab did claim the request — it is
 * doing real work, not absent — and simply hasn't answered inside the budget.
 * Telling an agent to open the page here would be false: someone already has
 * it open. `askBrowser` is the only caller, and only reaches for this once
 * `queue.await` has reported `claimed: true` on its own timeout.
 */
const stillWorkingMessage = (origin) =>
	`La pestaña en ${origin} ya tomó esta solicitud y todavía la está procesando. Esperá un momento y volvé a preguntar.`;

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
const askBrowser = async (queue, origin, kind, params, url) => {
	if (!queue) return { error: noQueueMessage(origin) };
	const { id } = queue.enqueue({ origin, url, kind, params });
	const result = await queue.await(id, ANSWER_TIMEOUT_MS);
	// Named after what was actually asked for: told to open `${origin}` when it was
	// one route that nobody had open, an agent opens the wrong page.
	if (result === null) return { error: noTabMessage(url ?? origin) };
	// A real settled answer never carries `timedOut` — only `queue.await`'s own
	// timeout branch does, and only once a browser had already claimed the
	// request. Two distinct falsehoods this used to collapse into one.
	if (result.timedOut) return { error: stillWorkingMessage(origin) };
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

const cacheFindings = (store, origin, findings, page) => {
	if (!auditCache.has(store)) auditCache.set(store, new Map());
	// `page` rather than only the origin the cache is keyed by: two documents on one
	// origin overwrite each other here, and a reader has to be able to see which one
	// the findings it is being handed actually came from.
	auditCache.get(store).set(origin, { findings, page, stale: false });
};

/**
 * Marks what the cache holds as no longer describing the page.
 *
 * A `run_audit` that overran `ANSWER_TIMEOUT_MS` used to leave the previous run's
 * findings untouched, and `list_findings` then served them under a description
 * promising the most recent run — pre-edit findings handed back as current, which
 * is worse than an empty cache. They are still the best information there is, so
 * they stay; what changes is that the answer says so.
 */
const markStale = (store, origin) => {
	const entry = auditCache.get(store)?.get(origin);
	if (entry) entry.stale = true;
};

const cachedFindings = (store, origin) => auditCache.get(store)?.get(origin);

const staleMessage = (origin) =>
	`Ojo: el último run_audit para ${origin} no llegó a terminar, así que esto es lo ` +
	'que encontró la corrida anterior y puede no reflejar la página como está ahora. ' +
	'Corré run_audit de nuevo.';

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
			if (args.kind !== undefined && !FINDING_KINDS.includes(args.kind)) {
				return text(unknownKindMessage(args.kind));
			}
			const cached = cachedFindings(store, args.origin);
			if (cached === undefined) {
				return text(`Todavía no se corrió un run_audit para ${args.origin}. Corré run_audit primero.`);
			}
			const findings = args.kind
				? cached.findings.filter((finding) => finding.kind === args.kind)
				: cached.findings;
			const rendered = fromPage(cached, renderFindings(findings));
			return text(cached.stale ? `${staleMessage(args.origin)}\n${rendered}` : rendered);
		}
		case 'run_audit': {
			if (typeof args.origin !== 'string' || !args.origin) return text(missingOrigin());
			if (args.url !== undefined && !targetsOrigin(args.origin, args.url)) {
				return text(mismatchedTarget(args.origin, args.url));
			}
			const result = await askBrowser(queue, args.origin, 'audit', {}, args.url);
			if (result.error) {
				// Nothing completed, so whatever the cache holds is from before whatever
				// the agent has done since. See `markStale`.
				markStale(store, args.origin);
				return text(result.error);
			}
			const findings = result.findings ?? [];
			cacheFindings(store, args.origin, findings, result.page);
			return text(fromPage(result, renderFindings(findings)));
		}
		case 'inspect_element': {
			if (typeof args.origin !== 'string' || !args.origin) return text(missingOrigin());
			if (typeof args.selector !== 'string' || !args.selector) {
				return text(missingSelector('selector'));
			}
			if (args.url !== undefined && !targetsOrigin(args.origin, args.url)) {
				return text(mismatchedTarget(args.origin, args.url));
			}
			const result = await askBrowser(
				queue,
				args.origin,
				'inspect',
				{ selector: args.selector },
				args.url,
			);
			return text(
				fromPage(result, result.error ?? result.measurement ?? unreadableAnswer(args.origin)),
			);
		}
		case 'measure_gap': {
			if (typeof args.origin !== 'string' || !args.origin) return text(missingOrigin());
			if (typeof args.selector !== 'string' || !args.selector) {
				return text(missingSelector('selector'));
			}
			if (typeof args.to !== 'string' || !args.to) return text(missingSelector('to'));
			if (args.url !== undefined && !targetsOrigin(args.origin, args.url)) {
				return text(mismatchedTarget(args.origin, args.url));
			}
			const result = await askBrowser(
				queue,
				args.origin,
				'measure',
				{ selector: args.selector, to: args.to },
				args.url,
			);
			return text(
				fromPage(result, result.error ?? result.measurement ?? unreadableAnswer(args.origin)),
			);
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
