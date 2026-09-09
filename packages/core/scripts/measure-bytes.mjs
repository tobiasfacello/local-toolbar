import { rmSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const OUT = 'dist/byte-check.js';
const result = await build({
	entryPoints: ['src/index.ts'],
	bundle: true,
	minify: true,
	format: 'esm',
	platform: 'browser',
	outfile: OUT,
	define: { 'process.env.NODE_ENV': '"production"' },
	external: ['axe-core'],
	write: true,
	metafile: true,
});
const raw = result.metafile.outputs[OUT].bytes;
const gzipped = gzipSync(readFileSync(OUT), { level: 9 }).byteLength;
rmSync(OUT, { force: true });
console.log(`${gzipped} B gzip, ${raw} B raw`);
