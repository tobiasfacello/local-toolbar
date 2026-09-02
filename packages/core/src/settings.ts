import { createSignal } from 'solid-js';

/**
 * Why the toolbar is not responding, when it is not.
 *
 * `off-session` lasts until the tab closes; `off-origin` outlives it. Both exist
 * because the recording asks for both, and they answer different needs: one is
 * "get out of my way while I record this video", the other is "this project is
 * not one I want you on".
 */
export type Availability = 'on' | 'off-session' | 'off-origin';

const SESSION_KEY = 'local-toolbar:off';
const ORIGIN_KEY = 'local-toolbar:off-origin';
const HIDDEN_KEY = 'local-toolbar:hidden';

/**
 * Reads a flag, treating any storage failure as "not set".
 *
 * Storage throws outright in a sandboxed iframe and in Safari's private mode.
 * A dev overlay that took the page down over a preference would be worse than
 * one that forgets it.
 */
const readFlag = (storage: () => Storage, key: string): boolean => {
	try {
		return storage().getItem(key) === '1';
	} catch {
		return false;
	}
};

const writeFlag = (storage: () => Storage, key: string, value: boolean): void => {
	try {
		if (value) storage().setItem(key, '1');
		else storage().removeItem(key);
	} catch {
		// Preference lost for this session. Not worth interrupting anyone over.
	}
};

/**
 * Whether the toolbar is listening, and whether its chrome is on screen.
 *
 * Stored in the page's own storage rather than the extension's, which is the
 * opposite of what comments do — and deliberately. Both flags are *about* this
 * origin, and `localStorage` is already partitioned by origin, so it is the
 * natural key. Comments need extension storage for the opposite reason: they
 * have to outlive the host app clearing its own.
 */
export const createSettings = () => {
	const [availability, setAvailability] = createSignal<Availability>(
		readFlag(() => sessionStorage, SESSION_KEY)
			? 'off-session'
			: readFlag(() => localStorage, ORIGIN_KEY)
				? 'off-origin'
				: 'on',
	);
	const [hidden, setHiddenSignal] = createSignal(readFlag(() => localStorage, HIDDEN_KEY));

	const disableForSession = (): void => {
		writeFlag(() => sessionStorage, SESSION_KEY, true);
		setAvailability('off-session');
	};

	const disableForOrigin = (): void => {
		writeFlag(() => localStorage, ORIGIN_KEY, true);
		setAvailability('off-origin');
	};

	/**
	 * Clears both scopes, not just the active one.
	 *
	 * Someone who disabled for the session and later for the origin has two flags
	 * set and one visible reason. Re-enabling has to clear what they cannot see,
	 * or the toolbar comes back and then vanishes again on the next reload.
	 */
	const enable = (): void => {
		writeFlag(() => sessionStorage, SESSION_KEY, false);
		writeFlag(() => localStorage, ORIGIN_KEY, false);
		setAvailability('on');
	};

	const setHidden = (value: boolean): void => {
		writeFlag(() => localStorage, HIDDEN_KEY, value);
		setHiddenSignal(value);
	};

	return {
		availability,
		available: (): boolean => availability() === 'on',
		hidden,
		setHidden,
		toggleHidden: (): void => setHidden(!hidden()),
		disableForSession,
		disableForOrigin,
		enable,
	};
};

export type Settings = ReturnType<typeof createSettings>;

/**
 * The single source for the README's shortcut table.
 *
 * The palette shows each command's shortcut next to it directly, so this list
 * has one remaining consumer rather than two.
 */
export const SHORTCUTS: Array<{ keys: string; action: string }> = [
	{ keys: 'Alt+A', action: 'Activar / desactivar el inspector' },
	{ keys: '↑ / ↓', action: 'Subir / bajar por el árbol de componentes' },
	{ keys: '⌘C', action: 'Copiar el contexto' },
	{ keys: 'Shift + click', action: 'Agregar o quitar de la multi-selección' },
	{ keys: 'Click', action: 'Abrir en el editor' },
	{ keys: 'F', action: 'Alternar freeze' },
	{ keys: 'M', action: 'Alternar el modo medición' },
	{ keys: 'Alt (sostenido)', action: 'Mostrar la distancia entre la selección y el hover' },
	{ keys: 'G', action: 'Alternar las guías' },
	{ keys: 'R', action: 'Alternar las reglas' },
	{ keys: 'X', action: 'Alternar el x-ray' },
	{ keys: 'T', action: 'Alternar el panel de inspección del elemento' },
	{ keys: 'P', action: 'Abrir el selector de color' },
	{ keys: 'S', action: 'Alternar la captura de región' },
	{ keys: 'A', action: 'Correr el audit (accesibilidad, layout y tipografía)' },
	{ keys: '⌘⇧C', action: 'Copiar los hallazgos' },
	{ keys: 'C', action: 'Modo comentario' },
	{ keys: 'O', action: 'Inspeccionar Open Graph' },
	{ keys: '⌘K', action: 'Abrir el menú de comandos' },
	{ keys: '?', action: 'Abrir el menú de comandos' },
	{ keys: '⌘.', action: 'Esconder / mostrar la toolbar' },
	{ keys: 'Alt+Shift+L', action: 'Reactivar cuando está deshabilitada' },
	{ keys: 'Escape', action: 'Cerrar lo que esté abierto, un nivel por vez' },
];
