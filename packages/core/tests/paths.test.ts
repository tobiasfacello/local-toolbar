import { describe, expect, it } from 'vitest';
import { classifySourcePath, normalizeFilePath } from '../src/engine/paths.js';

describe('classifySourcePath', () => {
	it('treats project files as app code', () => {
		expect(classifySourcePath('/Users/me/app/src/components/login-form.tsx')).toBe('app');
		expect(classifySourcePath('src/App.tsx')).toBe('app');
	});

	it('treats node_modules as dependencies', () => {
		expect(classifySourcePath('/Users/me/app/node_modules/react-router/index.js')).toBe(
			'dependency',
		);
	});

	it("treats Vite's pre-bundled deps as generated", () => {
		expect(classifySourcePath('/Users/me/app/node_modules/.vite/deps/react.js')).toBe(
			'generated',
		);
	});

	it('treats bundler chunks as generated', () => {
		expect(classifySourcePath('/_next/static/chunks/main-app.js')).toBe('generated');
		expect(classifySourcePath('/assets/index-a1b2c3d4.js')).toBe('generated');
	});
});

describe('normalizeFilePath', () => {
	it('strips Vite query strings so paths stay pasteable', () => {
		expect(normalizeFilePath('/src/App.tsx?t=1699999999')).toBe('/src/App.tsx');
	});

	it('strips the /@fs/ prefix Vite adds for out-of-root files', () => {
		expect(normalizeFilePath('/@fs/Users/me/app/src/App.tsx')).toBe(
			'/Users/me/app/src/App.tsx',
		);
	});

	it('leaves ordinary paths untouched', () => {
		expect(normalizeFilePath('src/components/login-form.tsx')).toBe(
			'src/components/login-form.tsx',
		);
	});
});
