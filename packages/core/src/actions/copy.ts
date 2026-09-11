import type { Finding } from '../diagnostics/types.js';
import { formatContexts, formatFindings, formatGuide, type LocationParts } from '../engine/format.js';
import type { ResolvedContext } from '../engine/types.js';
import type { Guide } from '../measure/guides.js';

/**
 * What a copy actually achieved.
 *
 * `empty` is neither a success nor a failure: there was nothing to put on the
 * clipboard, which is a different thing to tell the user than "the clipboard
 * refused it". Collapsed into `manual`, the two were indistinguishable to a
 * caller — and the one caller that checked announced nothing for either, so
 * copying a guide nothing aligns with was a silent no-op.
 */
export type CopyOutcome = 'clipboard' | 'exec-command' | 'manual' | 'empty';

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
 * Copies text, degrading through progressively worse strategies.
 *
 * navigator.clipboard requires a secure context and permission, neither of
 * which holds on a LAN dev server over plain http. The user pressed a key and
 * expects something to happen, so silent failure is never acceptable: a
 * "manual" outcome tells the caller to say the clipboard refused, and the text
 * goes to the console from here rather than from each caller, because this is
 * the only place that still has it.
 *
 * Exported because the colour picker needs the same cascade for a plain string
 * and had its own bare `navigator.clipboard.writeText` instead, announcing
 * success unconditionally — so on that same LAN dev server the toast said the
 * colour was copied and nothing was.
 */
export const copyText = async (text: string): Promise<CopyOutcome> => {
	try {
		await navigator.clipboard.writeText(text);
		return 'clipboard';
	} catch {
		if (copyViaExecCommand(text)) return 'exec-command';
		console.info(`[local-toolbar] ${text}`);
		return 'manual';
	}
};

export const copyContexts = async (
	contexts: ResolvedContext[],
): Promise<CopyOutcome> => {
	if (contexts.length === 0) return 'empty';
	return copyText(formatContexts(contexts));
};

export const copyFindings = async (findings: Finding[]): Promise<CopyOutcome> => {
	if (findings.length === 0) return 'empty';
	return copyText(formatFindings(findings));
};

export const copyGuide = async (
	guide: Guide,
	along: Array<{ location: LocationParts; offBy: number }>,
): Promise<CopyOutcome> => {
	if (along.length === 0) return 'empty';
	return copyText(formatGuide(guide, along));
};
