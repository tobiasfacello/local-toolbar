import { beforeEach, describe, expect, it } from 'vitest';
import { createSettings, SHORTCUTS } from '../src/settings.js';

beforeEach(() => {
	localStorage.clear();
	sessionStorage.clear();
});

describe('settings', () => {
	it('starts available', () => {
		expect(createSettings().available()).toBe(true);
	});

	it('remembers a session-scoped disable for this tab only', () => {
		createSettings().disableForSession();
		expect(createSettings().availability()).toBe('off-session');
		// sessionStorage is what makes it end with the tab.
		expect(sessionStorage.getItem('local-toolbar:off')).toBe('1');
		expect(localStorage.getItem('local-toolbar:off-origin')).toBe(null);
	});

	it('remembers an origin-scoped disable across reloads', () => {
		createSettings().disableForOrigin();
		const next = createSettings();
		expect(next.availability()).toBe('off-origin');
		expect(next.available()).toBe(false);
	});

	it('clears both scopes when re-enabled, not just the visible one', () => {
		// Someone who disabled for the session and later for the origin has two
		// flags and one reason on screen. Clearing only one brings the toolbar
		// back and then loses it again on the next reload.
		const settings = createSettings();
		settings.disableForSession();
		settings.disableForOrigin();
		settings.enable();

		expect(createSettings().available()).toBe(true);
		expect(sessionStorage.getItem('local-toolbar:off')).toBe(null);
		expect(localStorage.getItem('local-toolbar:off-origin')).toBe(null);
	});

	it('prefers the session reason when both are set, because it is the newer one', () => {
		sessionStorage.setItem('local-toolbar:off', '1');
		localStorage.setItem('local-toolbar:off-origin', '1');
		expect(createSettings().availability()).toBe('off-session');
	});

	it('keeps hidden separate from disabled', () => {
		// Hiding is "get this out of my screenshot". Disabling is "stop
		// listening". Conflating them would make ⌘. a one-way door.
		const settings = createSettings();
		settings.setHidden(true);
		expect(settings.hidden()).toBe(true);
		expect(settings.available()).toBe(true);
	});

	it('remembers hidden across reloads', () => {
		createSettings().setHidden(true);
		expect(createSettings().hidden()).toBe(true);
	});

	it('toggles hidden back off', () => {
		const settings = createSettings();
		settings.toggleHidden();
		settings.toggleHidden();
		expect(settings.hidden()).toBe(false);
	});

	it('survives storage that throws', () => {
		// Sandboxed iframes and Safari private mode throw on access. Taking the
		// host page down over a preference would be worse than forgetting it.
		const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
		Object.defineProperty(window, 'localStorage', {
			configurable: true,
			get() {
				throw new Error('denied');
			},
		});

		try {
			const settings = createSettings();
			expect(settings.available()).toBe(true);
			expect(() => settings.disableForOrigin()).not.toThrow();
		} finally {
			if (original) Object.defineProperty(window, 'localStorage', original);
		}
	});
});

describe('SHORTCUTS', () => {
	it('documents the way back from a disabled toolbar', () => {
		// Without it, "disable on this origin" is a one-way door: the flag lives
		// in storage the user has no reason to know about.
		expect(SHORTCUTS.some((entry) => entry.keys === 'Alt+Shift+L')).toBe(true);
	});

	it('lists every key the panel claims to explain', () => {
		for (const keys of ['C', 'O', '?', '⌘.', 'Escape']) {
			expect(SHORTCUTS.some((entry) => entry.keys === keys)).toBe(true);
		}
	});

	it('has no duplicate bindings', () => {
		const keys = SHORTCUTS.map((entry) => entry.keys);
		expect(new Set(keys).size).toBe(keys.length);
	});
});
