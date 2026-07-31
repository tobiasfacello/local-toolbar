import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [react()],
	server: { port: 5173 },
	optimizeDeps: {
		// The core is consumed straight from source so edits show up without a
		// build step; pre-bundling it would defeat that.
		exclude: ['local-toolbar', '@local-toolbar/tokens'],
	},
});
