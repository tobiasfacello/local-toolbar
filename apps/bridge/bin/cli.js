#!/usr/bin/env node
import { createHttpServer, DEFAULT_PORT, HOST, probe } from '../src/http.js';
import { serveStdio } from '../src/mcp.js';
import { createRemoteStore } from '../src/remote-store.js';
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

if (state === 'free') {
	store = createStore();
	await store.load();
	// Only the port owner writes attachment files, so only it may delete them.
	const swept = await store.sweepAttachments();
	if (swept > 0) note(`swept ${swept} unreferenced attachment${swept === 1 ? '' : 's'}`);
	const server = createHttpServer(store);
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
}

if (wantsMcp) {
	serveStdio(store);
	note('MCP ready on stdio');
} else if (state !== 'free') {
	note('nothing to do: no port to hold and no MCP requested');
	process.exit(0);
}
