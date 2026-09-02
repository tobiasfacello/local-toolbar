import { describe, expect, it, vi } from 'vitest';
import { createRoot, createSignal } from 'solid-js';
import { createFindingsPanel } from '../src/ui/findings-panel.js';
import type { Finding } from '../src/diagnostics/types.js';

const mount = () => {
	const host = document.createElement('div');
	document.body.append(host);
	return host.attachShadow({ mode: 'open' });
};

const finding = (overrides: Partial<Finding> = {}): Finding => ({
	id: 'a11y:image-alt:img',
	kind: 'a11y',
	title: 'image-alt: Images must have alternate text',
	detail: 'Every image needs alt text.',
	element: null,
	preview: '<img class="hero">',
	context: null,
	severity: 'critical',
	magnitude: null,
	data: null,
	...overrides,
});

describe('createFindingsPanel', () => {
	it('stays hidden when another panel is open', () => {
		const root = mount();
		createRoot(() => {
			createFindingsPanel(
				{
					panel: () => 'palette',
					close: () => {},
					findings: () => [finding()],
					activeKind: () => null,
					setActiveKind: () => {},
					countFor: () => 0,
					unavailable: () => new Map(),
					onSelect: () => {},
				},
				root,
			);
		});

		expect(root.querySelector<HTMLElement>('.lt-sheet')?.hidden).toBe(true);
	});

	it('renders a title, its detail and a severity badge for each finding', () => {
		const root = mount();
		createRoot(() => {
			createFindingsPanel(
				{
					panel: () => 'findings',
					close: () => {},
					findings: () => [finding({ severity: 'serious' })],
					activeKind: () => null,
					setActiveKind: () => {},
					countFor: () => 1,
					unavailable: () => new Map(),
					onSelect: () => {},
				},
				root,
			);
		});

		const text = root.textContent ?? '';
		expect(text).toContain('image-alt: Images must have alternate text');
		expect(text).toContain('Every image needs alt text.');
		expect(root.querySelector('[data-severity="serious"]')).not.toBe(null);
	});

	// The reported gap this panel exists to close: a finding whose element has
	// already unmounted must not vanish from the list along with it — only its
	// `preview` survives, and that has to be enough to still render the row.
	it('still renders a finding whose element has unmounted', () => {
		const root = mount();
		createRoot(() => {
			createFindingsPanel(
				{
					panel: () => 'findings',
					close: () => {},
					findings: () => [finding({ element: null, context: null, preview: '<button>Enviar</button>' })],
					activeKind: () => null,
					setActiveKind: () => {},
					countFor: () => 1,
					unavailable: () => new Map(),
					onSelect: () => {},
				},
				root,
			);
		});

		expect(root.textContent).toContain('<button>Enviar</button>');
	});

	it('shows the resolved file and line when a finding has one', () => {
		const root = mount();
		createRoot(() => {
			createFindingsPanel(
				{
					panel: () => 'findings',
					close: () => {},
					findings: () => [
						finding({
							context: {
								element: document.createElement('img'),
								preview: '<img>',
								componentName: 'Hero',
								source: { fileName: 'src/Hero.tsx', lineNumber: 12 },
								stack: [],
								listItemKey: null,
								degraded: false,
							},
						}),
					],
					activeKind: () => null,
					setActiveKind: () => {},
					countFor: () => 1,
					unavailable: () => new Map(),
					onSelect: () => {},
				},
				root,
			);
		});

		expect(root.textContent).toContain('src/Hero.tsx:12');
	});

	it('calls onSelect with the finding when its row is clicked', () => {
		const root = mount();
		const onSelect = vi.fn();
		const target = finding({ id: 'picked' });
		createRoot(() => {
			createFindingsPanel(
				{
					panel: () => 'findings',
					close: () => {},
					findings: () => [target],
					activeKind: () => null,
					setActiveKind: () => {},
					countFor: () => 1,
					unavailable: () => new Map(),
					onSelect,
				},
				root,
			);
		});

		root.querySelector<HTMLElement>('.lt-issue')?.click();
		expect(onSelect).toHaveBeenCalledWith(target);
	});

	it('switches tabs by calling setActiveKind with the tapped kind', () => {
		const root = mount();
		const setActiveKind = vi.fn();
		createRoot(() => {
			createFindingsPanel(
				{
					panel: () => 'findings',
					close: () => {},
					findings: () => [],
					activeKind: () => null,
					setActiveKind,
					countFor: () => 0,
					unavailable: () => new Map(),
					onSelect: () => {},
				},
				root,
			);
		});

		const layoutTab = Array.from(root.querySelectorAll<HTMLElement>('button')).find(
			(button) => button.textContent?.startsWith('Layout'),
		);
		layoutTab?.click();
		expect(setActiveKind).toHaveBeenCalledWith('layout');
	});

	// The pre-existing gap a reviewer flagged: `markUnavailable` had no consumer
	// anywhere, so a user who saw an empty accessibility tab had no way to tell
	// "clean" apart from "the tool never ran".
	it('says why a tool has nothing to show, instead of reading as clean', () => {
		const root = mount();
		createRoot(() => {
			createFindingsPanel(
				{
					panel: () => 'findings',
					close: () => {},
					findings: () => [],
					activeKind: () => null,
					setActiveKind: () => {},
					countFor: () => 0,
					unavailable: () => new Map([['a11y', 'axe-core no está instalado']]),
					onSelect: () => {},
				},
				root,
			);
		});

		expect(root.textContent).toContain('axe-core no está instalado');
	});

	it('shows a clean note when a tool ran and genuinely found nothing', () => {
		const root = mount();
		createRoot(() => {
			createFindingsPanel(
				{
					panel: () => 'findings',
					close: () => {},
					findings: () => [],
					activeKind: () => null,
					setActiveKind: () => {},
					countFor: () => 0,
					unavailable: () => new Map(),
					onSelect: () => {},
				},
				root,
			);
		});

		expect(root.querySelector<HTMLElement>('.lt-note')?.hidden).toBe(false);
	});

	it('reacts when the findings signal changes after mount', () => {
		const root = mount();
		const [items, setItems] = createSignal<Finding[]>([]);
		createRoot(() => {
			createFindingsPanel(
				{
					panel: () => 'findings',
					close: () => {},
					findings: items,
					activeKind: () => null,
					setActiveKind: () => {},
					countFor: () => 0,
					unavailable: () => new Map(),
					onSelect: () => {},
				},
				root,
			);
		});

		expect(root.textContent).not.toContain('image-alt');
		setItems([finding()]);
		expect(root.textContent).toContain('image-alt');
	});
});
