import { createRoot } from 'solid-js';
import { describe, expect, it } from 'vitest';
import type { ResolvedContext } from '../src/engine/types.js';
import { createStore } from '../src/store.js';

const context = (name: string): ResolvedContext => ({
	element: document.createElement('div'),
	preview: `<div>${name}</div>`,
	componentName: name,
	source: { fileName: `${name}.tsx`, lineNumber: 1 },
	stack: [],
	listItemKey: null,
	degraded: false,
});

describe('createStore', () => {
	it('starts inactive with an empty selection', () => {
		createRoot((dispose) => {
			const store = createStore();
			expect(store.active()).toBe(false);
			expect(store.selection()).toEqual([]);
			dispose();
		});
	});

	it('accumulates and toggles selections', () => {
		createRoot((dispose) => {
			const store = createStore();
			store.toggleSelection(context('A'));
			store.toggleSelection(context('B'));
			expect(store.selection()).toHaveLength(2);
			store.toggleSelection(context('A'));
			expect(store.selection().map((entry) => entry.componentName)).toEqual(['B']);
			dispose();
		});
	});

	it('clears hover, context and selection when deactivated', () => {
		createRoot((dispose) => {
			const store = createStore();
			store.setActive(true);
			store.setHovered(document.createElement('div'));
			store.setContext(context('A'));
			store.toggleSelection(context('A'));

			store.setActive(false);

			expect(store.hovered()).toBe(null);
			expect(store.context()).toBe(null);
			expect(store.selection()).toEqual([]);
			dispose();
		});
	});

	it('keeps freeze independent of hover', () => {
		createRoot((dispose) => {
			const store = createStore();
			store.setFrozen(true);
			store.setHovered(document.createElement('span'));
			expect(store.frozen()).toBe(true);
			dispose();
		});
	});

	it('starts with measuring off and nothing under comparison', () => {
		createRoot((dispose) => {
			const store = createStore();
			expect(store.measuring()).toBe(false);
			expect(store.comparing()).toBe(null);
			dispose();
		});
	});

	it('turning the inspector off also leaves measure mode', () => {
		createRoot((dispose) => {
			const store = createStore();
			store.setActive(true);
			store.setMeasuring(true);

			store.setActive(false);

			expect(store.measuring()).toBe(false);
			dispose();
		});
	});

	it('turning the inspector off also drops the Alt comparison target', () => {
		createRoot((dispose) => {
			const store = createStore();
			store.setActive(true);
			store.setComparing(document.createElement('div'));

			store.setActive(false);

			expect(store.comparing()).toBe(null);
			dispose();
		});
	});

	describe('guides', () => {
		const guide = { id: 'a', orientation: 'vertical' as const, position: 100 };

		it('starts with no guides and guide mode off', () => {
			createRoot((dispose) => {
				const store = createStore();
				expect(store.guides()).toEqual([]);
				expect(store.guiding()).toBe(false);
				expect(store.selectedGuideIds()).toEqual([]);
				dispose();
			});
		});

		it('adds a guide without disturbing the others already placed', () => {
			createRoot((dispose) => {
				const store = createStore();
				store.addGuide(guide);
				store.addGuide({ id: 'b', orientation: 'horizontal', position: 50 });
				expect(store.guides().map((item) => item.id)).toEqual(['a', 'b']);
				dispose();
			});
		});

		it('moves only the guide with the matching id', () => {
			createRoot((dispose) => {
				const store = createStore();
				store.addGuide(guide);
				store.addGuide({ id: 'b', orientation: 'horizontal', position: 50 });

				store.moveGuide('a', 240);

				expect(store.guides()).toEqual([
					{ id: 'a', orientation: 'vertical', position: 240 },
					{ id: 'b', orientation: 'horizontal', position: 50 },
				]);
				dispose();
			});
		});

		it('a plain select replaces the selection, a second click on the same id clears it', () => {
			createRoot((dispose) => {
				const store = createStore();
				store.selectGuide('a', false);
				expect(store.selectedGuideIds()).toEqual(['a']);
				store.selectGuide('b', false);
				expect(store.selectedGuideIds()).toEqual(['b']);
				store.selectGuide('b', false);
				expect(store.selectedGuideIds()).toEqual([]);
				dispose();
			});
		});

		it('an additive select toggles one id in and out of the selection', () => {
			createRoot((dispose) => {
				const store = createStore();
				store.selectGuide('a', false);
				store.selectGuide('b', true);
				expect(store.selectedGuideIds().sort()).toEqual(['a', 'b']);
				store.selectGuide('a', true);
				expect(store.selectedGuideIds()).toEqual(['b']);
				dispose();
			});
		});

		it('removes exactly the requested guides, leaving the rest', () => {
			createRoot((dispose) => {
				const store = createStore();
				store.addGuide(guide);
				store.addGuide({ id: 'b', orientation: 'horizontal', position: 50 });
				store.addGuide({ id: 'c', orientation: 'vertical', position: 10 });
				store.selectGuide('a', false);
				store.selectGuide('c', true);

				store.removeGuides(['a', 'c']);

				expect(store.guides().map((item) => item.id)).toEqual(['b']);
				// A stale id left in the selection would make the next Backspace
				// silently target a guide that no longer exists.
				expect(store.selectedGuideIds()).toEqual([]);
				dispose();
			});
		});

		it('turning the inspector off clears guides, guiding mode and the guide selection', () => {
			createRoot((dispose) => {
				const store = createStore();
				store.setActive(true);
				store.setGuiding(true);
				store.addGuide(guide);
				store.selectGuide('a', false);

				store.setActive(false);

				expect(store.guiding()).toBe(false);
				expect(store.guides()).toEqual([]);
				expect(store.selectedGuideIds()).toEqual([]);
				dispose();
			});
		});
	});

	describe('rulers and x-ray', () => {
		it('starts with both off', () => {
			createRoot((dispose) => {
				const store = createStore();
				expect(store.rulers()).toBe(false);
				expect(store.xray()).toBe(false);
				dispose();
			});
		});

		it('toggles independently of each other', () => {
			createRoot((dispose) => {
				const store = createStore();
				store.setRulers(true);
				expect(store.rulers()).toBe(true);
				expect(store.xray()).toBe(false);
				store.setXray(true);
				expect(store.rulers()).toBe(true);
				expect(store.xray()).toBe(true);
				dispose();
			});
		});

		it('turning the inspector off also turns off rulers and x-ray', () => {
			createRoot((dispose) => {
				const store = createStore();
				store.setActive(true);
				store.setRulers(true);
				store.setXray(true);

				store.setActive(false);

				expect(store.rulers()).toBe(false);
				expect(store.xray()).toBe(false);
				dispose();
			});
		});
	});

	describe('capturingRegion', () => {
		it('starts off', () => {
			createRoot((dispose) => {
				const store = createStore();
				expect(store.capturingRegion()).toBe(false);
				dispose();
			});
		});

		it('turning the inspector off also cancels a region capture in progress', () => {
			createRoot((dispose) => {
				const store = createStore();
				store.setActive(true);
				store.setCapturingRegion(true);

				store.setActive(false);

				expect(store.capturingRegion()).toBe(false);
				dispose();
			});
		});

		it('is mutually exclusive with guiding: arming either disarms the other', () => {
			// Both claim the next pointerdown on the page, so with both armed one
			// drag placed a guide and copied a screenshot — and the trailing click
			// matched the guiding branch first, leaving region capture's pending-click
			// flag set to eat the next ordinary click.
			createRoot((dispose) => {
				const store = createStore();
				store.setActive(true);

				store.setGuiding(true);
				store.setCapturingRegion(true);
				expect(store.guiding()).toBe(false);
				expect(store.capturingRegion()).toBe(true);

				store.setGuiding(true);
				expect(store.capturingRegion()).toBe(false);
				expect(store.guiding()).toBe(true);

				// Only arming crosses over. Disarming one must leave the other alone —
				// otherwise `setActive(false)`'s cascade, which turns both off in a row,
				// would flip the second one back on.
				store.setCapturingRegion(false);
				expect(store.guiding()).toBe(true);
				dispose();
			});
		});
	});
});
