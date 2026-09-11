import { describe, expect, it } from 'vitest';
import {
	type ColorSample,
	colorToHex,
	effectiveBackground,
	flatten,
	formatColor,
	parseCssColor,
	sampleColor,
} from '../src/measure/color.js';

/**
 * `effectiveBackground` can now answer null, and every test below that expects a
 * colour would otherwise read as "some hex" when it silently became "no
 * background at all". Failing loudly here keeps the two apart.
 */
const hexOf = (color: ReturnType<typeof effectiveBackground>): string => {
	if (color === null) throw new Error('expected a background colour, got none');
	return colorToHex(color);
};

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

	// Chrome serialises a colour declared outside sRGB back in its own space, and
	// Tailwind v4's default palette is entirely oklch — so these are what
	// `getComputedStyle` actually hands this parser on the target ecosystem, not
	// authored spellings nobody computes.
	it('reads the oklch Chrome serialises for a Tailwind v4 colour', () => {
		// oklch(1 0 0) is white by construction: full lightness, no chroma.
		expect(colorToHex(parseCssColor('oklch(1 0 0)') as ColorSample)).toBe('#ffffff');
		expect(colorToHex(parseCssColor('oklch(0 0 0)') as ColorSample)).toBe('#000000');
	});

	it('round-trips an sRGB colour through oklch and back', () => {
		const original = { red: 197, green: 199, blue: 188, alpha: 1 };
		const parsed = parseCssColor(formatColor(original, 'oklch')) as ColorSample;

		// Within one byte per channel: `colorToOklch` rounds its output to three
		// decimals, so the trip cannot be exact and asserting equality would pin
		// the rounding rather than the conversion.
		expect(Math.abs(parsed.red - original.red)).toBeLessThanOrEqual(1);
		expect(Math.abs(parsed.green - original.green)).toBeLessThanOrEqual(1);
		expect(Math.abs(parsed.blue - original.blue)).toBeLessThanOrEqual(1);
	});

	it('reads the alpha and the percentage forms of a modern notation', () => {
		expect(parseCssColor('oklch(0.7 0.1 250 / 0.5)')?.alpha).toBe(0.5);
		expect(colorToHex(parseCssColor('oklch(100% 0 0)') as ColorSample)).toBe('#ffffff');
		expect(colorToHex(parseCssColor('oklab(1 none none)') as ColorSample)).toBe('#ffffff');
	});

	it('reads lab, lch and color(srgb …), and refuses a space it cannot convert', () => {
		expect(colorToHex(parseCssColor('lab(100 0 0)') as ColorSample)).toBe('#ffffff');
		expect(colorToHex(parseCssColor('lch(0 0 0)') as ColorSample)).toBe('#000000');
		expect(colorToHex(parseCssColor('color(srgb 1 0 0)') as ColorSample)).toBe('#ff0000');
		// The other half of the same decision: `display-p3` needs a matrix this file
		// does not carry, and a missing reading is a miss where a
		// converted-by-guesswork one would be an assertion nothing can stand behind.
		expect(parseCssColor('color(display-p3 1 0 0)')).toBeNull();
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

		expect(hexOf(effectiveBackground(inner))).toBe('#ffffff');
	});

	it('falls back to white when nothing paints a background', () => {
		const element = document.createElement('div');
		document.body.append(element);

		expect(hexOf(effectiveBackground(element))).toBe('#ffffff');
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

		expect(hexOf(effectiveBackground(inner))).toBe('#c83232');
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
		expect(reading.unresolved).toBeNull();
	});

	it('refuses a contrast for white text on a gradient instead of inventing 1:1', () => {
		// The fabrication this pins: a gradient computes `background-color:
		// rgba(0,0,0,0)`, the climb reached `<html>` and answered white, and white
		// text on a dark gradient was reported as `#ffffff sobre #ffffff (1:1)`,
		// badged critical — a failure that does not exist anywhere on the page.
		const hero = document.createElement('section');
		hero.style.backgroundImage = 'linear-gradient(rgb(17, 17, 17), rgb(51, 51, 51))';
		const heading = document.createElement('h1');
		heading.style.color = 'rgb(255, 255, 255)';
		hero.append(heading);
		document.body.append(hero);

		const reading = sampleColor(heading);

		expect(reading.contrast).toBeNull();
		expect(reading.background).toBeNull();
		expect(reading.foreground).toBe('#ffffff');
		expect(reading.unresolved).toContain('degradado');
	});

	it('measures white-on-dark as white-on-dark when the palette is oklch', () => {
		// Both colours unreadable before: the background fell back to white and the
		// foreground to a hardcoded black, so the worst contrast on the page
		// reported as the best possible, 21:1.
		const panel = document.createElement('div');
		panel.style.backgroundColor = 'oklch(0.2 0 0)';
		const text = document.createElement('p');
		text.style.color = 'oklch(1 0 0)';
		panel.append(text);
		document.body.append(panel);

		const reading = sampleColor(text);

		expect(reading.foreground).toBe('#ffffff');
		expect(reading.background).not.toBe('#ffffff');
		expect(reading.contrast).not.toBeNull();
		expect(reading.contrast).toBeGreaterThan(10);
	});

	it('says why rather than assuming black when the text colour is unreadable', () => {
		const element = document.createElement('p');
		element.style.backgroundColor = 'rgb(255, 255, 255)';
		// A space this parser does not convert, set past the CSS parser so jsdom
		// keeps it verbatim — the same shape `getComputedStyle` would return.
		element.style.setProperty('color', 'color(display-p3 0.1 0.1 0.1)');
		document.body.append(element);

		const reading = sampleColor(element);

		expect(reading.foreground).toBeNull();
		expect(reading.contrast).toBeNull();
		expect(reading.unresolved).toContain('notación');
	});
});
