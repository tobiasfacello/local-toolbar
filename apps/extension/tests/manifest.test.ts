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

const [contentScript] = manifest.content_scripts;

describe('manifest', () => {
	it('runs in the main world', () => {
		// The default isolated world has its own window, so
		// __REACT_DEVTOOLS_GLOBAL_HOOK__ there is not the one React reads. bippy
		// would instrument an object nobody consults and every grab would degrade
		// — silently, since nothing throws.
		expect(contentScript.world).toBe('MAIN');
	});

	it('runs before the page scripts', () => {
		// The whole reason the extension exists: winning the race against React.
		// Anything later and source resolution loses coverage.
		expect(contentScript.run_at).toBe('document_start');
	});

	it('only matches local development hosts', () => {
		// This script runs with full access to the page. It has no business on
		// anything but a dev server.
		const hosts = contentScript.matches.map((m: string) => new URL(m).hostname);
		expect(hosts.every((h: string) => /^(127\.0\.0\.1|(\*\.)?localhost)$/.test(h))).toBe(
			true,
		);
	});
});
