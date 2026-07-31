import { normalizeFilePath } from '../engine/paths.js';
import type { SourceLocation } from '../engine/types.js';

export interface OpenDeps {
	fetchFn: (url: string) => Promise<{ ok: boolean }>;
	openUrl: (url: string) => void;
}

export type OpenOutcome = 'dev-server' | 'protocol' | 'failed';

const toTarget = (source: SourceLocation): string => {
	const path = normalizeFilePath(source.fileName);
	const line = source.lineNumber === undefined ? '' : `:${source.lineNumber}`;
	const column =
		source.lineNumber !== undefined && source.columnNumber !== undefined
			? `:${source.columnNumber}`
			: '';
	return `${path}${line}${column}`;
};

/**
 * Opens a source location in the user's editor.
 *
 * Vite and Next both expose /__open-in-editor, which respects the editor the
 * user configured and needs no OS-level protocol handler. The vscode:// scheme
 * is the fallback: it works without a dev server but hard-codes the editor.
 */
export const openInEditor = async (
	source: SourceLocation,
	deps: OpenDeps = {
		fetchFn: (url) => fetch(url),
		openUrl: (url) => {
			window.location.href = url;
		},
	},
): Promise<OpenOutcome> => {
	const target = toTarget(source);

	try {
		const response = await deps.fetchFn(
			`/__open-in-editor?file=${encodeURIComponent(target)}`,
		);
		if (response.ok) return 'dev-server';
	} catch {
		// No dev-server endpoint here; fall through to the protocol handler.
	}

	try {
		deps.openUrl(`vscode://file${target.startsWith('/') ? '' : '/'}${target}`);
		return 'protocol';
	} catch {
		return 'failed';
	}
};
