import { mountOverlay } from './bootstrap.js';

export { mountOverlay } from './bootstrap.js';
export type { MountOptions } from './bootstrap.js';
export type {
	ComponentFrame,
	ResolvedContext,
	SourceLocation,
} from './engine/types.js';

/**
 * Importing the package is enough to switch it on.
 *
 * The caller already decides: every documented integration guards the import
 * itself (`if (import.meta.env.DEV)`, `process.env.NODE_ENV === "development"`).
 * This check is only a backstop for a production bundle that picks the package
 * up anyway.
 *
 * `process.env.NODE_ENV` rather than `import.meta.env`, because the latter is
 * only valid in ESM and this package also ships CJS and IIFE builds. Bundlers
 * substitute it statically, so the branch is eliminated at build time.
 */
declare const process: { env?: { NODE_ENV?: string } } | undefined;

const isProduction =
	typeof process !== 'undefined' && process?.env?.NODE_ENV === 'production';

if (typeof window !== 'undefined' && typeof document !== 'undefined' && !isProduction) {
	mountOverlay();
}
