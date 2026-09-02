import { describe, expect, it } from 'vitest';
import { createFindingsStore } from '../src/diagnostics/store.js';
import type { Finding, FindingKind, Severity } from '../src/diagnostics/types.js';

const finding = (overrides: Partial<Finding> = {}): Finding => ({
	id: 'a11y:image-alt:img',
	kind: 'a11y',
	title: 'image-alt: Images must have alternate text',
	detail: '',
	element: null,
	preview: '<img>',
	context: null,
	severity: 'critical',
	magnitude: null,
	data: null,
	...overrides,
});

describe('findings store', () => {
	it('replaces findings that share an id instead of duplicating them', () => {
		// A re-scan reports the same problems again. Appending would show every
		// issue twice and make a fixed issue impossible to notice disappearing.
		const store = createFindingsStore();
		store.merge([finding({ title: 'first' })]);
		store.merge([finding({ title: 'second' })]);

		expect(store.findings()).toHaveLength(1);
		expect(store.findings()[0]?.title).toBe('second');
	});

	it('keeps findings with different ids apart', () => {
		const store = createFindingsStore();
		store.merge([finding({ id: 'one' }), finding({ id: 'two' })]);
		expect(store.findings()).toHaveLength(2);
	});

	it('evicts the oldest once past the cap', () => {
		const store = createFindingsStore();
		store.merge(
			Array.from({ length: 205 }, (_, index) => finding({ id: `id-${index}` })),
		);

		const ids = store.findings().map((item) => item.id);
		expect(ids).toHaveLength(200);
		expect(ids).not.toContain('id-0');
		expect(ids).toContain('id-204');
	});

	it('filters by severity', () => {
		const store = createFindingsStore();
		store.merge([
			finding({ id: 'a', severity: 'critical' }),
			finding({ id: 'b', severity: 'minor' }),
		]);

		store.setFilter('critical');
		expect(store.visible().map((item) => item.id)).toEqual(['a']);
	});

	it('never hides a finding that has no severity behind a severity filter', () => {
		// Performance findings have a magnitude, not a severity. A "critical"
		// filter does not describe them, so it must not silently drop them.
		const store = createFindingsStore();
		store.merge([
			finding({ id: 'shift', kind: 'layout-shift', severity: null, magnitude: 0.3 }),
			finding({ id: 'minor-issue', severity: 'minor' }),
		]);

		store.setFilter('critical');
		expect(store.visible().map((item) => item.id)).toEqual(['shift']);
	});

	it('sorts by magnitude, largest first', () => {
		const store = createFindingsStore();
		store.merge([
			finding({ id: 'small', severity: null, magnitude: 0.02 }),
			finding({ id: 'big', severity: null, magnitude: 0.4 }),
		]);

		expect(store.visible().map((item) => item.id)).toEqual(['big', 'small']);
	});

	it('scopes the panel to the active tool', () => {
		const store = createFindingsStore();
		store.merge([
			finding({ id: 'a', kind: 'a11y' }),
			finding({ id: 's', kind: 'layout-shift', severity: null }),
		]);

		store.setActiveKind('layout-shift');
		expect(store.visible().map((item) => item.id)).toEqual(['s']);
	});

	it('attaches a resolved context without disturbing the rest', () => {
		const store = createFindingsStore();
		store.merge([finding({ id: 'a' }), finding({ id: 'b' })]);
		store.attachContext('a', { preview: '<img>' } as never);

		expect(store.findings().find((item) => item.id === 'a')?.context).not.toBe(null);
		expect(store.findings().find((item) => item.id === 'b')?.context).toBe(null);
	});

	it('clears only the tool asked for', () => {
		const store = createFindingsStore();
		store.merge([
			finding({ id: 'a', kind: 'a11y' }),
			finding({ id: 's', kind: 'layout-shift' }),
		]);

		store.clearKind('a11y');
		expect(store.findings().map((item) => item.id)).toEqual(['s']);
	});

	it('counts per tool for the badges', () => {
		const store = createFindingsStore();
		store.merge([
			finding({ id: 'a', kind: 'a11y' }),
			finding({ id: 'b', kind: 'a11y' }),
			finding({ id: 's', kind: 'layout-shift' }),
		]);

		expect(store.countFor('a11y')).toBe(2);
		expect(store.countFor('layout-shift' as FindingKind)).toBe(1);
	});

	it('records why a tool could not start', () => {
		const store = createFindingsStore();
		store.markUnavailable('a11y', 'axe-core is not installed');
		expect(store.unavailable().get('a11y')).toBe('axe-core is not installed');
	});

	it('drops a stale unavailable reason once the tool runs again', () => {
		// Without this, a transient failure (a slow CDN, say) would keep telling
		// the panel a tool "never ran" long after a later attempt actually
		// succeeded — the exact confusion `unavailable` exists to prevent.
		const store = createFindingsStore();
		store.markUnavailable('a11y', 'axe-core is not installed');
		store.clearUnavailable('a11y');
		expect(store.unavailable().has('a11y')).toBe(false);
	});

	it('does nothing when clearing a tool that was never marked unavailable', () => {
		const store = createFindingsStore();
		expect(() => store.clearUnavailable('a11y')).not.toThrow();
		expect(store.unavailable().size).toBe(0);
	});

	it('ignores an empty merge', () => {
		const store = createFindingsStore();
		store.merge([finding()]);
		store.merge([]);
		expect(store.findings()).toHaveLength(1);
	});

	it('orders severities from critical to minor', async () => {
		const { SEVERITY_ORDER } = await import('../src/diagnostics/types.js');
		expect(SEVERITY_ORDER).toEqual<Severity[]>([
			'critical',
			'serious',
			'moderate',
			'minor',
		]);
	});
});
