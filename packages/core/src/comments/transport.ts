import { requestViaBridge } from '../bridge.js';
import type { Comment, CommentRect } from './types.js';

const SYNC = 'local-toolbar:agent-sync';
const CAPTURE = 'local-toolbar:capture';

/** Where the agent daemon listens. Loopback only: nothing here should be remote. */
export const DAEMON_ORIGIN = 'http://127.0.0.1:7331';

/**
 * Mirrors the open set to the local agent daemon.
 *
 * Deliberately silent on failure. The daemon is optional — there may be no
 * agent running, and comments still have to work — so a failed push is a normal
 * state, not an error worth interrupting anyone over. Storage already holds the
 * truth, and the next mutation or reload re-sends the whole set.
 *
 * The full open set goes every time rather than a delta, for the same reason:
 * any single message can be the first one a freshly started daemon receives,
 * and a delta against a state it never had would leave it permanently wrong.
 */
interface SyncReply {
	resolvedByAgent?: string[];
}

/**
 * Called with the ids the agent resolved on its side.
 *
 * This is what closes the loop. The browser stays the source of truth — pins
 * have to survive with no agent running — so an agent that marked a comment
 * done has no way to say so except in the answer to a sync. Without applying
 * it, the next push would resurrect the comment it just finished.
 */
export type AckHandler = (ids: string[]) => void;

/**
 * Below the daemon's 8 MB body limit, with room for the JSON around the images.
 *
 * See `apps/bridge/src/http.js` — a body past that ceiling is refused whole. The
 * push carries the entire open set on every mutation, so one comment too many
 * would cost the agent every comment, not one image.
 */
export const MAX_SYNC_BYTES = 7 * 1024 * 1024;

const weigh = (comments: Comment[]): number =>
	comments.reduce(
		(total, comment) =>
			total +
			(comment.screenshot?.length ?? 0) +
			comment.attachments.reduce((sum, item) => sum + item.data.length, 0),
		0,
	);

const stripImages = (comment: Comment): Comment => ({
	...comment,
	screenshot: null,
	attachments: [],
});

/**
 * Sheds image bytes, oldest first, until the payload fits.
 *
 * The comments themselves always travel. An attachment that crossed once is
 * already a file on the daemon's disk and stays there, so shedding it usually
 * costs nothing; the case where it genuinely costs something — a daemon starting
 * cold behind a backlog this large — still beats the agent seeing no comments at
 * all. The newest comment keeps its images longest because it is the one the
 * user is looking at.
 */
export const trimForSync = (comments: Comment[]): Comment[] => {
	let next = comments;
	if (weigh(next) <= MAX_SYNC_BYTES) return next;

	const oldestFirst = [...comments].sort((a, b) => a.createdAt - b.createdAt);
	for (const comment of oldestFirst) {
		next = next.map((entry) => (entry.id === comment.id ? stripImages(entry) : entry));
		if (weigh(next) <= MAX_SYNC_BYTES) break;
	}
	return next;
};

export const createAgentTransport = (onAck: AckHandler = () => {}) => {
	let reachable = false;

	const applyAck = (reply: SyncReply | null): void => {
		const ids = reply?.resolvedByAgent ?? [];
		if (ids.length > 0) onAck(ids);
	};

	const push = async (comments: Comment[]): Promise<void> => {
		const payload = { origin: location.origin, comments: trimForSync(comments) };
		try {
			applyAck(await requestViaBridge<SyncReply>(SYNC, payload));
			reachable = true;
			return;
		} catch {
			// No extension relaying for this page. On the npm path the page and the
			// daemon are both on localhost, so a direct request works.
		}
		try {
			const response = await fetch(`${DAEMON_ORIGIN}/comments`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(payload),
			});
			reachable = response.ok;
			if (response.ok) applyAck((await response.json()) as SyncReply);
		} catch {
			reachable = false;
		}
	};

	return {
		sync: (comments: Comment[]): void => void push(comments),
		/** Whether the last push landed. Surfaced so the UI can say "no agent listening". */
		reachable: (): boolean => reachable,
	};
};

/**
 * Captures the element as an image, when the channel allows it.
 *
 * Only the extension can: `chrome.tabs.captureVisibleTab` returns what the
 * compositor drew. `html2canvas` and friends re-implement layout and fail on
 * exactly what makes a site distinctive — gradients, `backdrop-filter`, web
 * fonts — so a wrong screenshot would be worse than none. On the npm path this
 * returns null and the comment carries its `file:line` instead, which is the
 * part an agent needs to act.
 */
export const captureElement = async (rect: CommentRect): Promise<string | null> => {
	try {
		return await requestViaBridge<string>(CAPTURE, {
			rect,
			scrollX: window.scrollX,
			scrollY: window.scrollY,
			ratio: window.devicePixelRatio || 1,
		});
	} catch {
		return null;
	}
};
