import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Assembles the unpacked extension.
 *
 * There is nothing to compile. The core's IIFE build is already self-contained —
 * it has to be, since it loads from a <script> tag — which is exactly the shape
 * a content script needs. Bundling it again would only add a step and a chance
 * to diverge.
 *
 * axe ships as a file rather than a bundled import: the service worker injects
 * it on demand, so it must exist as a standalone script the extension can point
 * `chrome.scripting` at.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const dist = resolve(root, 'dist');

const bundle = resolve(root, '../../packages/core/dist/index.global.js');
const axe = resolve(root, '../../node_modules/axe-core/axe.min.js');

const require = (path, hint) => {
	if (existsSync(path)) return path;
	console.error(`Missing ${path}\n${hint}`);
	process.exit(1);
};

require(bundle, 'Build the core first: pnpm --filter local-toolbar build');
require(axe, 'Install dependencies: pnpm install');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

copyFileSync(bundle, resolve(dist, 'local-toolbar.js'));
copyFileSync(axe, resolve(dist, 'axe.min.js'));
copyFileSync(resolve(root, 'manifest.json'), resolve(dist, 'manifest.json'));
for (const file of ['bridge.js', 'service-worker.js']) {
	copyFileSync(resolve(root, 'src', file), resolve(dist, file));
}

const kb = (path) => (readFileSync(path).length / 1024).toFixed(0);
console.log(
	`extension → dist/  overlay ${kb(bundle)} KB, axe ${kb(axe)} KB (injected on demand)`,
);
