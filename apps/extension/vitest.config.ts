import { defineConfig } from 'vitest/config';

export default defineConfig({
	// The bridge runs against document; the service worker does not, but a single
	// environment keeps the suite simple.
	test: { environment: 'jsdom' },
});
