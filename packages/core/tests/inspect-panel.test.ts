import { describe, expect, it } from 'vitest';
import { createRoot, createSignal } from 'solid-js';
import { createInspectPanel } from '../src/ui/inspect-panel.js';

const mount = () => {
	const host = document.createElement('div');
	document.body.append(host);
	return host.attachShadow({ mode: 'open' });
};

describe('createInspectPanel', () => {
	it('shows the size and the token behind each typographic value', () => {
		const root = mount();
		const [reading] = createSignal({
			box: {
				margin: { left: 0, top: 0, width: 148, height: 40 },
				border: { left: 0, top: 0, width: 148, height: 40 },
				padding: { left: 0, top: 0, width: 148, height: 40 },
				content: { left: 0, top: 0, width: 148, height: 40 },
				edges: {
					margin: { top: 0, right: 0, bottom: 0, left: 0 },
					border: { top: 0, right: 0, bottom: 0, left: 0 },
					padding: { top: 12, right: 24, bottom: 12, left: 24 },
				},
			},
			typography: {
				fontFamily: { value: 'Inter', via: null, matches: null },
				fontSize: { value: '16px', via: '--text-base', matches: null },
				fontWeight: { value: '600', via: null, matches: null },
				lineHeight: { value: '24px', via: null, matches: null },
				letterSpacing: { value: 'normal', via: null, matches: null },
				sample: 'Empezar',
			},
			color: { foreground: '#000000', background: '#ffffff', contrast: 21, unresolved: null },
		});

		createRoot(() => {
			createInspectPanel({ panel: () => 'inspect', close: () => {}, reading }, root);
		});

		const text = root.textContent ?? '';
		expect(text).toContain('148 × 40');
		expect(text).toContain('--text-base');
		expect(text).toContain('21');
	});

	it('explains a missing contrast instead of badging one it does not have', () => {
		// A badge is a verdict, and `insuficiente` on a reading whose background was
		// never established is a verdict on nothing — the state a gradient hero puts
		// this panel in.
		const root = mount();
		const [reading] = createSignal({
			box: {
				margin: { left: 0, top: 0, width: 148, height: 40 },
				border: { left: 0, top: 0, width: 148, height: 40 },
				padding: { left: 0, top: 0, width: 148, height: 40 },
				content: { left: 0, top: 0, width: 148, height: 40 },
				edges: {
					margin: { top: 0, right: 0, bottom: 0, left: 0 },
					border: { top: 0, right: 0, bottom: 0, left: 0 },
					padding: { top: 0, right: 0, bottom: 0, left: 0 },
				},
			},
			typography: {
				fontFamily: { value: 'Inter', via: null, matches: null },
				fontSize: { value: '16px', via: null, matches: null },
				fontWeight: { value: '400', via: null, matches: null },
				lineHeight: { value: '24px', via: null, matches: null },
				letterSpacing: { value: 'normal', via: null, matches: null },
				sample: 'Hola',
			},
			color: {
				foreground: '#ffffff',
				background: null,
				contrast: null,
				unresolved: 'el fondo es una imagen o un degradado',
			},
		});

		createRoot(() => {
			createInspectPanel({ panel: () => 'inspect', close: () => {}, reading }, root);
		});

		const text = root.textContent ?? '';
		expect(text).toContain('Sin contraste: el fondo es una imagen o un degradado');
		expect(text).not.toContain('insuficiente');
		expect(root.querySelector('.lt-badge')).toBeNull();
	});

	it('gives the dialog an accessible name, since the shell is shared by all three sheets', () => {
		// `role="dialog"` with no `aria-label` and no `aria-labelledby` is announced
		// as "dialog" and nothing else. The command palette had a name; the three
		// sheets did not, which the shared shell now fixes in one place.
		const root = mount();
		createRoot(() => {
			createInspectPanel({ panel: () => 'inspect', close: () => {}, reading: () => null }, root);
		});

		const sheet = root.querySelector<HTMLElement>('[role="dialog"]');
		expect(sheet?.getAttribute('aria-label')).toBe('Inspección');
	});

	it('stays hidden when another panel is open', () => {
		const root = mount();
		createRoot(() => {
			createInspectPanel({ panel: () => 'palette', close: () => {}, reading: () => null }, root);
		});

		expect(root.querySelector<HTMLElement>('.lt-sheet')?.hidden).toBe(true);
	});

	it('flags a hardcoded value that a token already covers', () => {
		const root = mount();
		const [reading] = createSignal({
			box: {
				margin: { left: 0, top: 0, width: 100, height: 20 },
				border: { left: 0, top: 0, width: 100, height: 20 },
				padding: { left: 0, top: 0, width: 100, height: 20 },
				content: { left: 0, top: 0, width: 100, height: 20 },
				edges: {
					margin: { top: 0, right: 0, bottom: 0, left: 0 },
					border: { top: 0, right: 0, bottom: 0, left: 0 },
					padding: { top: 0, right: 0, bottom: 0, left: 0 },
				},
			},
			typography: {
				fontFamily: { value: 'Inter', via: null, matches: null },
				// The one state the panel exists to surface: a literal value with no
				// `var()` in sight, even though a token already holds it exactly.
				fontSize: { value: '18px', via: null, matches: '--text-lg' },
				fontWeight: { value: '400', via: null, matches: null },
				lineHeight: { value: 'normal', via: null, matches: null },
				letterSpacing: { value: 'normal', via: null, matches: null },
				sample: 'Hardcoded',
			},
			color: { foreground: '#000000', background: '#ffffff', contrast: 21, unresolved: null },
		});

		createRoot(() => {
			createInspectPanel({ panel: () => 'inspect', close: () => {}, reading }, root);
		});

		const flagged = root.querySelector<HTMLElement>('[data-state="unused"]');
		expect(flagged?.textContent).toContain('--text-lg');
	});
});
