import { contrastRatio } from '@local-toolbar/tokens';

/**
 * `parseCssColor`, `colorToHex`, `colorToRgb`, `colorToHsl`, `colorToOklch` and
 * `formatColor` are ported from mesurer's `core/colors.ts`
 * (https://github.com/ibelick/mesurer, MIT, © Julien Thibeaut).
 */

export type ColorFormat = 'hex' | 'rgb' | 'hsl' | 'oklch';

export interface ColorSample {
	red: number;
	green: number;
	blue: number;
	alpha: number;
}

export interface ColorReading {
	/** Null when the element's own colour is in a notation this cannot read. */
	foreground: string | null;
	/** Null when the climb met a layer this cannot sample — see `unresolved`. */
	background: string | null;
	/** WCAG 2.1 ratio between them, 1 to 21, or null when either side is missing. */
	contrast: number | null;
	/**
	 * Why there is no ratio, in the user's language; null when there is one.
	 *
	 * A contrast number the tool cannot stand behind must not be emitted at all:
	 * the panel badges it, an agent acts on it, and both are then working from a
	 * failure that does not exist. Saying which half is missing is the only
	 * honest thing left, and it is also actionable — "the background is a
	 * gradient" tells a reader to check it by eye rather than to go fix nothing.
	 */
	unresolved: string | null;
}

const clamp = (value: number, min = 0, max = 1): number => Math.min(max, Math.max(min, value));

const round = (value: number, digits = 2): number => {
	const factor = 10 ** digits;
	return Math.round(value * factor) / factor;
};

const NUMERIC = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

const parseChannel = (value: string): number | null => {
	const trimmed = value.trim();
	const numeric = trimmed.endsWith('%') ? trimmed.slice(0, -1).trim() : trimmed;
	if (!NUMERIC.test(numeric)) return null;
	const parsed = Number.parseFloat(numeric);
	if (!Number.isFinite(parsed)) return null;
	if (trimmed.endsWith('%')) return clamp(parsed / 100) * 255;
	return clamp(parsed / 255) * 255;
};

const parseAlpha = (value: string | undefined): number | null => {
	if (!value) return 1;
	const trimmed = value.trim();
	const numeric = trimmed.endsWith('%') ? trimmed.slice(0, -1).trim() : trimmed;
	if (!NUMERIC.test(numeric)) return null;
	const parsed = Number.parseFloat(numeric);
	if (!Number.isFinite(parsed)) return null;
	return clamp(trimmed.endsWith('%') ? parsed / 100 : parsed);
};

/**
 * The CSS Color 4 notations `getComputedStyle` answers with, and the body inside
 * the parentheses.
 *
 * Chrome does not convert these to `rgb()` the way it does hex, `hsl()` and the
 * named colours: a colour declared in a space outside sRGB is serialised back in
 * that space. **Tailwind v4's whole default palette is `oklch()`**, so a parser
 * that knew only `#hex` and `rgb()` read the entire target ecosystem as "no
 * colour" — the background then falling back to white and the foreground to a
 * hardcoded black, which reports white-on-dark text as black-on-white at 21:1.
 */
const MODERN = /^(oklch|oklab|lch|lab|color)\(([^)]*)\)$/;

/**
 * One component of a modern colour function: a number, a percentage of `full`,
 * or the `none` CSS Color 4 allows for a missing channel.
 *
 * `none` is zero rather than null. It means "this channel carries no
 * information", and every space here treats the absence of chroma or of a
 * lightness offset as zero — refusing the whole colour over it would lose a
 * reading that is perfectly well defined.
 */
const parseComponent = (value: string | undefined, full: number): number | null => {
	if (value === undefined) return null;
	if (value === 'none') return 0;
	const percent = value.endsWith('%');
	const numeric = percent ? value.slice(0, -1) : value.replace(/deg$/, '');
	if (!NUMERIC.test(numeric)) return null;
	const parsed = Number.parseFloat(numeric);
	if (!Number.isFinite(parsed)) return null;
	return percent ? (parsed / 100) * full : parsed;
};

