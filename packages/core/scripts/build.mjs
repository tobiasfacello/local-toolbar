import { rmSync } from 'node:fs';
import { build } from 'esbuild';

/**
 * Everything is bundled in — tokens, Solid and bippy.
 *
 * Three reasons. The tokens package is a `workspace:*` dependency and would not
 * resolve outside this monorepo. The IIFE build has to be self-contained by
 * definition, since it loads from a <script> tag. And a dev tool should not add
 * three runtime dependencies to someone else's tree for 15 KB of code.
 *
 * The result is a package with zero runtime dependencies.
 */
const shared = {
	entryPoints: ['src/index.ts'],
	bundle: true,
	minify: true,
	platform: 'browser',
	target: ['es2022'],
	define: { 'process.env.NODE_ENV': '"development"' },
	logLevel: 'info',
};

rmSync('dist', { recursive: true, force: true });

await Promise.all([
	build({ ...shared, format: 'esm', outfile: 'dist/index.js' }),
	build({ ...shared, format: 'cjs', outfile: 'dist/index.cjs' }),
	// For <script src="..."> in Next's beforeInteractive, where an import is not
	// an option and the file must run before the app bundle.
	build({ ...shared, format: 'iife', outfile: 'dist/index.global.js' }),
]);
