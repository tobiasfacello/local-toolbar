import { formatColor, parseCssColor, type ColorFormat } from '../measure/color.js';

/**
 * The shape this file needs from `EyeDropper`, not lib.dom's — the API is too
 * new for the `lib` this package targets, so there is no ambient type to
 * extend and this is the minimum a caller (real or a test's stub) has to
 * provide.
 */
interface EyeDropperResult {
	sRGBHex: string;
}

interface EyeDropperLike {
	open: () => Promise<EyeDropperResult>;
}

type EyeDropperWindow = Window & { EyeDropper?: new () => EyeDropperLike };

/**
 * Samples one screen pixel through the browser's own picker, in the
 * requested notation.
 *
 * Firefox and Safari ship no `EyeDropper`, and no polyfill gets within reach
 * of what the native picker does — it samples the actual compositor output,
 * magnifier included, the same reason `captureElement` insists on the real
 * browser rather than a DOM approximation. Null there is correct, not a gap:
 * the palette is what tells the user why, so a button that would otherwise
 * do nothing silently gets a reason instead.
 *
 * A cancelled pick rejects the same promise with a `DOMException` named
 * `AbortError`. That is the user changing their mind, not a failure — but
 * nothing here branches on the name to treat it specially, on purpose: every
 * rejection this can produce, cancel included, means the same thing to a
 * caller that only ever asks "did I get a colour", so a blanket catch answers
 * null for all of them, the same way `captureElement` answers null for "no
 * channel available" regardless of which one failed.
 */
export const pickColor = async (
	format: ColorFormat,
	view: Window = window,
): Promise<string | null> => {
	const Dropper = (view as EyeDropperWindow).EyeDropper;
	if (!Dropper) return null;
	try {
		const { sRGBHex } = await new Dropper().open();
		const sample = parseCssColor(sRGBHex);
		return sample ? formatColor(sample, format) : null;
	} catch {
		return null;
	}
};
