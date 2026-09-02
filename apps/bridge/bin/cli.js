#!/usr/bin/env node
import { createHttpServer, DEFAULT_PORT, HOST, probe } from '../src/http.js';
import { serveStdio } from '../src/mcp.js';
import { createRemoteStore } from '../src/remote-store.js';
import { createRequestQueue } from '../src/requests.js';
import { createStore } from '../src/store.js';

const args = process.argv.slice(2);
const wantsMcp = args.includes('mcp');
const portArgument = args.find((value) => value.startsWith('--port='));
const port = portArgument ? Number(portArgument.slice('--port='.length)) : DEFAULT_PORT;

const note = (message) => process.stderr.write(`[local-toolbar] ${message}\n`);

/**
 * Two agents may both start the bridge; only one can hold the port.
 *
 * The loser does not fail — it still speaks MCP, as a client of the winner.
 * What it must not do is read and write the file behind the owner's back: the
 * owner keeps its state in memory, so a resolution written straight to disk
 * would never reach the browser, which only ever talks to the owner.
 *
 * A foreign listener is a hard stop rather than a warning, because pushing
 * comments into a stranger's server would send page content somewhere unknown.
 */
const state = await probe(port);

if (state === 'foreign') {
	note(`port ${port} is held by something that is not the bridge. Refusing to start.`);
	process.exit(1);
}

let store;
// Only set for the port owner. The MCP tools that ask the browser something
// (run_audit, inspect_element, measure_gap) get this passed straight through
// to callTool; a losing process leaves it undefined and those tools explain
// why rather than throwing — see the comment below on why there is no remote
// client for it the way there is for `store`.
let queue;

if (state === 'free') {
	store = createStore();
	await store.load();
	// Only the port owner writes attachment files, so only it may delete them.
	const swept = await store.sweepAttachments();
	if (swept > 0) note(`swept ${swept} unreferenced attachment${swept === 1 ? '' : 's'}`);
	// One instance, shared with the MCP tools below: the HTTP routes and
	// run_audit/inspect_element/measure_gap have to be waiting on the same
	// queue, or a request an agent files is never the one a browser's poll
	// claims — createHttpServer would otherwise build its own by default.
	queue = createRequestQueue();
	const server = createHttpServer(store, queue);
	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, HOST, resolve);
	});
	note(`listening on http://${HOST}:${port}`);
	const close = () => server.close(() => process.exit(0));
	process.on('SIGINT', close);
	process.on('SIGTERM', close);
} else {
	store = createRemoteStore(port);
	note(`another bridge holds ${port}; running as its client`);
	// Unlike the comment store, the queue has no remote client here: `await`
	// blocks a promise held in the owner's memory, not a route a second
	// process could poll, and building one would mean a new blocking HTTP
	// endpoint this task's scope does not cover. `queue` stays undefined, and
	// the three tools that need it say so in plain language instead of
	// throwing — see `noQueueMessage` in mcp.js.
}

if (wantsMcp) {
	serveStdio(store, process.stdin, process.stdout, queue);
	note('MCP ready on stdio');
} else if (state !== 'free') {
	note('nothing to do: no port to hold and no MCP requested');
	process.exit(0);
}
