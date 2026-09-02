import type { Finding } from '../diagnostics/types.js';
import { formatContexts, formatFindings, formatGuide, type LocationParts } from '../engine/format.js';
import type { ResolvedContext } from '../engine/types.js';
import type { Guide } from '../measure/guides.js';

export type CopyOutcome = 'clipboard' | 'exec-command' | 'manual';

const copyViaExecCommand = (text: string): boolean => {
	const textarea = document.createElement('textarea');
	textarea.value = text;
	textarea.setAttribute('readonly', '');
	textarea.style.position = 'fixed';
	textarea.style.opacity = '0';
	document.body.append(textarea);
	textarea.select();
	try {
		return document.execCommand('copy');
	} catch {
		return false;
	} finally {
		textarea.remove();
	}
};

/**
 * Copies the selection, degrading through progressively worse strategies.
 *
 * navigator.clipboard requires a secure context and permission, neither of
 * which holds on a LAN dev server over plain http. The user pressed a key and
 * expects something to happen, so silent failure is never acceptable: a
 * "manual" outcome tells the caller to surface the text for hand-copying.
 */
const write = async (text: string): Promise<CopyOutcome> => {
	try {
		await navigator.clipboard.writeText(text);
		return 'clipboard';
	} catch {
		return copyViaExecCommand(text) ? 'exec-command' : 'manual';
	}
};

export const copyContexts = async (
	contexts: ResolvedContext[],
): Promise<CopyOutcome> => {
	if (contexts.length === 0) return 'manual';
	return write(formatContexts(contexts));
};

export const copyFindings = async (findings: Finding[]): Promise<CopyOutcome> => {
	if (findings.length === 0) return 'manual';
	return write(formatFindings(findings));
};

export const copyGuide = async (
	guide: Guide,
	along: Array<{ location: LocationParts; offBy: number }>,
): Promise<CopyOutcome> => {
	if (along.length === 0) return 'manual';
	return write(formatGuide(guide, along));
};
