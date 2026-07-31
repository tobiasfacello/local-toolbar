import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Assembles the unpacked extension: the manifest plus the core's IIFE bundle.
 *
 * There is nothing to compile. The IIFE build is already self-contained — it
 * has to be, since it loads from a <script> tag — which is exactly the shape a
 * content script needs. Bundling it a second time would only add a build step
 * and a chance to diverge.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const bundle = resolve(root, '../../packages/core/dist/index.global.js');
const dist = resolve(root, 'dist');

let source;
try {
	source = readFileSync(bundle);
} catch {
	console.error(
		`Missing ${bundle}\nBuild the core first: pnpm --filter local-toolbar build`,
	);
	process.exit(1);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
copyFileSync(bundle, resolve(dist, 'local-toolbar.js'));
copyFileSync(resolve(root, 'manifest.json'), resolve(dist, 'manifest.json'));

console.log(`extension → dist/  (${(source.length / 1024).toFixed(1)} KB)`);
