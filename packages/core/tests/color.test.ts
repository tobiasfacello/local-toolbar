import { describe, expect, it } from 'vitest';
import {
	colorToHex,
	effectiveBackground,
	flatten,
	formatColor,
	parseCssColor,
	sampleColor,
} from '../src/measure/color.js';

describe('parseCssColor', () => {
	it('reads a six-digit hex', () => {
		expect(parseCssColor('#c5c7bc')).toEqual({ red: 197, green: 199, blue: 188, alpha: 1 });
	});

	it('expands a three-digit hex', () => {
		expect(parseCssColor('#fff')).toEqual({ red: 255, green: 255, blue: 255, alpha: 1 });
	});

	it('reads rgb and rgba', () => {
		expect(parseCssColor('rgb(10, 20, 30)')).toEqual({ red: 10, green: 20, blue: 30, alpha: 1 });
		expect(parseCssColor('rgba(10, 20, 30, 0.5)')?.alpha).toBe(0.5);
	});

	it('answers null for transparent and for nonsense', () => {
		expect(parseCssColor('transparent')).toBeNull();
		expect(parseCssColor('chartreuse-ish')).toBeNull();
	});
});

describe('formatColor', () => {
	const color = { red: 197, green: 199, blue: 188, alpha: 1 };

	it('formats every supported notation', () => {
		expect(formatColor(color, 'hex')).toBe('#c5c7bc');
		expect(formatColor(color, 'rgb')).toBe('rgb(197, 199, 188)');
		expect(formatColor(color, 'hsl')).toMatch(/^hsl\(/);
		expect(formatColor(color, 'oklch')).toMatch(/^oklch\(/);
	});
});

describe('flatten', () => {
	it('composites a translucent colour over its backdrop', () => {
		const over = flatten(
			{ red: 0, green: 0, blue: 0, alpha: 0.5 },
			{ red: 255, green: 255, blue: 255, alpha: 1 },
		);

		expect(colorToHex(over)).toBe('#808080');
	});

	it('leaves an opaque colour alone', () => {
		const color = { red: 10, green: 20, blue: 30, alpha: 1 };

		expect(flatten(color, { red: 255, green: 255, blue: 255, alpha: 1 })).toEqual(color);
	});
});

describe('effectiveBackground', () => {
	it('climbs past transparent ancestors', () => {
		const outer = document.createElement('div');
		outer.style.backgroundColor = 'rgb(255, 255, 255)';
		const inner = document.createElement('div');
		outer.append(inner);
		document.body.append(outer);

		expect(colorToHex(effectiveBackground(inner))).toBe('#ffffff');
	});

	it('falls back to white when nothing paints a background', () => {
		const element = document.createElement('div');
		document.body.append(element);

		expect(colorToHex(effectiveBackground(element))).toBe('#ffffff');
	});

	// White is also this function's fallback, so a white ancestor can't tell a
	// working climb apart from a stub that never looks at the DOM. A distinct
	// colour is the only way to prove the climb actually happened.
	it('reports a non-white ancestor colour, not just the fallback', () => {
		const outer = document.createElement('div');
		outer.style.backgroundColor = 'rgb(200, 50, 50)';
		const inner = document.createElement('div');
		outer.append(inner);
		document.body.append(outer);

		expect(colorToHex(effectiveBackground(inner))).toBe('#c83232');
	});
});

describe('sampleColor', () => {
	it('reports foreground, background and their contrast', () => {
		const element = document.createElement('p');
		element.style.color = 'rgb(0, 0, 0)';
		element.style.backgroundColor = 'rgb(255, 255, 255)';
		document.body.append(element);

		const reading = sampleColor(element);

		expect(reading.foreground).toBe('#000000');
		expect(reading.background).toBe('#ffffff');
		expect(reading.contrast).toBeCloseTo(21, 0);
	});
});
