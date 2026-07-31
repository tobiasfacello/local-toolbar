import { HALO_DARK, HALO_LIGHT, palette, SELECTION } from './palette.js';
import { scale } from './scale.js';

const kebab = (value: string): string =>
	value.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);

const declare = (entries: Record<string, string>, prefix: string): string =>
	Object.entries(entries)
		.map(([key, value]) => `  --lt-${prefix}${kebab(key)}: ${value};`)
		.join('\n');

/**
 * Builds the stylesheet injected into the overlay's shadow root.
 *
 * `all: initial` on :host is what keeps the host application's CSS from
 * reaching in — without it a stray `* { box-sizing: border-box }` deforms the
 * overlay. Every property is namespaced under --lt- so nothing collides if the
 * declarations ever end up in a shared scope.
 */
export const buildTokensCss = (): string => `:host {
  all: initial;
  direction: ltr;
}

:host {
${declare(scale.spacing, 'space-')}
${declare(scale.radius, 'radius-')}
${declare(scale.transition, 'duration-')}
${declare(scale.easing, 'ease-')}
${declare(scale.fontSize, 'font-size-')}
${declare(scale.lineHeight, 'line-height-')}
${declare(scale.blur, 'blur-')}
  --lt-font-mono: ${scale.fontFamily.mono};
  --lt-selection: ${SELECTION};
  --lt-halo-dark: ${HALO_DARK};
  --lt-halo-light: ${HALO_LIGHT};
}

:host, [data-lt-theme="dark"] {
${declare(palette.dark, '')}
}

[data-lt-theme="light"] {
${declare(palette.light, '')}
}
`;
