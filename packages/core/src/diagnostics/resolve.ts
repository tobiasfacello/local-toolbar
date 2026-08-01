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
	let cursor = 0;

	const worker = async (): Promise<void> => {
		while (cursor < pending.length) {
			const finding = pending[cursor++];
			if (!finding?.element) continue;
			try {
				onResolved(finding.id, await resolveOne(finding.element));
			} catch {
				// A finding that cannot be resolved still has its preview. Losing the
				// source is a degradation, not a reason to abandon the batch.
				onResolved(finding.id, null);
			}
		}
	};

	await Promise.all(
		Array.from({ length: Math.min(MAX_IN_FLIGHT, pending.length) }, worker),
	);
};
