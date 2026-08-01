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

export const createAgentTransport = (onAck: AckHandler = () => {}) => {
	let reachable = false;

	const applyAck = (reply: SyncReply | null): void => {
		const ids = reply?.resolvedByAgent ?? [];
		if (ids.length > 0) onAck(ids);
	};

	const push = async (comments: Comment[]): Promise<void> => {
		const payload = { origin: location.origin, comments };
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
