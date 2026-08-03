import { describe, expect, it } from 'vitest';
import { buildTokensCss } from '../src/index.js';

describe('buildTokensCss', () => {
	const css = buildTokensCss();

	it('scopes every custom property under the --lt- prefix', () => {
		const declared = [...css.matchAll(/(--[a-z0-9-]+):/g)].map((match) => match[1]);
		expect(declared.length).toBeGreaterThan(20);
		for (const name of declared) {
			expect(name.startsWith('--lt-'), `${name} is not namespaced`).toBe(true);
		}
	});

	it('isolates the shadow root from host styles', () => {
		expect(css).toContain(':host');
		expect(css).toContain('all: initial');
	});

	it('emits both themes', () => {
		expect(css).toContain('[data-lt-theme="dark"]');
		expect(css).toContain('[data-lt-theme="light"]');
	});

	it('names the design system font first but embeds nothing', () => {
		expect(css).toContain('"Geist Pixel Circle"');
		expect(css).toContain('ui-monospace');
		expect(css).not.toContain('@font-face');
		expect(css).not.toContain('base64');
	});

	it('exposes the selection colour and both halos', () => {
		expect(css).toContain('--lt-selection: #c5c7bc');
		expect(css).toContain('--lt-halo-dark: #000000');
		expect(css).toContain('--lt-halo-light: #ffffff');
	});
});
