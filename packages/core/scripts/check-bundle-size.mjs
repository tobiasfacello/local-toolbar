import { rmSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

/**
 * Budget derived from measurement, not intuition: Solid's reactive runtime is
 * 4.5 KB gzip and bippy is 8.4 KB, leaving roughly 35 KB for our own code.
 *
 * The limit exists so the browser extension stays viable injecting the overlay
 * — but `apps/extension/manifest.json`'s `host_permissions` are `localhost` and
 * `127.0.0.1` only, the user's own dev servers, never a third-party site. A
 * bundle of this order over loopback costs about a millisecond, so there is no
 * reason to keep the ceiling tight for the extension's sake. Deliberately not a
 * figure: this paragraph outlived two raises, and a quoted one would have gone
 * stale at each.
 *
 * Loading instruments on demand instead of raising the ceiling isn't available
 * either: this build has no code splitting (see the axe-core comment below),
 * so shipping our own modules lazily would mean a different build format, a
 * `web_accessible_resources` entry in the extension manifest, and resolving
 * chunk URLs across three load contexts — a subproject, not an adjustment.
 *
 * The number moves because Phase 4 still has five instruments to land, not
 * because anything breached it: raise this, don't remove it — a budget that
 * cannot fail the build is not a budget.
 *
 * Those five instruments have landed, so that reason is spent. Whoever reaches
 * this ceiling next should not raise it again: the next increase is the
 * on-demand loading subproject described in the paragraph above, not another
 * number. The 40 → 48 KB raise bought the instruments, and what is left of it
 * is enough for a fix, not for a feature.
 *
 * How much is left is a measurement, not a number to quote from here: run this
 * script. The figure that used to sit in this paragraph — "roughly 1.5 KB" —
 * was already twice the truth by the time anyone read it, which is how a stale
 * comment funds a feature the budget cannot actually pay for.
 *
 * 48 → 52 KB, and this one is spent on correctness, not on capability. A review
 * of the whole branch found fifteen defects in code already shipped here —
 * contrast readings fabricated against a background that is not on screen, a
 * cascade winner picked wrong on every Tailwind variant, a daemon that lets one
 * loopback page settle another origin's request with invented file:line. They do
 * not fit in 767 bytes, and the paragraph above already drew the distinction
 * this raise turns on: what was left was "enough for a fix, not for a feature".
 * It turned out to mean thirty fixes.
 *
 * Deduplication was tried first and does not pay. Removing three verbatim copies
 * of the canvas scaffold and three of the sheet shell dropped ~1.6 KB raw and
 * 116 bytes gzip, because gzip was already encoding copies two and three as
 * back-references; deleting a module nothing imports freed exactly zero, because
 * esbuild had never included it. Compressed size only moves when something
 * unique goes away.
 *
 * So the subproject is not deferred again, it is now the prerequisite: the next
 * FEATURE does not get a number, it gets on-demand loading. This raise buys the
 * defect fixes and nothing else, and it is deliberately sized to them rather
 * than rounded up for comfort — if a later change needs more room, that is the
 * signal to build the loader, not to edit this line.
 */
const LIMIT_BYTES = 52 * 1024;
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
