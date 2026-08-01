import { describe, expect, it, vi } from 'vitest';
import { resolveFindings } from '../src/diagnostics/resolve.js';
import type { Finding } from '../src/diagnostics/types.js';

const finding = (id: string, element: Element | null = document.createElement('img')): Finding => ({
	id,
	kind: 'a11y',
	title: id,
	detail: '',
	element,
	preview: '<img>',
	context: null,
	severity: 'critical',
	magnitude: null,
	data: null,
});

describe('resolveFindings', () => {
	it('resolves every finding that has an element', async () => {
		const resolved: string[] = [];
		await resolveFindings(
			[finding('a'), finding('b')],
			async () => ({ preview: 'x' }) as never,
			(id) => resolved.push(id),
		);
		expect(resolved.sort()).toEqual(['a', 'b']);
	});

	it('never runs more than six at a time', async () => {
		// Source map symbolication is network-bound and browsers cap concurrent
		// connections per host at about six. Copying fifty findings must not open
		// fifty requests the browser would only queue anyway.
		let inFlight = 0;
		let peak = 0;
		const resolveOne = async () => {
			inFlight += 1;
			peak = Math.max(peak, inFlight);
			await new Promise((resolve) => setTimeout(resolve, 1));
			inFlight -= 1;
			return { preview: 'x' } as never;
		};

		await resolveFindings(
			Array.from({ length: 30 }, (_, index) => finding(`id-${index}`)),
			resolveOne,
			() => {},
		);

		expect(peak).toBeLessThanOrEqual(6);
	});

	it('skips findings whose element is gone', async () => {
		const resolveOne = vi.fn(async () => ({ preview: 'x' }) as never);
		await resolveFindings([finding('gone', null)], resolveOne, () => {});
		expect(resolveOne).not.toHaveBeenCalled();
	});

	it('skips findings that already have a context', async () => {
		const resolveOne = vi.fn(async () => ({ preview: 'x' }) as never);
		const done = { ...finding('done'), context: { preview: 'y' } as never };
		await resolveFindings([done], resolveOne, () => {});
		expect(resolveOne).not.toHaveBeenCalled();
	});

	it('keeps going when one resolution throws', async () => {
		// One bad finding must not abandon the other forty-nine.
		const resolved: Array<[string, unknown]> = [];
		let call = 0;
		await resolveFindings(
			[finding('bad'), finding('good')],
			async () => {
				if (call++ === 0) throw new Error('symbolication failed');
				return { preview: 'x' } as never;
			},
			(id, context) => resolved.push([id, context]),
		);

		expect(resolved).toHaveLength(2);
		expect(resolved.some(([, context]) => context === null)).toBe(true);
	});

	it('does nothing when there is nothing to resolve', async () => {
		const resolveOne = vi.fn();
		await expect(
			resolveFindings([], resolveOne as never, () => {}),
		).resolves.toBeUndefined();
		expect(resolveOne).not.toHaveBeenCalled();
	});
});
