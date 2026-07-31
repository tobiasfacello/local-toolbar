const parseHex = (value: string): [number, number, number] => {
	const normalized = value.replace('#', '');
	if (normalized.length !== 6) {
		throw new Error(`Expected a 6-digit hex colour, received "${value}"`);
	}
	return [0, 2, 4].map((offset) =>
		Number.parseInt(normalized.slice(offset, offset + 2), 16),
	) as [number, number, number];
};

/** WCAG 2.1 relative luminance. */
export const relativeLuminance = (hex: string): number => {
	const [r, g, b] = parseHex(hex).map((channel) => {
		const c = channel / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG 2.1 contrast ratio. Ranges from 1 (identical) to 21 (black on white). */
export const contrastRatio = (a: string, b: string): number => {
	const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort(
		(x, y) => y - x,
	);
	return (lighter + 0.05) / (darker + 0.05);
};
