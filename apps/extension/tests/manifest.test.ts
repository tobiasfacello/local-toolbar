import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(
	readFileSync(
		resolve(dirname(fileURLToPath(import.meta.url)), '../manifest.json'),
		'utf8',
	),
);

const scripts: Array<Record<string, never>> = manifest.content_scripts;
const overlay = scripts.find((script) => script.world === 'MAIN');
const bridge = scripts.find((script) => script.world === 'ISOLATED');

const isLocalHost = (pattern: string) =>
	/^(127\.0\.0\.1|(\*\.)?localhost)$/.test(new URL(pattern).hostname);

describe('manifest', () => {
	it('runs the overlay in the main world', () => {
		// The default isolated world has its own window, so
		// __REACT_DEVTOOLS_GLOBAL_HOOK__ there is not the one React reads. bippy
		// would instrument an object nobody consults and every grab would degrade
		// — silently, since nothing throws.
		expect(overlay).toBeDefined();
	});

	it('runs before the page scripts', () => {
		// The whole reason the extension exists: winning the race against React.
		expect(overlay?.run_at).toBe('document_start');
	});

	it('ships a bridge in the isolated world', () => {
		// chrome.runtime does not exist in the main world, so the overlay cannot
		// ask the service worker for anything without a relay that does.
		expect(bridge).toBeDefined();
		expect(bridge?.run_at).toBe('document_start');
	});

	it('declares the permissions the axe injection needs', () => {
		// executeScript into the main world requires `scripting` plus host access;
		// without either, the injection fails at runtime with a permissions error.
		expect(manifest.permissions).toContain('scripting');
		expect(manifest.host_permissions?.length).toBeGreaterThan(0);
		expect(manifest.host_permissions.every(isLocalHost)).toBe(true);
	});

	it('declares storage, which is where comments survive a reload', () => {
		expect(manifest.permissions).toContain('storage');
	});

	it('asks for no permission beyond what the four capabilities need', () => {
		// Every extra permission widens what a compromised content script could
		// reach on a page it already has full access to. captureVisibleTab and the
		// daemon fetch both ride on host_permissions, so neither adds one here.
		expect(new Set(manifest.permissions)).toEqual(new Set(['scripting', 'storage']));
	});

	it('registers a service worker to perform the injection', () => {
		expect(manifest.background?.service_worker).toBe('service-worker.js');
	});

	it('only matches local development hosts', () => {
		// These scripts run with full access to the page. They have no business
		// on anything but a dev server.
		for (const script of scripts) {
			expect((script.matches as unknown as string[]).every(isLocalHost)).toBe(true);
		}
	});

	it('does not bundle axe into the content script', () => {
		// axe is 559 KB and injected on demand. Listing it here would load it on
		// every localhost tab whether or not anyone opens the panel.
		for (const script of scripts) {
			expect(script.js as unknown as string[]).not.toContain('axe.min.js');
		}
	});
});
