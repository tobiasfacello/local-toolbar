import { describe, expect, it, vi } from 'vitest';
import { createA11yTool, type AxeLike } from '../src/diagnostics/a11y.js';
import { __findingId, __toFindings } from '../src/diagnostics/a11y.js';

const violation = (overrides: Record<string, unknown> = {}) => ({
	id: 'image-alt',
	help: 'Images must have alternate text',
	description: 'Ensures <img> elements have alternate text',
	helpUrl: 'https://dequeuniversity.com/rules/axe/4.12/image-alt',
	impact: 'critical',
	nodes: [{ target: ['img.hero'], html: '<img class="hero">' }],
	...overrides,
});

describe('a11y tool', () => {
	it('turns an axe violation into a finding', () => {
		const [found] = __toFindings([violation()] as never);
		expect(found?.kind).toBe('a11y');
		expect(found?.title).toBe('image-alt: Images must have alternate text');
		expect(found?.severity).toBe('critical');
		expect(found?.detail).toContain('dequeuniversity.com');
	});

	it('gives the same problem the same id across scans', () => {
		// Without a stable id every re-scan would duplicate the entire list.
		const first = __findingId(violation() as never, {
			target: ['img.hero'],
			html: '',
		} as never);
		const second = __findingId(violation() as never, {
			target: ['img.hero'],
			html: '',
		} as never);
		expect(first).toBe(second);
	});

	it('distinguishes the same rule firing on different elements', () => {
		const a = __findingId(violation() as never, { target: ['img.a'], html: '' } as never);
		const b = __findingId(violation() as never, { target: ['img.b'], html: '' } as never);
		expect(a).not.toBe(b);
	});

	it('treats a null impact as minor rather than dropping the finding', () => {
		const [found] = __toFindings([violation({ impact: null })] as never);
		expect(found?.severity).toBe('minor');
	});

	it('carries no magnitude: accessibility findings rank by severity', () => {
		const [found] = __toFindings([violation()] as never);
		expect(found?.magnitude).toBe(null);
	});

	it('falls back to the html axe reports when there is no element reference', () => {
		const [found] = __toFindings([violation()] as never);
		expect(found?.element).toBe(null);
		expect(found?.preview).toBe('<img class="hero">');
	});

	it('excludes the overlay host from the audit', async () => {
		// The overlay must never report accessibility issues against itself.
		const run = vi.fn().mockResolvedValue({ violations: [] });
		const host = document.createElement('div');
		const tool = createA11yTool({
			loadAxe: async () => ({ run } as unknown as AxeLike),
			excludeHost: host,
		});

		await tool.start(() => {});

		expect(run).toHaveBeenCalledWith(
			{ exclude: [host] },
			expect.objectContaining({ elementRef: true }),
		);
	});

	it('requests only WCAG A and AA rules', async () => {
		const run = vi.fn().mockResolvedValue({ violations: [] });
		const tool = createA11yTool({
			loadAxe: async () => ({ run } as unknown as AxeLike),
			excludeHost: document.createElement('div'),
		});

		await tool.start(() => {});

		const options = run.mock.calls[0]?.[1] as { runOnly: { values: string[] } };
		expect(options.runOnly.values).toEqual([
			'wcag2a',
			'wcag2aa',
			'wcag21a',
			'wcag21aa',
		]);
	});

	it('rejects when axe cannot be loaded, so the panel can say why', async () => {
		const tool = createA11yTool({
			loadAxe: async () => {
				throw new Error('axe-core is not installed');
			},
			excludeHost: document.createElement('div'),
		});

		await expect(tool.start(() => {})).rejects.toThrow('axe-core is not installed');
	});

	it('resolves lazily: there can be many findings against stable elements', () => {
		const tool = createA11yTool({
			loadAxe: async () => ({ run: async () => ({ violations: [] }) }) as never,
			excludeHost: document.createElement('div'),
		});
		expect(tool.resolution).toBe('lazy');
	});
});