/** Gamma-encodes one linear-light sRGB channel into the 0–255 a `ColorSample` holds. */
const encode = (linear: number): number => {
	// The low branch also catches every negative, which is an out-of-gamut
	// channel: `(-0.1) ** (1 / 2.4)` is NaN, and one NaN channel would poison the
	// hex and every ratio derived from it. Clamping is what a browser does when it
	// paints one.
	const value = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
	return clamp(value) * 255;
};

/** Oklab's rectangular form to sRGB — the inverse of `colorToOklch`'s forward pass. */
const fromOklab = (lightness: number, a: number, b: number, alpha: number): ColorSample => {
	const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return {
		red: encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		green: encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		blue: encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
		alpha,
	};
};

/** The D50 white point CSS Color 4 defines `lab()` and `lch()` against. */
const D50 = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];

/** CIE Lab to sRGB, through XYZ under D50 and the Bradford-adapted sRGB matrix. */
const fromLab = (lightness: number, a: number, b: number, alpha: number): ColorSample => {
	const fy = (lightness + 16) / 116;
	const invert = (f: number): number =>
		f ** 3 > 216 / 24389 ? f ** 3 : (116 * f - 16) / (24389 / 27);
	const x = invert(fy + a / 500) * D50[0];
	const y = (lightness > 8 ? fy ** 3 : lightness / (24389 / 27)) * D50[1];
	const z = invert(fy - b / 200) * D50[2];
	return {
		red: encode(3.1341359569958707 * x - 1.6173863321612538 * y - 0.4906619460083532 * z),
		green: encode(-0.978795502912616 * x + 1.9161404439613447 * y + 0.03344273116131949 * z),
		blue: encode(0.07195537988411677 * x - 0.2289768264158322 * y + 1.405386058324125 * z),
		alpha,
	};
};

/**
 * Reads one of the modern notations, or null for a colour space this cannot
 * convert.
 *
 * Null is the honest answer for `color(display-p3 …)` and its siblings: each
 * needs a matrix of its own, and this file's callers now read "no colour" as no
 * reading rather than as white, so a space nobody on the target ecosystem writes
 * costs a missing number instead of a wrong one.
 */
