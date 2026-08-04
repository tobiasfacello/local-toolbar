import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const EXTENSIONS = {
	'image/webp': 'webp',
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/gif': 'gif',
};

const decodeDataUrl = (value) => {
	const match = /^data:([^;,]+);base64,(.*)$/s.exec(value ?? '');
	return match ? { mime: match[1], bytes: Buffer.from(match[2], 'base64') } : null;
};

/**
 * Writes an image once, and answers with the path it lives at.
 *
 * Idempotent by existence check rather than by bookkeeping: the browser pushes
 * its whole open set on every mutation, so the same attachment arrives dozens of
 * times and must cost exactly one write.
 *
 * A failure is not fatal. The caller keeps the data URI, the agent still gets
 * the image inline, and the only thing lost is the cheaper path.
 */
const materialise = async (directory, name, value) => {
	const decoded = decodeDataUrl(value);
	if (!decoded) return null;

	const path = join(directory, name);
	try {
		await stat(path);
		return path;
	} catch {
		// Not written yet.
	}

	try {
		await mkdir(directory, { recursive: true });
		await writeFile(path, decoded.bytes);
		return path;
	} catch (error) {
		process.stderr.write(`[local-toolbar] could not write ${name}: ${error.message}\n`);
		return null;
	}
};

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
	const attachmentsDir = join(dirname(path), 'attachments');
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

	/**
	 * Trades a comment's image bytes for paths on disk.
	 *
	 * The browser is the source of truth and keeps its data URIs — it has to
	 * render them with no daemon running. This file is only the agent's view, and
	 * an agent works better with a path it can read on demand than with base64 it
	 * has to carry in context on every call. It also keeps comments.json from
	 * growing by megabytes, which matters because it is rewritten on every sync.
	 *
	 * Anything that fails to write keeps its data URI, so an image is never lost
	 * merely because the disk said no.
	 */
	const toDisk = async (comment) => {
		const next = { ...comment };

		const shot = await materialise(
			attachmentsDir,
			`${comment.id}-screenshot.png`,
			comment.screenshot,
		);
		if (shot) {
			next.screenshotPath = shot;
			delete next.screenshot;
		}

		next.attachments = await Promise.all(
			(comment.attachments ?? []).map(async (item) => {
				const extension = EXTENSIONS[item.mime] ?? 'bin';
				const written = await materialise(attachmentsDir, `${item.id}.${extension}`, item.data);
				if (!written) return item;
				const { data: _dropped, ...rest } = item;
				return { ...rest, path: written };
			}),
		);

		return next;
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
			const written = await Promise.all(comments.map(toDisk));
			byOrigin.set(origin, new Map(written.map((comment) => [comment.id, comment])));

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

		/**
		 * Deletes attachment files no comment refers to any more.
		 *
		 * Run once at startup rather than on every sync. Resolving a comment
		 * releases its images on the browser side, so a sweep on every sync would
		 * delete the screenshot moments after the agent resolved the comment —
		 * exactly while it is still verifying the change it just made. Between
		 * runs the directory grows by tens of megabytes at worst, which on disk is
		 * nothing.
		 */
		async sweepAttachments() {
			await load();

			const wanted = new Set();
			for (const set of byOrigin.values()) {
				for (const comment of set.values()) {
					if (comment.screenshotPath) wanted.add(basename(comment.screenshotPath));
					for (const item of comment.attachments ?? []) {
						if (item.path) wanted.add(basename(item.path));
					}
				}
			}

			let names;
			try {
				names = await readdir(attachmentsDir);
			} catch {
				return 0;
			}

			let removed = 0;
			for (const name of names) {
				if (wanted.has(name)) continue;
				try {
					await unlink(join(attachmentsDir, name));
					removed += 1;
				} catch {
					// Gone already, or not ours to delete. Either way, not an error.
				}
			}
			return removed;
		},

		async clear() {
			byOrigin = new Map();
			acked = new Set();
			loaded = true;
			await persist();
		},
	};
};
