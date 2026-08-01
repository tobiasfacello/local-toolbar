import { requestViaBridge } from '../bridge.js';
import type { AxeLike } from './a11y.js';

const REQUEST = 'local-toolbar:load-axe';

declare global {
	interface Window {
		axe?: AxeLike;
	}
}

/**
 * Asks the extension to inject axe into this world.
 *
 * Resolves only once `window.axe` is actually there — the bridge reporting
 * success is not the same as the library being usable, and a caller that
 * believed the former would then read `undefined`.
 */
const loadViaExtension = async (): Promise<AxeLike> => {
	await requestViaBridge(REQUEST);
	if (!window.axe) throw new Error('the bridge reported success but axe is not present');
	return window.axe;
};

/**
 * Obtains axe from whichever channel this install has.
 *
 * Already loaded wins, then the extension, then the npm package. The last one
 * is an optional peer dependency: a project that never installed it gets a
 * disabled tool with the reason, not a crash.
 */
export const loadAxe = async (): Promise<AxeLike> => {
	if (window.axe) return window.axe;

	try {
		return await loadViaExtension();
	} catch (bridgeError) {
		try {
			const module = (await import(
				/* @vite-ignore */ 'axe-core'
			)) as { default?: AxeLike } & AxeLike;
			return module.default ?? module;
		} catch {
			// Report the bridge's reason: someone running the extension cares why
			// the injection failed, and "axe-core is not installed" would send them
			// looking in the wrong place.
			throw new Error(
				`axe is unavailable — ${(bridgeError as Error).message}, and axe-core is not installed`,
			);
		}
	}
};