const parseModern = (name: string, body: string): ColorSample | null => {
	const parts = body.replace(/\//g, ' / ').split(/[\s,]+/).filter(Boolean);
	const slash = parts.indexOf('/');
	const alpha = slash < 0 ? 1 : parseAlpha(parts[slash + 1]);
	const channels = slash < 0 ? parts : parts.slice(0, slash);
	if (alpha === null) return null;

	if (name === 'color') {
		const space = channels[0];
		if (space !== 'srgb' && space !== 'srgb-linear') return null;
		const rgb = [1, 2, 3].map((index) => parseComponent(channels[index], 1));
		if (rgb.some((channel) => channel === null)) return null;
		const [red, green, blue] = rgb as number[];
		return space === 'srgb'
			? { red: clamp(red) * 255, green: clamp(green) * 255, blue: clamp(blue) * 255, alpha }
			: { red: encode(red), green: encode(green), blue: encode(blue), alpha };
	}

	const polar = name === 'oklch' || name === 'lch';
	const ok = name.startsWith('ok');
	// What a percentage means per space: Oklab's lightness runs 0–1 where CIE
	// Lab's runs 0–100, and each has its own reference chroma.
	const lightness = parseComponent(channels[0], ok ? 1 : 100);
	const second = parseComponent(channels[1], ok ? 0.4 : polar ? 150 : 125);
	const third = parseComponent(channels[2], polar ? 360 : ok ? 0.4 : 125);
	if (lightness === null || second === null || third === null) return null;
	const a = polar ? second * Math.cos((third * Math.PI) / 180) : second;
	const b = polar ? second * Math.sin((third * Math.PI) / 180) : third;
	return ok ? fromOklab(lightness, a, b, alpha) : fromLab(lightness, a, b, alpha);
};

export const parseCssColor = (value: string): ColorSample | null => {
	const input = value.trim().toLowerCase();
	if (!input || input === 'transparent') return null;

	if (input.startsWith('#')) {
		const hex = input.slice(1);
		const expanded =
			hex.length === 3 || hex.length === 4
				? hex
						.split('')
						.map((digit) => digit + digit)
						.join('')
				: hex;
		if (![6, 8].includes(expanded.length) || !/^[\da-f]+$/.test(expanded)) return null;
		return {
			red: Number.parseInt(expanded.slice(0, 2), 16),
			green: Number.parseInt(expanded.slice(2, 4), 16),
			blue: Number.parseInt(expanded.slice(4, 6), 16),
			alpha: expanded.length === 8 ? Number.parseInt(expanded.slice(6, 8), 16) / 255 : 1,
		};
	}

	const modern = MODERN.exec(input);
	if (modern) return parseModern(modern[1], modern[2]);

	const match = input.match(/^rgba?\((.*)\)$/);
	if (!match) return null;
	const channels = match[1].replace(/\//g, ' ').split(/[ ,]+/).filter(Boolean);
	if (channels.length < 3 || channels.length > 4) return null;
	const red = parseChannel(channels[0]);
	const green = parseChannel(channels[1]);
	const blue = parseChannel(channels[2]);
	const alpha = parseAlpha(channels[3]);
	if (red === null || green === null || blue === null || alpha === null) return null;
	return { red, green, blue, alpha };
};

const toByte = (value: number): number => Math.round(clamp(value / 255) * 255);

export const colorToHex = (color: ColorSample): string => {
	const hex = [color.red, color.green, color.blue]
		.map((channel) => toByte(channel).toString(16).padStart(2, '0'))
		.join('');
	if (color.alpha >= 0.999) return `#${hex}`;
	return `#${hex}${Math.round(color.alpha * 255)
		.toString(16)
		.padStart(2, '0')}`;
};

export const colorToRgb = (color: ColorSample): string => {
	const channels = `${toByte(color.red)}, ${toByte(color.green)}, ${toByte(color.blue)}`;
	return color.alpha >= 0.999 ? `rgb(${channels})` : `rgba(${channels}, ${round(color.alpha, 3)})`;
};

export const colorToHsl = (color: ColorSample): string => {
	const red = color.red / 255;
	const green = color.green / 255;
	const blue = color.blue / 255;
	const max = Math.max(red, green, blue);
	const min = Math.min(red, green, blue);
	const lightness = (max + min) / 2;
	const delta = max - min;
	let hue = 0;
	let saturation = 0;
	if (delta !== 0) {
		saturation = delta / (1 - Math.abs(2 * lightness - 1));
		if (max === red) hue = ((green - blue) / delta) % 6;
		else if (max === green) hue = (blue - red) / delta + 2;
		else hue = (red - green) / delta + 4;
		hue *= 60;
		if (hue < 0) hue += 360;
	}
	const result = `hsl(${round(hue, 1)} ${round(saturation * 100, 1)}% ${round(lightness * 100, 1)}%`;
	return color.alpha >= 0.999 ? `${result})` : `${result} / ${round(color.alpha, 3)})`;
};

const linearize = (value: number): number => {
	const normalized = value / 255;
	return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
};

export const colorToOklch = (color: ColorSample): string => {
	const red = linearize(color.red);
	const green = linearize(color.green);
	const blue = linearize(color.blue);
	const l = 0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue;
	const m = 0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue;
	const s = 0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue;
	const lRoot = Math.cbrt(l);
	const mRoot = Math.cbrt(m);
	const sRoot = Math.cbrt(s);
	const lightness = 0.2104542553 * lRoot + 0.793617785 * mRoot - 0.0040720468 * sRoot;
	const a = 1.9779984951 * lRoot - 2.428592205 * mRoot + 0.4505937099 * sRoot;
	const b = 0.0259040371 * lRoot + 0.7827717662 * mRoot - 0.808675766 * sRoot;
	const chroma = Math.sqrt(a * a + b * b);
	let hue = (Math.atan2(b, a) * 180) / Math.PI;
	if (hue < 0) hue += 360;
	const result = `oklch(${round(lightness, 3)} ${round(chroma, 3)} ${round(hue, 1)}`;
	return color.alpha >= 0.999 ? `${result})` : `${result} / ${round(color.alpha, 3)})`;
};

export const formatColor = (color: ColorSample, format: ColorFormat): string => {
	if (format === 'hex') return colorToHex(color);
	if (format === 'rgb') return colorToRgb(color);
	if (format === 'hsl') return colorToHsl(color);
	return colorToOklch(color);
};

/** Composites a translucent colour onto an opaque one, so it can be measured. */
export const flatten = (color: ColorSample, backdrop: ColorSample): ColorSample => {
	if (color.alpha >= 0.999) return color;
	const mix = (top: number, bottom: number): number =>
		Math.round(top * color.alpha + bottom * (1 - color.alpha));
	return {
		red: mix(color.red, backdrop.red),
		green: mix(color.green, backdrop.green),
		blue: mix(color.blue, backdrop.blue),
		alpha: 1,
	};
};

const WHITE: ColorSample = { red: 255, green: 255, blue: 255, alpha: 1 };

/**
 * The colour actually behind an element, or null when a layer in the way paints
 * something no climb can reduce to one colour.
 *
 * `background-color` is `transparent` on almost every element, so reading it
 * directly answers "nothing" for the entire page. Climbing is the only way to
 * the colour a user actually sees — and white is the right floor for a page that
 * paints nothing, because that is what a browser paints under an unstyled
 * document.
 *
 * A `background-image` is where that floor stops being right and starts being a
 * fabrication. An image or a gradient paints **over** its own layer's colour, so
 * a hero with `background: linear-gradient(#111, #333)` computes
 * `background-color: rgba(0, 0, 0, 0)`: a climb that only reads colours walks
 * straight past it, reaches `<html>` and answers white — so white text on that
 * hero reported `#ffffff sobre #ffffff (1:1)`, badged critical, a failure that
 * does not exist. There is no honest number to fall back to here, only an
 * invented one, so this answers null and lets the caller say why.
 */
export const effectiveBackground = (element: Element, view: Window = window): ColorSample | null => {
	let node: Element | null = element;
	let result = WHITE;
	const stack: ColorSample[] = [];

	while (node) {
		const style = view.getComputedStyle(node);
		const image = style.backgroundImage;
		// Tested before this layer's own colour rather than after: the image covers
		// the colour underneath it, so an opaque `background-color` on the same
		// element does not rescue the reading.
		if (image && image !== 'none') return null;
		const parsed = parseCssColor(style.backgroundColor);
		if (parsed && parsed.alpha > 0) {
			stack.push(parsed);
			if (parsed.alpha >= 0.999) break;
		}
		node = node.parentElement;
	}

	// Composite from the bottom up: a stack of translucent layers is not the same
	// colour as its topmost layer.
	for (let index = stack.length - 1; index >= 0; index -= 1) {
		result = flatten(stack[index], result);
	}
	return result;
};

/**
 * Both colours of an element and the ratio between them — or as much of that as
 * can be established, with a reason for whatever is missing.
 *
 * Nothing is invented to fill a gap. The foreground used to default to a
 * hardcoded black whenever `parseCssColor` answered null, which on any page whose
 * palette lives outside sRGB turned white-on-dark text into black-on-white at
 * 21:1 — the tool asserting a perfect pass on the very element that fails.
 */
export const sampleColor = (element: Element, view: Window = window): ColorReading => {
	const background = effectiveBackground(element, view);
	const own = parseCssColor(view.getComputedStyle(element).color);
	// Composited against the background where there is one, and left as declared
	// where there is not, so a translucent text colour still reports its own alpha
	// instead of a blend with a backdrop nobody established.
	const foreground = own && background ? flatten(own, background) : own;
	const foregroundHex = foreground && colorToHex(foreground);
	const backgroundHex = background && colorToHex(background);

	return {
		foreground: foregroundHex,
		background: backgroundHex,
		contrast:
			foregroundHex !== null && backgroundHex !== null
				? contrastRatio(foregroundHex, backgroundHex)
				: null,
		unresolved:
			background === null
				? 'el fondo es una imagen o un degradado, así que no hay un color contra el que medir'
				: own === null
					? 'el color del texto está escrito en una notación que esta herramienta no sabe leer'
					: null,
	};
};
