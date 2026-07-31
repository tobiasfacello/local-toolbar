export type SourcePathKind = 'app' | 'dependency' | 'generated';

/** Bundler output: no stable line numbers, so never worth showing. */
const GENERATED = [
	/node_modules\/\.vite\//,
	/\/_next\/static\//,
	/\/assets\/[^/]+-[a-f0-9]{8}\./,
];

export const classifySourcePath = (fileName: string): SourcePathKind => {
	if (GENERATED.some((pattern) => pattern.test(fileName))) return 'generated';
	if (fileName.includes('node_modules/')) return 'dependency';
	return 'app';
};

/**
 * Vite decorates module URLs with cache-busting queries and an /@fs/ prefix for
 * files outside the project root. Both break "paste this path into an editor".
 */
export const normalizeFilePath = (fileName: string): string => {
	const withoutQuery = fileName.split('?')[0];
	return withoutQuery.startsWith('/@fs/')
		? withoutQuery.slice('/@fs'.length)
		: withoutQuery;
};
