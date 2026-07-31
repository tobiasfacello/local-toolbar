/** Non-colour scales, ported from `portfolio/src/index.css`. */
export const scale = {
	spacing: {
		0: '0px',
		2: '2px',
		4: '4px',
		6: '6px',
		8: '8px',
		12: '12px',
		16: '16px',
		20: '20px',
		24: '24px',
		32: '32px',
		36: '36px',
		48: '48px',
	},
	radius: {
		sm: '0.5rem',
		md: '0.625rem',
		lg: '1.25rem',
		pill: '1.875rem',
		circle: '50%',
	},
	transition: {
		fast: '150ms',
		base: '200ms',
		normal: '300ms',
		slow: '350ms',
	},
	easing: {
		smoothOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
	},
	fontSize: {
		label: '0.75rem',
		caption: '0.625rem',
		bodySm: '0.875rem',
	},
	lineHeight: {
		label: '0.9375rem',
		caption: '0.8125rem',
		bodySm: '1.25rem',
	},
	blur: {
		sm: '4px',
		md: '12px',
	},
	fontFamily: {
		/**
		 * Named first, never embedded. @font-face does not work inside shadow DOM
		 * and the woff2 costs 28.4 KB gzip — 69% of all dependency weight. Hosts
		 * that already load it (portfolio does) get it; everyone else gets SF Mono.
		 */
		mono: '"Geist Pixel Circle", ui-monospace, SFMono-Regular, Menlo, monospace',
	},
} as const;
