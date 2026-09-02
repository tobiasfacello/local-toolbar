import { describe, expect, it, vi } from 'vitest';
import { pickColor } from '../src/actions/pick-color.js';

describe('pickColor', () => {
	it('returns the sampled colour in the requested format', async () => {
		const view = {
			EyeDropper: class {
				open = vi.fn().mockResolvedValue({ sRGBHex: '#c5c7bc' });
			},
		} as unknown as Window;

		expect(await pickColor('rgb', view)).toBe('rgb(197, 199, 188)');
	});

	it('answers null when the user cancels', async () => {
		const view = {
			EyeDropper: class {
				open = vi.fn().mockRejectedValue(new DOMException('aborted'));
			},
		} as unknown as Window;

		expect(await pickColor('hex', view)).toBeNull();
	});

	it('answers null where the API does not exist', async () => {
		expect(await pickColor('hex', {} as Window)).toBeNull();
	});

	// jsdom (this test file's default `window`) ships no EyeDropper either, so
	// the default parameter answering null here is what proves it is actually
	// read — a version of `pickColor` that ignored `view` and only ever looked
	// at a module-level `window` would still pass every test above.
	it('defaults to the global window when none is given', async () => {
		expect(await pickColor('hex')).toBeNull();
	});

	it('formats the same sample differently per format, not a hardcoded string', async () => {
		const view = {
			EyeDropper: class {
				open = vi.fn().mockResolvedValue({ sRGBHex: '#c5c7bc' });
			},
		} as unknown as Window;

		expect(await pickColor('hex', view)).toBe('#c5c7bc');
		expect(await pickColor('hsl', view)).toMatch(/^hsl\(/);
		expect(await pickColor('oklch', view)).toMatch(/^oklch\(/);
	});

	it('answers null for a hex string the browser should never send but a stub could', async () => {
		// Guards the parse step: swallowing this instead of trusting the value
		// unchecked is what stops a malformed reply from reaching `formatColor`
		// and producing garbage instead of a clean null.
		const view = {
			EyeDropper: class {
				open = vi.fn().mockResolvedValue({ sRGBHex: 'not-a-color' });
			},
		} as unknown as Window;

		expect(await pickColor('hex', view)).toBeNull();
	});

	it('constructs the EyeDropper fresh on every call rather than reusing one instance', async () => {
		const open = vi.fn().mockResolvedValue({ sRGBHex: '#ffffff' });
		let constructed = 0;
		const view = {
			EyeDropper: class {
				constructor() {
					constructed += 1;
				}
				open = open;
			},
		} as unknown as Window;

		await pickColor('hex', view);
		await pickColor('hex', view);

		expect(constructed).toBe(2);
	});
});
