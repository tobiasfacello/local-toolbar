import { rmSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

/**
 * Budget derived from measurement, not intuition: Solid's reactive runtime is
 * 4.5 KB gzip and bippy is 8.4 KB, leaving roughly 27 KB for our own code.
 *
 * The limit exists because the browser extension (sub-project 4) injects this
 * into third-party sites. A dev-only bundle can afford to be generous; one that
 * lands on someone else's page cannot.
 */
const LIMIT_BYTES = 40 * 1024;
const OUT = 'dist/size-check.js';

const result = await build({
	entryPoints: ['src/index.ts'],
	bundle: true,
	minify: true,
	format: 'esm',
	platform: 'browser',
	outfile: OUT,
	define: { 'process.env.NODE_ENV': '"production"' },
	// Must match scripts/build.mjs. Without it this measures an artifact nobody
	// ships: esbuild inlines all 559 KB of axe-core, and the number reported
	// bears no relation to what a consumer downloads.
	external: ['axe-core'],
	write: true,
	metafile: true,
});

const raw = result.metafile.outputs[OUT].bytes;
const gzipped = gzipSync(
	await import('node:fs').then((fs) => fs.readFileSync(OUT)),
	{ level: 9 },
).byteLength;

rmSync(OUT, { force: true });

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
console.log(`bundle: ${kb(raw)} raw, ${kb(gzipped)} gzip (budget ${kb(LIMIT_BYTES)})`);

if (gzipped > LIMIT_BYTES) {
	console.error(`FAIL: ${kb(gzipped)} gzip exceeds the ${kb(LIMIT_BYTES)} budget.`);
	process.exit(1);
}
console.log('OK');
