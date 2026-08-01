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
/**
 * Bundling third-party MIT code means carrying its copyright notices — the
 * licence requires it, and minification strips them. Solid and bippy are both
 * inlined into every output, so every output states so.
 */
const licenseBanner = `/**
 * local-toolbar
 * @license MIT
 * Copyright (c) 2026 Tobias Facello
 *
 * This bundle includes the following MIT-licensed software:
 *   Solid.js — Copyright (c) 2016-2025 Ryan Carniato
 *   bippy    — Copyright (c) 2024 Aiden Bai
 *
 * Inspired by react-grab (https://github.com/aidenybai/react-grab), MIT.
 */`;

const shared = {
	entryPoints: ['src/index.ts'],
	bundle: true,
	minify: true,
	platform: 'browser',
	target: ['es2022'],
	define: { 'process.env.NODE_ENV': '"development"' },
	banner: { js: licenseBanner },
	legalComments: 'inline',
	logLevel: 'info',
	/**
	 * axe-core is 559 KB and optional. Left alone, esbuild resolves the dynamic
	 * `import('axe-core')` and — with no code splitting available in an IIFE —
	 * inlines the whole thing, taking the bundle from 42 KB to 628 KB for a tool
	 * most users never open.
	 *
	 * External keeps it out of all three formats. Consumers that installed the
	 * optional peer dependency get it resolved by their own bundler; the
	 * extension never reaches that import at all, because the service worker has
	 * already injected axe by then.
	 */
	external: ['axe-core'],
};

rmSync('dist', { recursive: true, force: true });

await Promise.all([
	build({ ...shared, format: 'esm', outfile: 'dist/index.js' }),
	build({ ...shared, format: 'cjs', outfile: 'dist/index.cjs' }),
	// For <script src="..."> in Next's beforeInteractive, where an import is not
	// an option and the file must run before the app bundle.
	build({ ...shared, format: 'iife', outfile: 'dist/index.global.js' }),
]);
