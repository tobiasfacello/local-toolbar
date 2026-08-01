import { DEFAULT_PORT, HOST } from './http.js';

/**
 * The same store interface, backed by the bridge that already holds the port.
 *
 * Two Claude Code sessions both start the bridge; only one can listen. The
 * loser used to fall back to reading the file directly, which looked fine and
 * was wrong: the process that owns the port keeps its state in memory, so a
 * resolution written straight to disk never reached it — and the browser, which
 * only ever talks to the owner, never learned the comment was done.
 *
 * One process owns the state. Everyone else is a client.
 */
export const createRemoteStore = (port = DEFAULT_PORT) => {
	const base = `http://${HOST}:${port}`;

	const query = async (path) => {
		const response = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(5000) });
		if (!response.ok) throw new Error(`bridge answered ${response.status}`);
		return response.json();
	};

	return {
		async load() {},

		async sync() {
			// Syncs come from the browser, which talks to the owner directly. A
			// client has nothing to contribute here.
			return { resolvedByAgent: [] };
		},

		async list({ origin, url, status = 'open' } = {}) {
			const search = new URLSearchParams({ status });
			if (origin) search.set('origin', origin);
			if (url) search.set('url', url);
			return (await query(`/comments?${search}`)).comments ?? [];
		},

		async get(id) {
			const all = await this.list({ status: 'any' });
			return all.find((comment) => comment.id === id) ?? null;
		},

		async setStatus(id, status) {
			if (status !== 'resolved') throw new Error('a client can only resolve');
			const response = await fetch(`${base}/comments/${encodeURIComponent(id)}/resolve`, {
				method: 'POST',
				signal: AbortSignal.timeout(5000),
			});
			return response.ok;
		},
	};
};
