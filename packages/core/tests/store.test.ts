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
});
