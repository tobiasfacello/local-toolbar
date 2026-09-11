import type { ResolvedContext } from '../engine/types.js';
import type { Finding } from './types.js';

/**
 * Browsers cap concurrent connections per host at around six. Source map
 * symbolication is network-bound, so asking for more than that just queues
 * requests the browser was not going to send anyway.
 */
const MAX_IN_FLIGHT = 6;

export type ResolveOne = (element: Element) => Promise<ResolvedContext | null>;

/**
 * Runs `task` over every item, at most `MAX_IN_FLIGHT` at once, answers in input
 * order.
 *
 * Exported rather than kept private to `resolveFindings`, because the guide
 * report needs the same cap for the same reason — it resolves one source
 * location per element near the line — and a second worker pool with a cap of
 * its own would be a second answer to a question the browser already settled.
 */
export const mapInFlight = async <T, R>(
	items: T[],
	task: (item: T) => Promise<R>,
): Promise<R[]> => {
	const results = new Array<R>(items.length);
	let cursor = 0;

	const worker = async (): Promise<void> => {
		while (cursor < items.length) {
			const index = cursor++;
			results[index] = await task(items[index]);
		}
	};

	await Promise.all(Array.from({ length: Math.min(MAX_IN_FLIGHT, items.length) }, worker));
	return results;
};

/**
 * Resolves a batch of findings, at most `MAX_IN_FLIGHT` at a time.
 *
 * Copying fifty accessibility issues would otherwise open fifty source map
 * requests at once. Findings whose element is gone, or whose resolution fails,
 * keep their captured preview rather than dropping out of the batch.
 */
export const resolveFindings = async (
	findings: Finding[],
	resolveOne: ResolveOne,
	onResolved: (id: string, context: ResolvedContext | null) => void,
): Promise<void> => {
	const pending = findings.filter((finding) => finding.context === null && finding.element);

	await mapInFlight(pending, async (finding) => {
		if (!finding.element) return;
		try {
			onResolved(finding.id, await resolveOne(finding.element));
		} catch {
			// A finding that cannot be resolved still has its preview. Losing the
			// source is a degradation, not a reason to abandon the batch.
			onResolved(finding.id, null);
		}
	});
};
