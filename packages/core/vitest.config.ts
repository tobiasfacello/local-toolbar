import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		environment: 'jsdom',
	},
	resolve: {
		// Solid ships a browser build with the reactive primitives we test against.
		conditions: ['browser', 'development'],
	},
});
