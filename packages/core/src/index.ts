import { mountOverlay } from './bootstrap.js';

export { mountOverlay } from './bootstrap.js';
export type { MountOptions } from './bootstrap.js';
export type {
	ComponentFrame,
	ResolvedContext,
	SourceLocation,
} from './engine/types.js';

/**
 * Importing the package in a dev build is enough to switch it on.
 *
 * Guarded so importing from a test runner or a server bundle is inert.
 */
declare const process: { env?: { NODE_ENV?: string } } | undefined;

const isDevelopment = (): boolean => {
	const viteDev = (import.meta as { env?: { DEV?: boolean } }).env?.DEV;
	if (typeof viteDev === 'boolean') return viteDev;
	return typeof process !== 'undefined' && process?.env?.NODE_ENV === 'development';
};

if (typeof window !== 'undefined' && typeof document !== 'undefined' && isDevelopment()) {
	mountOverlay();
}
