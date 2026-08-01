import type { AxeLike } from './a11y.js';

const REQUEST = 'local-toolbar:load-axe';
const RESPONSE = 'local-toolbar:load-axe:done';

/**
 * How long to wait for the extension bridge before concluding it is not there.
 *
 * The bridge answers in a round trip to the service worker, which is fast. This
 * budget only has to be longer than that and short enough that the fallback
 * still feels immediate when no extension is installed.
 */
const BRIDGE_TIMEOUT_MS = 3000;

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
const loadViaExtension = (): Promise<AxeLike> =>
	new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			document.removeEventListener(RESPONSE, onDone as EventListener);
			reject(new Error('no extension bridge answered'));
		}, BRIDGE_TIMEOUT_MS);

		function onDone(event: Event): void {
			clearTimeout(timer);
			document.removeEventListener(RESPONSE, onDone as EventListener);
			const error = (event as CustomEvent<{ error: string | null }>).detail?.error;
			if (error) {
				reject(new Error(error));
				return;
			}
			if (!window.axe) {
				reject(new Error('the bridge reported success but axe is not present'));
				return;
			}
			resolve(window.axe);
		}

		document.addEventListener(RESPONSE, onDone as EventListener, { once: true });
		document.dispatchEvent(new CustomEvent(REQUEST));
	});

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
