import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const defaultStorePath = () =>
	process.env.LOCAL_TOOLBAR_HOME
		? join(process.env.LOCAL_TOOLBAR_HOME, 'comments.json')
		: join(homedir(), '.local-toolbar', 'comments.json');

/**
 * Comments the browser has pushed, grouped by origin.
 *
 * The browser owns the truth — pins have to survive a reload with no agent
 * running, so they live in extension storage. This file is the agent's view of
 * that state: whatever the last sync said, which is why a sync replaces an
 * origin's set wholesale rather than merging into it. A merge would resurrect
 * comments the user deleted while nothing was listening.
 */
export const createStore = (path = defaultStorePath()) => {
	/** @type {Map<string, Map<string, object>>} */
	let byOrigin = new Map();
	/**
	 * Ids the agent resolved, which a sync must not erase.
	 *
	 * Everything else here is a mirror of the browser's state, so a sync
	 * replaces it. These are the one thing that originates on this side, and
	 * they are how a resolution travels back: the browser reads them off the
	 * sync response and applies them locally. Without this the agent could mark
	 * a comment done and the next sync would raise it from the dead.
	 */
	let acked = new Set();
	let loaded = false;
	/** @type {Promise<void>} */
	let writing = Promise.resolve();

	const load = async () => {
		if (loaded) return;
		loaded = true;
		try {
			const raw = await readFile(path, 'utf8');
			const parsed = JSON.parse(raw);
			for (const [origin, comments] of Object.entries(parsed?.origins ?? parsed ?? {})) {
				if (!Array.isArray(comments)) continue;
				byOrigin.set(origin, new Map(comments.map((comment) => [comment.id, comment])));
			}
			if (Array.isArray(parsed?.acked)) acked = new Set(parsed.acked);
		} catch {
			// No file yet, or one this version cannot read. Either way the agent
			// starts empty and the next sync from the browser refills it.
		}
	};

	/**
	 * Writes through a temporary file.
	 *
	 * A crash midway through a plain overwrite leaves a truncated JSON file, and
	 * the next start would silently read zero comments. Renaming is atomic on
	 * every platform this runs on, so the file is either the old set or the new
	 * one.
	 */
	const flush = async () => {
		const origins = {};
		for (const [origin, comments] of byOrigin) origins[origin] = [...comments.values()];
		const payload = { origins, acked: [...acked] };
		const temp = `${path}.${process.pid}.tmp`;
		await mkdir(dirname(path), { recursive: true });
		await writeFile(temp, JSON.stringify(payload, null, 2), 'utf8');
		await rename(temp, path);
	};

	const persist = () => {
		writing = writing.then(flush, flush);
		return writing;
	};

	return {
		load,

		/**
		 * Replaces everything known about one origin, and reports back what the
		 * agent resolved since the browser last asked.
		 *
		 * The browser applies those ids locally, which is what closes the loop:
		 * it stays the source of truth, and an agent-side resolution still reaches
		 * the pin on the page. Ids drop out of the acked set once the browser has
		 * stopped sending them, so it cannot grow without bound.
		 */
		async sync(origin, comments) {
			await load();
			byOrigin.set(origin, new Map(comments.map((comment) => [comment.id, comment])));

			const incoming = new Set(comments.map((comment) => comment.id));
			const answered = [...acked].filter((id) => incoming.has(id));
			for (const id of acked) if (!incoming.has(id)) acked.delete(id);

			await persist();
			return { resolvedByAgent: answered };
		},

		async list({ origin, url, status = 'open' } = {}) {
			await load();
			const sets = origin ? [byOrigin.get(origin) ?? new Map()] : [...byOrigin.values()];
			const all = sets.flatMap((set) => [...set.values()]);
			return all
				.filter((comment) => (status === 'any' ? true : comment.status === status))
				// An agent that resolved a comment must not be handed it again on the
				// next call, or it will keep re-doing work it has already done.
				.filter((comment) => (status === 'any' ? true : !acked.has(comment.id)))
				.filter((comment) => (url ? comment.url === url : true))
				.sort((a, b) => a.createdAt - b.createdAt);
		},

		async get(id) {
			await load();
			for (const set of byOrigin.values()) {
				const found = set.get(id);
				if (found) return found;
			}
			return null;
		},

		async setStatus(id, status) {
			await load();
			for (const set of byOrigin.values()) {
				const found = set.get(id);
				if (!found) continue;
				set.set(id, { ...found, status, updatedAt: Date.now() });
				if (status === 'resolved') acked.add(id);
				await persist();
				return true;
			}
			return false;
		},

		/** Ids the agent has resolved and the browser has not yet applied. */
		pendingAcks() {
			return [...acked];
		},

		async clear() {
			byOrigin = new Map();
			acked = new Set();
			loaded = true;
			await persist();
		},
	};
};
